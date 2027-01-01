import { forwardMethod } from './forwardSettings.js'

const nodesKey = Symbol('QQ forward nodes')
const maxDepth = 12
const maxNodes = 200
const maxSplitPieces = 5
const historicalMedia = new Set(['record', 'audio', 'video', 'file'])

const legacy = value => value?.data?.type === 'test' && Array.isArray(value.test ? value.message : value.msg)
const structured = value => value?.[nodesKey] || value?.type === 'node'
const content = value => value?.message ?? value?.content ?? value

function forwardTitle (envelope) {
  const news = envelope?.data?.meta?.detail?.news?.[0]?.text
  if (typeof news === 'string' && news.trim() && news.trim() !== '1') return news.trim()
  if (typeof envelope?.data === 'string') {
    const match = envelope.data.match(/<title[^>]*>([^<]+)<\/title>/i)
    if (match?.[1]?.trim()) return match[1].trim()
  }
  return ''
}

function forwardNodes (input) {
  const nodes = []
  function walk (value, author, depth) {
    if (depth > maxDepth) throw new Error('QQ 合并转发嵌套过深')
    if (value?.[nodesKey]) {
      for (const node of value[nodesKey]) walk(node.message, node, depth + 1)
      return
    }
    if (value?.type === 'node') {
      const records = Array.isArray(value.data) ? value.data : [value.data ?? value]
      for (const node of records) {
        const message = content(node)
        if (node === value && value.data == null && value.message == null && value.content == null) continue
        walk(message, node, depth + 1)
      }
      return
    }
    if (legacy(value)) value = value.test ? value.message : value.msg
    if (value?.type === 'xml' && Array.isArray(value.msg)) value = value.msg
    let message = []
    const flush = () => {
      if (!message.length) return
      if (nodes.length >= maxNodes) throw new Error('QQ 合并转发节点过多')
      const { user_id, nickname, time } = author ?? {}
      nodes.push({ user_id, nickname, time, message })
      message = []
    }
    const add = (item, level) => {
      if (level > maxDepth) throw new Error('QQ 合并转发嵌套过深')
      if (Array.isArray(item)) {
        for (const part of item) add(part, level + 1)
      } else if (structured(item) || legacy(item) || (item?.type === 'xml' && Array.isArray(item.msg))) {
        flush()
        walk(item, undefined, level + 1)
      } else if (typeof item === 'string') {
        if (item.trim()) message.push(item)
      } else if (Buffer.isBuffer(item)) {
        message.push({ type: 'image', file: item })
      } else if (item && typeof item.type === 'string') {
        message.push(item)
      }
    }
    add(value, depth)
    flush()
  }
  for (const node of Array.isArray(input) ? input : [input]) walk(content(node), node, 0)
  return nodes
}

function legacyCopy (value) {
  if (Buffer.isBuffer(value)) return { type: 'image', file: `base64://${value.toString('base64')}` }
  if (Array.isArray(value)) return value.flatMap(item => item?.type === 'node' ? legacyCopy(item) : [legacyCopy(item)])
  if (!value || typeof value !== 'object') return value
  if (value.type === 'node') return forwardNodes(value).map(node => legacyCopy(node.message)).flat()
  if (legacy(value) || (value.type === 'xml' && Array.isArray(value.msg))) {
    const shamrock = value.test && legacy(value)
    const msg = legacyCopy(shamrock ? value.message : value.msg)
    return shamrock ? { ...value, msg, message: msg } : { ...value, msg }
  }
  if (Object.hasOwn(value, 'message')) return { ...value, message: legacyCopy(value.message) }
  if (Buffer.isBuffer(value.file)) return { ...value, file: `base64://${value.file.toString('base64')}` }
  return value
}

export async function makeQQForward (input, makeLegacy) {
  const nodes = forwardNodes(input)
  const envelope = await makeLegacy(legacyCopy(input))
  envelope[nodesKey] = nodes
  return envelope
}

export function forwardBlocks (data) {
  const blocks = []
  const seen = new Set()
  let regular = []
  let tooDeep = false
  const flush = () => {
    if (regular.length) blocks.push({ regular })
    regular = []
  }
  const pending = [{ item: data, depth: 0 }]
  while (pending.length) {
    const { item, depth, exit } = pending.pop()
    if (exit) {
      seen.delete(item)
    } else if (structured(item)) {
      flush()
      blocks.push({ forward: item })
      if (depth > maxDepth) tooDeep = true
    } else if (Array.isArray(item) || legacy(item)) {
      if (seen.has(item)) {
        tooDeep = true
        continue
      }
      seen.add(item)
      pending.push({ item, exit: true })
      const items = Array.isArray(item) ? item : item.test ? item.message : item.msg
      for (let i = items.length - 1; i >= 0; i--) pending.push({ item: items[i], depth: depth + 1 })
    } else {
      regular.push(Buffer.isBuffer(item) ? { type: 'image', file: item } : item)
      if (depth > maxDepth) tooDeep = true
    }
  }
  if (!blocks.length) return undefined
  if (tooDeep) throw new Error('QQ 消息数组嵌套过深')
  flush()
  return blocks
}

function archived (message) {
  return message.flatMap(item => {
    if (typeof item === 'string') return [{ type: 'text', text: item }]
    if (item.type === 'at') return [{ type: 'text', text: `@${item.name ?? item.qq ?? item.user_id ?? item.id ?? ''}` }]
    return ['reply', 'raw'].includes(item.type) ? [] : [item]
  })
}

function runs (items) {
  const groups = []
  let body = []
  for (const item of items) {
    if (item.type === 'image') {
      groups.push([...body, item])
      body = []
      continue
    }
    if (!historicalMedia.has(item.type)) {
      body.push(item)
      continue
    }
    if (body.length) groups.push(body)
    groups.push([item])
    body = []
  }
  if (body.length) groups.push(body)
  return groups
}

function merged (nodes) {
  const items = []
  let text = ''
  const flush = () => {
    if (text.trim()) items.push({ type: 'text', text })
    text = ''
  }
  for (const [index, node] of nodes.entries()) {
    if (index) text += '\n\n────────\n\n'
    for (const item of node) {
      if (['text', 'forward'].includes(item.type)) text += item.text ?? ''
      else {
        flush()
        items.push(item)
      }
    }
  }
  flush()
  return runs(items)
}

function append (plan, part) {
  for (const [index, piece] of part.Pieces.entries()) {
    const offset = plan.Pieces.push(piece) - 1
    for (const key of ['fallbacks', 'templates', 'invalidations', 'rejections']) {
      if (part[key]?.[index]) plan[key][offset] = part[key][index]
    }
    if (part.relaxedPieces?.[index] ?? part.relaxed) plan.relaxedPieces[offset] = true
  }
  if (part.reply) plan.reply = part.reply
  if (part.invalidate) plan.invalidate = part.invalidate
  if (part.messageLog) plan.messageLog += part.messageLog
}

export async function planQQForward (data, method, build, { render, record, card, warn, blocks = forwardBlocks(data) } = {}) {
  if (!blocks) return undefined
  method = forwardMethod(method)
  const jobs = []
  const plain = items => Object.assign(items, { markdownMode: data?.markdownMode, legacy: data?.legacy })
  for (const block of blocks) {
    if (block.regular) {
      jobs.push({ groups: [block.regular] })
      continue
    }
    const envelope = block.forward
    const nodes = envelope[nodesKey] ?? forwardNodes(envelope)
    const messages = nodes.map(node => archived(node.message)).filter(message => message.length)
    if (method === 'compat') {
      jobs.push({ groups: [(envelope.msg ?? messages.flat()).filter(item => item?.type !== 'reply')] })
    } else if (['image', 'url', 'card'].includes(method) && messages.length) {
      const title = forwardTitle(envelope)
      const meta = title ? { title } : {}
      const imageGroups = async (sentSeparately = []) => {
        try {
          const image = await render(nodes, meta)
          if (!image?.file?.length) throw new Error('没有生成图片')
          return [[{ type: 'image', file: image.file }], ...runs((image.extras ?? []).filter(item => !sentSeparately.includes(item)))]
        } catch (err) {
          const reason = err?.message ? `（${err.message}）` : ''
          warn?.(`QQ 合并转发长图生成失败${reason}，改用合并排版`)
          return merged(messages.map(message => message.filter(item => !sentSeparately.includes(item))).filter(message => message.length))
        }
      }
      if (method !== 'image') {
        try {
          const page = await record?.(nodes, meta)
          if (!page?.url) throw new Error('没有生成链接')
          let segment
          if (method === 'card' && card) {
            try { segment = await card(page) } catch { warn?.('QQ 合并转发卡片不可用，改用网页链接') }
          }
          jobs.push({ groups: [[{ type: 'text', text: page.url }], ...runs(page.extras ?? [])], page, segment, imageGroups })
          continue
        } catch (err) {
          const reason = err?.message ? `（${err.message}）` : ''
          warn?.(`QQ 合并转发网页不可用${reason}，改用长图`)
        }
      }
      jobs.push({ groups: await imageGroups() })
    } else if (method === 'split' && messages.length <= maxSplitPieces) {
      jobs.push({ groups: messages.flatMap(runs), merge: () => merged(messages) })
    } else {
      jobs.push({ groups: merged(messages) })
    }
  }
  const empty = () => ({ Pieces: [], fallbacks: [], templates: [], invalidations: [], rejections: [], relaxedPieces: [], messageLog: '' })
  const plan = empty()
  const active = jobs.filter(job => job.groups.some(group => group.length))
  async function buildJob (groups, last) {
    const part = empty()
    for (const [index, items] of groups.entries()) {
      if (!items.length) continue
      const child = plain(items.slice())
      append(part, await build(child, last && index === groups.length - 1))
    }
    return part
  }
  for (const [index, job] of active.entries()) {
    const last = index === active.length - 1
    if (job.page) {
      const [link, ...extras] = job.groups
      const lastBody = last && !extras.length
      plan.forwardWeb = true
      const image = async () => buildJob(await job.imageGroups(job.page.extras), lastBody)
      const linkPlan = async () => {
        try {
          const opts = { forwardUrl: job.page.url }
          let part = await build(plain(link.slice()), lastBody, opts)
          if (part.Pieces.length > 1) {
            part = await build(Object.assign(plain(link.slice()), { legacy: true }), lastBody, opts)
          }
          if (part.Pieces.length === 1) {
            // Only an unsent, single-request link can be replaced by the whole record.
            part.rejections = [image]
            return part
          }
        } catch {
          warn?.('QQ 合并转发链接不可用，改用长图')
        }
        return image()
      }
      if (job.segment) append(plan, { Pieces: [[job.segment]], rejections: [linkPlan] })
      else append(plan, await linkPlan())
      append(plan, await buildJob(extras, last))
      continue
    }
    let part = await buildJob(job.groups, last)
    if (job.merge && part.Pieces.length > maxSplitPieces) part = await buildJob(job.merge(), last)
    append(plan, part)
  }
  return plan
}

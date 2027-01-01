import { isMedia } from './media.js'
import { isButton, publicCommand, sceneButtons, selectMenu } from './buttons.js'

const modes = ['auto', 'raw', 'template', 'legacy']

const disabled = mode => mode == null || mode === false || mode === 0 || mode === '0'

function explicitMode (data, event) {
  if (data?.legacy || event?.legacy) return 'legacy'
  return data?.markdownMode ?? event?.markdownMode
}

export function modeFor (config, data, event = {}) {
  const explicit = explicitMode(data, event)
  const mode = explicit ?? config?.mode ?? config?.type
  if (modes.includes(mode)) return mode
  // 单条消息显式指定的模式（含数字 0）优先，不再自动提升
  if (explicit != null) return undefined
  // QQ 群纯文本消息不支持 @用户，含 at 段时按原生 Markdown 发送
  const hasAt = (Array.isArray(data) ? data.flat(Infinity) : [data]).some(item => item?.type === 'at')
  if (disabled(mode) && hasAt && event?.group_id) return 'raw'
  return undefined
}

/** 本次是否仅因“群聊含 at 且 Markdown 关闭”而自动提升为原生 Markdown。 */
export function autoPromoted (config, data, event = {}) {
  if (explicitMode(data, event) != null) return false
  if (!disabled(config?.mode ?? config?.type)) return false
  return modeFor(config, data, event) === 'raw'
}

/** 单条消息显式指定的 0–4 数字模式；未指定或为字符串模式时返回 undefined。 */
export function numericModeFor (data, event = {}) {
  const explicit = explicitMode(data, event)
  if (typeof explicit !== 'number' && typeof explicit !== 'string') return undefined
  if (typeof explicit === 'string' && !explicit.trim()) return undefined
  const mode = Number(explicit)
  return Number.isInteger(mode) && mode >= 0 && mode <= 4 ? mode : undefined
}

/**
 * 旧版群媒体消息（msg_type=7）是图片在上、正文说明在下。
 * 含 at 的群消息自动提升为 Markdown 时沿用这个展示顺序；排版换行由 buildMarkdown 在图片成功转成 Markdown 后插入。
 * 只调整图片集中在末尾的单组消息；图片与正文穿插时保持原顺序，避免打乱图文对应关系。
 */
export function mediaFirst (items) {
  const heads = []
  let start = 0
  while (items[start]?.type === 'reply') heads.push(items[start++])
  const body = items.slice(start)
  const firstImage = body.findIndex(item => item?.type === 'image')
  if (firstImage < 0) return items
  const trailing = body.slice(firstImage).every(item => item?.type === 'image' ||
    (item?.type === 'text' && !String(item.text ?? '').trim()))
  if (!trailing) return items
  const images = body.filter(item => item?.type === 'image')
  const rest = body.slice(0, firstImage)
  return [...heads, ...images, ...rest]
}

const encode = value => encodeURIComponent(String(value)).replace(/['()*!]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
export function command (label, input, enter, reply, scene) {
  const text = encode(input ?? label)
  return enter && scene === 'private'
    ? `<qqbot-cmd-enter text="${text}" />`
    : `<qqbot-cmd-input text="${text}" show="${encode(label)}" reference="${!!reply}" />`
}

function at (id, scene) {
  if (scene === 'private') return id === 'all' ? '@全体成员' : `@${encode(id)}`
  return id === 'all' ? '<qqbot-at-everyone />' : `<qqbot-at-user id="${encode(id)}" />`
}

export function explicitMarkdown ({ data, type, ...fields }) {
  return { ...(typeof data === 'string' ? { content: data } : data), ...fields, type: 'markdown' }
}

function rejected (error, relaxed = false) {
  if (!error) return false
  const detail = error.detail ?? error.response?.data ?? error
  const status = Number(detail.status ?? error.response?.status)
  if (status && ![400, 403, 422].includes(status)) return false
  // 自动提升的消息原本可以普通消息发送：平台明确拒绝时放宽回退，不依赖报错文案关键字
  if (relaxed && status) return true
  return [40035008, 40035009, 40035010].includes(Number(detail.code)) ||
    (!!(status || Number(detail.code)) && /markdown|keyboard|custom_template_id|模板|按钮/i.test(detail.message || ''))
}

// Each fallback belongs to exactly one piece. Never replay a successful prefix.
export async function deliver ({ Pieces, fallbacks = [], invalidations = [], invalidate, templates = [], rejections = [], relaxed = false, relaxedPieces = [] }, send) {
  let result
  for (const [index, piece] of Pieces.entries()) {
    try {
      result = await send(piece)
    } catch (error) {
      if (rejections[index] && rejected(error, true)) {
        result = await deliver(await rejections[index](), send)
        continue
      }
      const relaxedPiece = relaxedPieces[index] ?? relaxed
      if (!rejected(error, relaxedPiece)) throw error
      const code = error.detail?.code ?? error.response?.data?.code ?? error.code
      if ([40035008, 40035009, 40035010].includes(Number(code))) {
        for (const url of invalidations[index] || []) invalidate?.(url)
      }
      if (templates[index] && ![40035008, 40035009, 40035010].includes(Number(code))) {
        result = await deliver({ ...(await templates[index]()), relaxed: relaxedPiece }, send)
        continue
      }
      if (!fallbacks[index]?.length) throw error
      for (const part of fallbacks[index]) result = await send(part)
    }
  }
  return result
}

function trimWhitespace (segments) {
  let start = 0
  let end = segments.length
  while (start < end && segments[start].type === 'text' && !String(segments[start].text ?? '').trim()) start++
  while (end > start && segments[end - 1].type === 'text' && !String(segments[end - 1].text ?? '').trim()) end--
  return segments.slice(start, end)
}

function plain (items) {
  if (items.some(i => isMedia(i.file))) return []
  const parts = []
  let text = []
  for (const item of items) {
    if (item.type === 'image') {
      parts.push([...trimWhitespace(text), { type: 'image', file: item.file }])
      text = []
    } else text.push(item)
  }
  const tail = trimWhitespace(text)
  if (tail.length) parts.push(tail)
  return parts
}

export async function buildMarkdown (data, { mode, scene, config, resolve, format, image, other, priority, rules, hook, invalidate, mediaLayout = false }) {
  const Pieces = [], fallbacks = [], invalidations = [], templates = []
  let reply, content = '', originals = [], buttons = [], manual, markdownImages = 0
  const push = (piece, fallback) => {
    const md = piece[0]
    if (md.type === 'markdown' && config.force_verify_image_resource === true) md.force_verify_image_resource ??= true
    invalidations.push(originals.filter(i => isMedia(i.url)).map(i => i.url))
    Pieces.push(piece)
    fallbacks.push(fallback)
  }
  const template = mode === 'template' && config.id
  const flush = () => {
    if (!manual && !buttons.length && !content.trim() && originals.every(i => i.type === 'text')) {
      content = ''
      originals = []
      markdownImages = 0
      return
    }
    if (config.inlineButtons === true && !manual && mode !== 'template') {
      const retained = []
      for (const row of buttons) {
        if (row.type !== 'button' || !row.buttons) { retained.push(row); continue }
        const keep = []
        for (const button of [row.buttons].flat()) {
          if (!publicCommand(button)) { keep.push(button); continue }
          const { action, render_data } = button
          if (mediaLayout && markdownImages) {
            content += '\n\n'
            markdownImages = 0
          }
          content += command(render_data.label, action.data, action.enter, action.reply, scene)
          originals.push({ type: 'text', text: render_data.label })
        }
        if (keep.length) retained.push({ ...row, buttons: keep })
      }
      buttons = retained
    }
    buttons = buttons.map(row => sceneButtons(row, scene))
    const fallback = plain(originals)
    if (manual) {
      const { fallbackText, markdownMode, ...markdown } = manual
      push([markdown, ...buttons], typeof fallbackText === 'string' && fallbackText ? [[{ type: 'text', text: fallbackText }]] : undefined)
    }
    else if (mode === 'template' && !template && fallback.length) {
      for (const part of fallback) push(part)
      if (buttons.length) push(buttons)
    } else if (template) {
      const params = []
      const pic = originals.find(i => i.type === 'image')
      if (content || !pic) params.push({ key: config.text || 'text_start', values: [(content || '\u200B').replace(/\r?\n/g, '\r')] })
      if (pic) params.push({ key: config.img_url || 'img_url', values: [pic.url] }, { key: config.img_dec || 'img_dec', values: [pic.description] })
      push([{ type: 'markdown', custom_template_id: config.id, params }, ...buttons], fallback)
    } else {
      if (mode === 'auto' && config.id && originals.length) {
        const items = [...originals.map(i => i.type === 'image' ? { ...i, hosted: i.url, url: undefined } : i), ...buttons]
        const index = Pieces.length
        templates[index] = () => buildMarkdown(items, {
          mode: 'template', config, scene, invalidate, resolve: id => id, format: file => file,
          image: (_, item) => ({ ...item, file: item.hosted })
        })
      }
      push([{ type: 'markdown', content: content || '\u200B' }, ...buttons], fallback)
    }
    content = ''
    originals = []
    buttons = []
    manual = undefined
    markdownImages = 0
  }
  let pending
  const resolveRules = () => (pending ??= Promise.resolve(rules?.()))
  const hasMenu = data.some(isButton)
  for (let index = 0; index < data.length; index++) {
    const i = data[index]
    if (i.type === 'reply') { if (i.id || i.event_id) reply = i; continue }
    if (isButton(i)) {
      const group = [i]
      if (i.type === 'button') {
        while (data[index + 1]?.type === 'button') group.push(data[++index])
      }
      if (buttons.length && (i.type === 'keyboard' || buttons[0].type === 'keyboard')) flush()
      buttons.push(...(rules || priority ? await selectMenu(priority, group, resolveRules, scene) : group))
      continue
    }
    if (manual || (buttons.length && originals.length) || (template && originals.some(x => x.type === 'image'))) flush()
    if (i.type === 'markdown') {
      flush()
      manual = explicitMarkdown(i)
    } else if (i.type === 'image') {
      const source = i.url || i.file
      const file = isMedia(source) ? source : await format(source)
      let pic
      try {
        pic = await image(file, i)
        if (!pic?.file || typeof pic.file !== 'string') throw new Error('图片地址无效')
      } catch (error) {
        if (isMedia(file)) throw error
        flush()
        push([{ type: 'image', file }])
        continue
      }
      const description = pic.width && pic.height ? `text #${pic.width}px #${pic.height}px` : 'text'
      const url = pic.file.replace(/[\s()<>]/g, encode)
      if (!template) {
        if (mediaLayout && markdownImages) content += '\n'
        content += `![${description}](${url})`
        markdownImages++
      }
      originals.push({ type: 'image', file, url, description, width: pic.width, height: pic.height })
    } else if (i.type === 'at') {
      const target = i.qq || i.id || i.user_id
      if (!target) continue
      const user_id = target === 'all' ? 'all' : await resolve(target)
      if (mediaLayout && markdownImages) {
        content += '\n\n'
        markdownImages = 0
      }
      content += at(user_id, scene)
      originals.push({ type: 'at', user_id })
    } else if (i.type === 'text' || i.type === 'forward') {
      const text = String(i.text ?? '').replaceAll('@everyone', 'everyone')
      if (mediaLayout && markdownImages) {
        if (!/^\s*\n/.test(text)) content += '\n\n'
        markdownImages = 0
      }
      content += text
      if (text) originals.push({ type: 'text', text })
    } else if (i.type === 'qqbot-cmd') {
      if (mediaLayout && markdownImages) {
        content += '\n\n'
        markdownImages = 0
      }
      content += command(i.label, i.input, i.enter, i.reply, scene)
      originals.push({ type: 'text', text: String(i.label) })
    } else {
      flush()
      push([await other(i)])
    }
  }
  if (rules && !hasMenu && (content || originals.length || manual)) buttons.push(...await selectMenu(priority, [], resolveRules, scene))
  flush()
  if (hook) {
    for (const piece of Pieces) {
      const md = piece[0]
      if (md.type !== 'markdown' || !md.content) continue
      const value = await hook(md.content, scene)
      if (typeof value === 'string' && value) md.content = value
    }
  }
  return { Pieces, fallbacks, reply, invalidations, invalidate, templates }
}

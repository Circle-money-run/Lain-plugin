import { isMedia } from './media.js'
import { isButton, publicCommand, sceneButtons, selectMenu } from './buttons.js'

const modes = ['auto', 'raw', 'template', 'legacy']

export function modeFor (config, data, event) {
  const mode = data?.legacy || event.legacy ? 'legacy' : data?.markdownMode ?? event.markdownMode ?? config.mode ?? config.type
  if (modes.includes(mode)) return mode
  // QQ 群纯文本消息不支持 @用户，含 at 段时按原生 Markdown 发送
  const disabled = config?.mode ?? config?.type
  const hasAt = (Array.isArray(data) ? data.flat(Infinity) : [data]).some(item => item?.type === 'at')
  if ((disabled == null || disabled === false || disabled === 0 || disabled === '0') && hasAt && event?.group_id) return 'raw'
  return undefined
}

/**
 * 旧版群媒体消息（msg_type=7）是图片在上、正文说明在下。
 * 含 at 的群消息自动提升为 Markdown 时沿用这个展示顺序，并保证图片与后续内容之间有换行分隔。
 */
export function mediaFirst (items) {
  const heads = []
  const images = []
  const rest = []
  for (const item of items) {
    if (item?.type === 'reply') heads.push(item)
    else if (item?.type === 'image') images.push(item)
    else rest.push(item)
  }
  if (!images.length) return items
  const content = []
  for (const image of images) {
    if (content.length) content.push({ type: 'text', text: '\n' })
    content.push(image)
  }
  if (rest.length) {
    const first = rest[0]
    if (!(first?.type === 'text' && /^\s*\n/.test(String(first.text || '')))) {
      content.push({ type: 'text', text: '\n\n' })
    }
  }
  return [...heads, ...content, ...rest]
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

function rejected (error) {
  if (!error) return false
  const detail = error.detail ?? error.response?.data ?? error
  const status = detail.status ?? error.response?.status
  if (status && ![400, 403, 422].includes(status)) return false
  return [40035008, 40035009, 40035010].includes(Number(detail.code)) ||
    (!!(status || Number(detail.code)) && /markdown|keyboard|custom_template_id|模板|按钮/i.test(detail.message || ''))
}

// Each fallback belongs to exactly one piece. Never replay a successful prefix.
export async function deliver ({ Pieces, fallbacks = [], invalidations = [], invalidate, templates = [] }, send) {
  let result
  for (const [index, piece] of Pieces.entries()) {
    try {
      result = await send(piece)
    } catch (error) {
      if (!rejected(error)) throw error
      const code = error.detail?.code ?? error.response?.data?.code ?? error.code
      if ([40035008, 40035009, 40035010].includes(Number(code))) {
        for (const url of invalidations[index] || []) invalidate?.(url)
      }
      if (templates[index] && ![40035008, 40035009, 40035010].includes(Number(code))) {
        result = await deliver(await templates[index](), send)
        continue
      }
      if (!fallbacks[index]?.length) throw error
      for (const part of fallbacks[index]) result = await send(part)
    }
  }
  return result
}

function plain (items) {
  if (items.some(i => isMedia(i.file))) return []
  const parts = []
  let text = []
  for (const item of items) {
    if (item.type === 'image') {
      parts.push([...text, { type: 'image', file: item.file }])
      text = []
    } else text.push(item)
  }
  if (text.length) parts.push(text)
  return parts
}

export async function buildMarkdown (data, { mode, scene, config, resolve, format, image, other, priority, rules, hook, invalidate }) {
  const Pieces = [], fallbacks = [], invalidations = [], templates = []
  let reply, content = '', originals = [], buttons = [], manual
  const push = (piece, fallback) => {
    const md = piece[0]
    if (md.type === 'markdown' && config.force_verify_image_resource === true) md.force_verify_image_resource ??= true
    invalidations.push(originals.filter(i => isMedia(i.url)).map(i => i.url))
    Pieces.push(piece)
    fallbacks.push(fallback)
  }
  const template = mode === 'template' && config.id
  const flush = () => {
    if (!manual && !content && !originals.length && !buttons.length) return
    if (config.inlineButtons === true && !manual && mode !== 'template') {
      const retained = []
      for (const row of buttons) {
        if (row.type !== 'button' || !row.buttons) { retained.push(row); continue }
        const keep = []
        for (const button of [row.buttons].flat()) {
          if (!publicCommand(button)) { keep.push(button); continue }
          const { action, render_data } = button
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
      if (!template) content += `![${description}](${url})`
      originals.push({ type: 'image', file, url, description, width: pic.width, height: pic.height })
    } else if (i.type === 'at') {
      const target = i.qq || i.id || i.user_id
      if (!target) continue
      const user_id = target === 'all' ? 'all' : await resolve(target)
      content += at(user_id, scene)
      originals.push({ type: 'at', user_id })
    } else if (i.type === 'text' || i.type === 'forward') {
      const text = String(i.text ?? '').replaceAll('@everyone', 'everyone')
      content += text
      if (text) originals.push({ type: 'text', text })
    } else if (i.type === 'qqbot-cmd') {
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

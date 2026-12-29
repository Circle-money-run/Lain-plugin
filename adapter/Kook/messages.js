import { basename } from 'node:path'
import { fileTypeFromBuffer } from 'file-type'

export const bare = id => String(id ?? '').replace(/^ko_/, '')
export const key = id => `ko_${bare(id)}`
const media = { image: 2, video: 3, file: 4, record: 8 }
const labels = { image: '图片', video: '视频', file: '文件', record: '音频' }
const section = (content, type = 'plain-text') => ({ type: 'section', text: { type, content } })

export function decode (raw, self) {
  const extra = raw.extra || raw
  const message = []
  const mentions = new Set()
  function mention (id) {
    const qq = id === 'all' ? 'all' : id === 'here' ? 'online' : key(id)
    mentions.add(qq)
    message.push({ type: 'at', qq, text: `@${qq}` })
  }
  function text (value, markdown) {
    if (typeof value !== 'string') return
    if (!markdown) return message.push({ type: 'text', text: value })
    const parts = value.split(/\(met\)(\d+|all|here)\(met\)/g)
    parts.forEach((part, index) => {
      if (index % 2) mention(part)
      else if (part) message.push({ type: 'text', text: part.replace(/\\(.)/g, '$1') })
    })
  }
  function attachment (type, url, name) {
    if (typeof url === 'string') message.push({ type, url, file: url, name })
  }
  const type = Number(raw.type)
  const kind = Object.keys(media).find(k => media[k] === type)
  if (kind) attachment(kind, raw.content, extra.attachments?.name)
  else if (type === 10) {
    let cards
    try { cards = JSON.parse(raw.content) } catch {}
    if (Array.isArray(cards)) {
      for (const card of cards) {
        if (!Array.isArray(card?.modules)) continue
        for (const mod of card.modules) {
          if (!mod) continue
          if (['section', 'header'].includes(mod.type)) {
            text(mod.text?.content ?? mod.text, mod.text?.type === 'kmarkdown')
            if (mod.accessory?.type === 'image') attachment('image', mod.accessory.src)
          } else if (Array.isArray(mod.elements)) {
            for (const el of mod.elements) if (el?.type === 'image') attachment('image', el.src)
          } else if (['video', 'audio', 'file'].includes(mod.type)) {
            attachment(mod.type === 'audio' ? 'record' : mod.type, mod.src, mod.title)
          }
        }
      }
    }
    if (!message.length) text(raw.content)
  } else text(raw.content, type === 9)
  for (const id of extra.mention || []) if (!mentions.has(key(id))) mention(id)
  if (extra.mention_all && !mentions.has('all')) mention('all')
  if (extra.mention_here && !mentions.has('online')) mention('here')
  const raw_message = message.map(i => i.type === 'text' ? i.text : i.url ? `[${labels[i.type]}: ${i.url}]` : '').join('').trim()
  const result = { message, raw_message, atme: mentions.has(self), atall: mentions.has('all'), at: [...mentions] }
  const quote = extra.quote ?? raw.quote
  if (quote) {
    const id = quote.rong_id ?? quote.msg_id ?? quote.id
    result.source = {
      user_id: key(quote.author?.id ?? quote.author_id), time: quote.create_at,
      message_id: id, seq: 0, rand: 0, message: quote.content
    }
    if (id) message.unshift({ type: 'reply', id })
  }
  return result
}

function buttons (segment) {
  const modules = []
  const rows = segment.buttons ? [segment.buttons] : segment.data || []
  for (const row of rows) {
    const elements = []
    for (const b of [row].flat()) {
      const action = b.action
      const link = b.link ?? (action?.type === 0 ? action.data : null)
      const input = b.input ?? action?.data
      const value = link || JSON.stringify(b.callback ? { callback: b.callback } : { input, send: b.send ?? action?.enter })
      if (!link && !input && !b.callback) continue
      elements.push({
        type: 'button', theme: 'primary', click: link ? 'link' : 'return-val', value,
        text: { type: 'plain-text', content: String(b.text ?? b.render_data?.label ?? input ?? b.callback ?? link) },
        ...b.KOOKBot
      })
    }
    while (elements.length) modules.push({ type: 'action-group', elements: elements.splice(0, 4) })
  }
  return modules
}

function * segments (msg) {
  for (const part of [msg].flat(Infinity)) {
    if (part == null) continue
    if (part.type === 'node') {
      for (const node of part.data) yield * segments(node.message)
    } else yield typeof part === 'object' ? part : { type: 'text', text: String(part) }
  }
}

async function upload (api, part) {
  const file = part.file?.file ?? part.file?.url ?? part.file ?? part.url
  const bytes = await Bot.Buffer(file)
  const format = await fileTypeFromBuffer(bytes).catch(() => undefined)
  const name = typeof file === 'string' && !file.startsWith('base64://') ? basename(file.split('?')[0]) : ''
  const filename = part.name || name || `file.${format?.ext || 'bin'}`
  const { data } = await api.asset.create(bytes, { filename, type: format?.mime })
  return { src: data.url, title: filename }
}

export async function encode (api, msg, { sendCard, sendButton }, quote) {
  const packets = []
  const modules = []
  const flush = () => {
    while (modules.length) {
      const card = { type: 'card', theme: 'primary', modules: modules.splice(0, 50) }
      const images = card.modules.filter(m => m.type === 'container').length
      packets.push({ type: 10, content: JSON.stringify([card]), quote, images })
    }
  }
  for (const part of segments(msg)) {
    const { type } = part
    if (type === 'reply') {
      quote = [part.id ?? part.message_id].flat()[0]
    } else if (type === 'raw') {
      flush()
      const [kind, content, reply = quote, extra] = part.data
      packets.push({ type: kind, content, quote: reply, extra })
    } else if (type === 'button') {
      if (sendButton) modules.push(...buttons(part))
    } else if (Object.hasOwn(media, type)) {
      const { src, title } = await upload(api, part)
      if (type === 'file') modules.push({ type, src, title })
      else if (!sendCard) packets.push({ type: media[type], content: src, quote, images: Number(type === 'image') })
      else if (type === 'image') modules.push({ type: 'container', elements: [{ type, src }] })
      else modules.push({ type: type === 'record' ? 'audio' : type, src, title })
    } else {
      let content = part.text ?? JSON.stringify(part)
      if (type === 'at') {
        const id = bare(part.qq ?? part.id)
        content = `(met)${id === 'online' ? 'here' : id}(met)`
      } else if (type === 'markdown') content = part.data?.content ?? part.data ?? part.content
      if (!content) continue
      if (sendCard) modules.push(section(String(content), type === 'text' ? 'plain-text' : 'kmarkdown'))
      else packets.push({ type: 9, content: String(content), quote })
    }
    if (!sendCard) flush()
  }
  flush()
  return packets
}

import path from 'node:path'
import common from '../../lib/common/common.js'

function unescapeCQ (value, param = false) {
  if (param) value = value.replaceAll('&#44;', ',')
  return value.replaceAll('&#91;', '[').replaceAll('&#93;', ']').replaceAll('&amp;', '&')
}

// 字符串格式先分段再反转义，避免把转义后的普通文本识别成 CQ 码。
export function parseSegments (input) {
  if (Array.isArray(input)) {
    return input.flatMap(item => {
      if (item == null) return []
      if (typeof item !== 'object') return [{ type: 'text', data: { text: String(item) } }]
      const { type, data, ...fields } = item
      if (!type) return []
      return [{ type, data: data && typeof data === 'object' ? data : { ...fields, data } }]
    })
  }
  if (input && typeof input === 'object') return parseSegments([input])
  const text = String(input ?? '')
  const message = []
  let offset = 0
  for (const match of text.matchAll(/\[CQ:(\w+)((?:,[\w.-]+=[^\],]*)*)\]/g)) {
    if (match.index > offset) message.push({ type: 'text', data: { text: unescapeCQ(text.slice(offset, match.index)) } })
    const fields = match[2].split(',').slice(1).map(pair => {
      const i = pair.indexOf('=')
      return [pair.slice(0, i), unescapeCQ(pair.slice(i + 1), true)]
    })
    message.push({ type: match[1], data: Object.fromEntries(fields) })
    offset = match.index + match[0].length
  }
  if (offset < text.length) message.push({ type: 'text', data: { text: unescapeCQ(text.slice(offset)) } })
  return message
}

async function media (input) {
  const file = await Bot.FormatFile(input)
  if (typeof file === 'string' && /^(?:https?|file|base64):\/\//i.test(file)) return file
  if (file instanceof Uint8Array) return 'base64://' + Buffer.from(file).toString('base64')
  return 'base64://' + await Bot.Base64(file)
}

export async function uploadParams (input, name) {
  let file = await Bot.FormatFile(input)
  if (file instanceof Uint8Array) file = 'base64://' + Buffer.from(file).toString('base64')
  if (typeof file !== 'string' || !file) throw new TypeError('文件内容无效')
  const url = /^https?:\/\//i.test(file)
  const encoded = file.startsWith('base64://')
  if (!url && !encoded) {
    file = file.replace(/^file:\/\//, '').replace(/^\/([A-Za-z]:[\\/])/, '$1')
    if (!path.isAbsolute(file)) file = path.resolve(file)
  }
  const fallback = encoded ? '' : path.basename(url ? new URL(file).pathname : file)
  return { file, name: name || fallback || 'file.bin' }
}

function toParts (value) {
  if (Array.isArray(value)) return value.flatMap(toParts)
  if (value == null) return []
  if (value?.test && Array.isArray(value.message)) return value.message
  if (value?.data?.type === 'test' && Array.isArray(value.msg)) return value.msg
  if (value?.type === 'xml' && Array.isArray(value.msg)) return value.msg
  return common.array(value)
}

// 普通文件由调用方使用上传 API 发送，转发里的文件只能保留在节点 content 中。
export async function encodeMessage (value, inline = false) {
  const message = []
  const files = []
  const nodes = []
  const logs = []
  let meta
  for (const part of (Array.isArray(value) ? value.flat(Infinity) : [value])) {
    if (part?.data?.type === 'test') meta = part.data
    for (const segment of toParts(part)) {
      const item = typeof segment === 'object' ? segment : { type: 'text', text: segment }
      const { type, data, ...fields } = item
      if (!type || type === 'button') continue
      const props = data && typeof data === 'object' ? { ...fields, ...data } : fields
      let payload = props
      switch (type) {
        case 'text':
          if (props.text == null || props.text === '') continue
          payload = { text: String(props.text) }
          break
        case 'at':
          payload = { qq: String(props.qq ?? props.id) }
          break
        case 'reply':
          payload = { id: String(props.id ?? props.message_id) }
          break
        case 'file':
          if (!inline) {
            files.push({ file: props.url || props.file, name: props.name })
            continue
          }
          payload = { file: await media(props.url || props.file), name: props.name }
          break
        case 'image':
        case 'record':
        case 'video':
          payload = { file: await media(props.url || props.file) }
          if (props.summary != null) payload.summary = props.summary
          break
        case 'poke':
          payload = data ?? { type: props.id, id: 0, strength: props.strength || 0 }
          break
        case 'xml':
        case 'json': {
          const content = data?.data ?? data ?? props.content
          payload = { data: typeof content === 'string' ? content : JSON.stringify(content) }
          break
        }
        case 'location':
          payload = { ...props, lon: props.lon ?? props.lng }
          break
        case 'markdown': {
          const content = props.content
          payload = { content: content?.type === 'image' ? '![text #208px #320px](' + content.file + ')' : (content?.text ?? content) }
          break
        }
        case 'forward':
          if (props.text != null) {
            message.push({ type: 'text', data: { text: String(props.text) } })
            logs.push('[文本]')
            continue
          }
          break
        case 'node': {
          const node = data?.type === 'node' ? data : { type, data: props }
          if (inline) message.push(node)
          else nodes.push(node)
          continue
        }
        case 'raw':
          if (data?.type) message.push(data)
          continue
      }
      message.push({ type, data: payload })
      logs.push(type === 'text' ? payload.text : '[' + type + ']')
    }
  }
  return { message, files, nodes, node: meta || {}, raw_message: logs.join('').slice(0, 300) }
}

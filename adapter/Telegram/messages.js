import { basename } from 'node:path'
import { fileTypeFromBuffer } from 'file-type'
import { imageSize } from 'image-size'

export const bare = id => String(id ?? '').replace(/^tg_/, '')
export const key = id => `tg_${bare(id)}`
const MAX_TEXT_LENGTH = 4096

function splitText (text, limit = MAX_TEXT_LENGTH) {
  const chunks = []
  let rest = String(text ?? '')
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit)
    if (cut <= 0) cut = limit
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n/, '')
  }
  if (rest) chunks.push(rest)
  return chunks
}

function * flattenSegments (msg) {
  for (const part of [msg].flat(Infinity)) {
    if (part == null) continue
    if (part.type === 'node') {
      for (const node of part.data || []) yield * flattenSegments(node.message ?? node)
    } else {
      yield typeof part === 'object' ? part : { type: 'text', text: String(part) }
    }
  }
}

export function buildInlineKeyboard (segment, registerCallback) {
  const keyboard = []
  const rows = segment.buttons ? [segment.buttons] : segment.data || []
  for (const row of rows) {
    const line = []
    for (const btn of [row].flat()) {
      if (!btn || typeof btn !== 'object') continue
      const action = btn.action
      const link = btn.link ?? (action?.type === 0 ? action.data : null)
      const input = btn.input ?? action?.data
      const label = String(btn.text ?? btn.label ?? btn.render_data?.label ?? input ?? btn.callback ?? link ?? '')
      if (!label) continue
      if (link) {
        line.push({ text: label, url: String(link) })
        continue
      }
      const payload = btn.callback ?? input
      if (!payload) continue
      const data = registerCallback
        ? registerCallback({ input: btn.callback ? undefined : String(payload), callback: btn.callback ? String(btn.callback) : undefined, send: btn.send ?? action?.enter ?? true })
        : String(payload).slice(0, 64)
      line.push({ text: label, callback_data: data })
    }
    if (line.length) keyboard.push(line)
  }
  return keyboard
}

export function decode (raw, me) {
  const selfId = key(me.id)
  const selfUsername = me.username ? `@${me.username}`.toLowerCase() : ''
  const message = []
  const mentions = new Set()
  let atme = false

  const rawText = raw.text ?? raw.caption ?? ''
  const entities = raw.entities ?? raw.caption_entities ?? []

  if (rawText) {
    let cleaned = rawText
    for (const entity of entities) {
      if (entity.type === 'mention') {
        const mention = rawText.slice(entity.offset, entity.offset + entity.length)
        if (selfUsername && mention.toLowerCase() === selfUsername) {
          atme = true
          mentions.add(selfId)
          message.push({ type: 'at', qq: selfId, text: mention })
        }
      } else if (entity.type === 'text_mention' && entity.user?.id) {
        const uid = key(entity.user.id)
        mentions.add(uid)
        if (uid === selfId) atme = true
        message.push({ type: 'at', qq: uid, text: rawText.slice(entity.offset, entity.offset + entity.length) })
      } else if (entity.type === 'bot_command' && selfUsername) {
        const cmd = rawText.slice(entity.offset, entity.offset + entity.length)
        if (cmd.toLowerCase().endsWith(selfUsername)) {
          cleaned = cleaned.replace(cmd, cmd.slice(0, -selfUsername.length))
          atme = true
        }
      }
    }
    message.push({ type: 'text', text: cleaned })
  }

  if (Array.isArray(raw.photo) && raw.photo.length) {
    const largest = raw.photo[raw.photo.length - 1]
    message.push({ type: 'image', file: largest.file_id, file_id: largest.file_id })
  }
  if (raw.document) {
    message.push({ type: 'file', file: raw.document.file_id, file_id: raw.document.file_id, name: raw.document.file_name })
  }
  if (raw.voice) {
    message.push({ type: 'record', file: raw.voice.file_id, file_id: raw.voice.file_id })
  }
  if (raw.audio) {
    message.push({ type: 'record', file: raw.audio.file_id, file_id: raw.audio.file_id, name: raw.audio.file_name })
  }
  if (raw.video) {
    message.push({ type: 'video', file: raw.video.file_id, file_id: raw.video.file_id, name: raw.video.file_name })
  }
  if (raw.sticker) {
    message.push({ type: 'image', file: raw.sticker.file_id, file_id: raw.sticker.file_id })
  }

  const result = {
    message,
    raw_message: message.filter(i => i.type === 'text').map(i => i.text).join('').trim(),
    atme,
    atall: false,
    at: [...mentions]
  }

  if (raw.reply_to_message) {
    const reply = raw.reply_to_message
    if (reply.from?.id && key(reply.from.id) === selfId) result.atme = true
    result.source = {
      user_id: reply.from?.id ? key(reply.from.id) : '',
      time: reply.date,
      message_id: reply.message_id,
      seq: reply.message_id,
      rand: 0,
      message: reply.text ?? reply.caption ?? ''
    }
    if (reply.message_id != null) {
      message.unshift({ type: 'reply', id: reply.message_id })
    }
  }

  return result
}

async function resolveBuffer (part) {
  const raw = part.file?.file ?? part.file?.url ?? part.file ?? part.url
  const buffer = await Bot.Buffer(raw)
  const detected = await fileTypeFromBuffer(buffer).catch(() => undefined)
  const sourceName = typeof raw === 'string' && !raw.startsWith('base64://') ? basename(raw.split('?')[0]) : ''
  const filename = part.name || sourceName || `file.${detected?.ext || 'bin'}`
  return { buffer, detected, filename }
}

export async function sendSegments ({ client, chatId, msg, config = {}, quote, resolveMention, registerCallback, onSent }) {
  const opts = {}
  if (quote != null) opts.reply_to_message_id = quote
  const inlineKeyboard = []
  const data = []
  const message_id = []
  let textBuffer = ''

  const collectSent = (ret, kind = 'text') => {
    if (!ret) return
    data.push(ret)
    if (ret.message_id != null) message_id.push(ret.message_id)
    onSent?.(kind)
  }

  const flushText = async (withMarkup = false) => {
    if (!textBuffer) return
    const chunks = splitText(textBuffer)
    textBuffer = ''
    for (let i = 0; i < chunks.length; i++) {
      const sendOpts = { ...opts }
      if (withMarkup && i === chunks.length - 1 && inlineKeyboard.length) {
        sendOpts.reply_markup = { inline_keyboard: inlineKeyboard.splice(0) }
      }
      collectSent(await client.sendMessage(chatId, chunks[i], sendOpts), 'text')
    }
  }

  const maxWidth = Number(config.image?.width) || 1280
  const maxHeight = Number(config.image?.height) || 1280

  for (const part of flattenSegments(msg)) {
    switch (part.type) {
      case 'text':
        textBuffer += String(part.text ?? '')
        break
      case 'reply':
        if (part.id != null || part.message_id != null) {
          opts.reply_to_message_id = part.id ?? part.message_id
        }
        break
      case 'at': {
        const mention = await resolveMention?.(part.qq ?? part.id)
        if (mention) textBuffer += mention
        break
      }
      case 'button':
        if (config.sendButton) {
          inlineKeyboard.push(...buildInlineKeyboard(part, registerCallback))
        }
        break
      case 'image': {
        await flushText()
        const { buffer, detected, filename } = await resolveBuffer(part)
        let sendAsDocument = false
        try {
          const size = imageSize(buffer)
          if (size.height > maxHeight || size.width > maxWidth) sendAsDocument = true
        } catch {}
        const fileOpts = { filename, contentType: detected?.mime }
        const ret = sendAsDocument
          ? await client.sendDocument(chatId, buffer, opts, fileOpts)
          : await client.sendPhoto(chatId, buffer, opts, fileOpts)
        collectSent(ret, 'image')
        break
      }
      case 'record': {
        await flushText()
        const { buffer, detected, filename } = await resolveBuffer(part)
        const ext = detected?.ext
        const fileOpts = { filename, contentType: detected?.mime }
        let ret
        if (ext === 'mp3' || ext === 'm4a') ret = await client.sendAudio(chatId, buffer, opts, fileOpts)
        else if (ext === 'opus' || ext === 'ogg') ret = await client.sendVoice(chatId, buffer, opts, fileOpts)
        else ret = await client.sendDocument(chatId, buffer, opts, fileOpts)
        collectSent(ret, 'text')
        break
      }
      case 'video': {
        await flushText()
        const { buffer, detected, filename } = await resolveBuffer(part)
        collectSent(await client.sendVideo(chatId, buffer, opts, { filename, contentType: detected?.mime }), 'text')
        break
      }
      case 'file': {
        await flushText()
        const { buffer, detected, filename } = await resolveBuffer(part)
        collectSent(await client.sendDocument(chatId, buffer, opts, { filename, contentType: detected?.mime }), 'text')
        break
      }
      case 'markdown':
        textBuffer += String(part.data?.content ?? part.data ?? part.content ?? '')
        break
      default:
        textBuffer += JSON.stringify(part)
        break
    }
  }

  await flushText(true)

  // 若仅有按钮没有文本，补发一条极简提示消息挂载内联键盘。
  if (inlineKeyboard.length) {
    collectSent(await client.sendMessage(chatId, '请选择操作：', {
      ...opts,
      reply_markup: { inline_keyboard: inlineKeyboard.splice(0) }
    }), 'text')
  }

  return { data, message_id }
}

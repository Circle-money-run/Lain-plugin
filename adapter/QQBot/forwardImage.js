import { Buffer } from 'node:buffer'
import sizeOf from 'image-size'

const maxNodes = 100
const maxImages = 16
const maxImageBytes = 4 * 1024 * 1024
const maxAvatarBytes = 512 * 1024
const maxText = 30000
const maxHeight = 16000
const timeout = 15000
const avatarTimeout = 3000
const avatarCache = new Map()
const avatarPalette = [
  ['#0EA5E9', '#2563EB'],
  ['#10B981', '#0D9488'],
  ['#F59E0B', '#D97706'],
  ['#0284C7', '#0369A1'],
  ['#06B6D4', '#0891B2'],
  ['#6366F1', '#4338CA']
]
const URL_RE = /(https?:\/\/[^\s<>"'`]+)/g
let rendering = 0

const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

function formatInlineText (text) {
  const parts = String(text).split(URL_RE)
  return parts.map((part, idx) => idx % 2 === 1
    ? `<span class="link">${escape(part)}</span>`
    : escape(part)
  ).join('')
}

function imageData (file, limit = maxImageBytes) {
  if (typeof file === 'string' && file.startsWith('base64://') && file.length <= limit * 4 / 3 + 16) {
    file = Buffer.from(file.slice(9), 'base64')
  }
  if (!Buffer.isBuffer(file) || file.length > limit) return
  try {
    const { type, width, height } = sizeOf(file)
    const mime = { jpg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif' }[type]
    if (mime && width && height && width * height <= 6000000) {
      return { src: `data:image/${mime};base64,${file.toString('base64')}`, bytes: file.length }
    }
  } catch {}
}

async function resolveAvatarDataUrl (avatar) {
  if (!avatar) return ''
  if (typeof avatar === 'string' && avatar.startsWith('data:image/')) return avatar
  if (Buffer.isBuffer(avatar) || (typeof avatar === 'string' && avatar.startsWith('base64://'))) {
    return imageData(avatar, maxAvatarBytes)?.src || ''
  }
  if (typeof avatar !== 'string') return ''
  let parsed
  try {
    parsed = new URL(avatar.trim())
    if (!['http:', 'https:'].includes(parsed.protocol)) return ''
  } catch {
    return ''
  }
  const key = parsed.href
  const cached = avatarCache.get(key)
  if (cached && cached.until > Date.now()) return cached.src

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), avatarTimeout)
  timer.unref?.()
  try {
    const res = await fetch(key, { signal: controller.signal })
    if (!res.ok) return ''
    const len = Number(res.headers.get('content-length') || 0)
    if (len > maxAvatarBytes) return ''
    const buf = Buffer.from(await res.arrayBuffer())
    const src = imageData(buf, maxAvatarBytes)?.src || ''
    if (src) {
      if (avatarCache.size >= 32) avatarCache.delete(avatarCache.keys().next().value)
      avatarCache.set(key, { src, until: Date.now() + 30 * 60 * 1000 })
    }
    return src
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}

function authorTime (time) {
  if (time == null || time === '') return ''
  const value = Number(time)
  const date = new Date(Number.isFinite(value) ? (value < 1e12 ? value * 1000 : value) : time)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date)
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]))
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`
}

function isBotNode (node, options) {
  const uid = node.user_id != null ? String(node.user_id).trim() : ''
  const nick = node.nickname != null ? String(node.nickname).trim() : ''
  const defaultId = options.defaultUserId != null ? String(options.defaultUserId).trim() : ''
  const globalUin = typeof globalThis.Bot?.uin !== 'undefined' ? String(globalThis.Bot.uin) : ''
  if (!nick && (!uid || uid === '88888' || (globalUin && uid === globalUin) || (defaultId && uid === defaultId))) {
    return true
  }
  if (defaultId && uid === defaultId) return true
  if (options.defaultAuthor && nick === options.defaultAuthor && (!uid || uid === '88888' || uid === globalUin || uid === defaultId)) {
    return true
  }
  return false
}

function pickPalette (name) {
  let hash = 0
  for (const ch of String(name || 'U')) hash = ((hash * 31) + ch.codePointAt(0)) >>> 0
  return avatarPalette[hash % avatarPalette.length]
}

function renderAvatar (author, avatarSrc, fromBot) {
  const wrapClass = fromBot ? 'avatar-wrap avatar-bot' : 'avatar-wrap avatar-user'
  if (avatarSrc) {
    return `<div class="${wrapClass}"><div class="avatar"><img src="${avatarSrc}" alt=""></div></div>`
  }
  const initial = Array.from(String(author || '?').trim())[0] || '?'
  const [from, to] = pickPalette(author)
  return `<div class="${wrapClass}"><div class="avatar avatar-text" style="background:linear-gradient(135deg,${from},${to})">${escape(initial)}</div></div>`
}

export function forwardPage (nodes, options = {}) {
  if (nodes.length > maxNodes) throw new Error('QQ 合并转发长图节点过多')
  const extras = []
  let images = 0
  let bytes = 0
  let textLength = 0
  let lineCount = 0

  const title = String(options.title || '聊天记录').trim().slice(0, 80) || '聊天记录'
  const defaultAuthor = options.defaultAuthor ? String(options.defaultAuthor).trim() : ''
  const defaultAvatar = typeof options.defaultAvatar === 'string' && options.defaultAvatar.startsWith('data:image/')
    ? options.defaultAvatar
    : ''

  const rows = nodes.map((node, index) => {
    const bodyParts = []
    let inline = []
    const flushInline = () => {
      if (!inline.length) return
      bodyParts.push(`<div class="line">${inline.join('')}</div>`)
      inline = []
    }
    for (const item of node.message) {
      const type = item?.type
      if (type === 'reply') continue
      if (type === 'image') {
        flushInline()
        const image = imageData(item.url || item.file)
        if (image && images < maxImages && bytes + image.bytes <= maxImageBytes) {
          images++
          bytes += image.bytes
          bodyParts.push(`<img class="msg-img" src="${image.src}" alt="图片">`)
          continue
        }
        extras.push(item)
        bodyParts.push('<div class="note">[图片见后续消息]</div>')
        continue
      }
      const labels = { record: '语音', audio: '音频', video: '视频', file: '文件' }
      if (Object.hasOwn(labels, type)) {
        flushInline()
        extras.push(item)
        bodyParts.push(`<div class="note">[${labels[type]}见后续消息]</div>`)
        continue
      }
      if (type === 'at') {
        const label = `@${item.name ?? item.qq ?? item.user_id ?? item.id ?? ''}`
        textLength += label.length
        if (textLength > maxText) throw new Error('QQ 合并转发长图正文过长')
        inline.push(`<span class="mention">${escape(label)}</span>`)
        continue
      }
      const text = typeof item === 'string' ? item : (item.text ?? item.label ?? `[${type}]`)
      const str = String(text)
      textLength += str.length
      lineCount += str.split('\n').length
      if (textLength > maxText) throw new Error('QQ 合并转发长图正文过长')
      inline.push(formatInlineText(str))
    }
    flushInline()

    const fromBot = isBotNode(node, options)
    const rawAuthor = fromBot
      ? (node.nickname || defaultAuthor || node.user_id || '机器人')
      : (node.nickname || node.user_id || defaultAuthor || '未知发送者')
    const author = String(rawAuthor).slice(0, 100)
    const timeStr = authorTime(node.time)
    const avatarHtml = renderAvatar(author, fromBot ? defaultAvatar : '', fromBot)
    const badgeHtml = fromBot && defaultAuthor ? '<span class="bot-tag"><span>BOT</span></span>' : ''
    const timeHtml = timeStr ? `<time>${escape(timeStr)}</time>` : ''
    const bubbleClass = fromBot ? 'bubble bubble-bot' : 'bubble bubble-user'
    const seq = String(index + 1).padStart(2, '0')

    return `<div class="msg-row"><div class="seq-col">${avatarHtml}<div class="seq-no">#${seq}</div></div><div class="msg-main"><div class="meta"><span class="author">${escape(author)}</span>${badgeHtml}${timeHtml}</div><div class="${bubbleClass}">${bodyParts.join('')}</div></div></div>`
  }).join('')

  const countLabel = String(nodes.length).padStart(2, '0')
  const botChipHtml = defaultAuthor ? `<div class="st-chip st-ms"><span>${escape(defaultAuthor.slice(0, 24))}</span></div>` : ''
  const footLeft = defaultAuthor ? `${defaultAuthor.slice(0, 32)} · 聊天记录` : '聊天记录'
  const compact = textLength > 1500 || lineCount > 25 || nodes.length > 12

  return {
    extras,
    html: `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font:18px/1.65 "Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;color:#0f172a;background:#f4faff;-webkit-font-smoothing:antialiased}
.mono{font-family:"Cascadia Code","JetBrains Mono",Consolas,"Microsoft YaHei",monospace}
main{position:relative;width:780px;padding:28px 30px;isolation:isolate;overflow:hidden;background-color:#f4faff;background-image:radial-gradient(rgba(56,189,248,0.26) 1.6px,transparent 1.6px),linear-gradient(125deg,#e0f2fe 0%,#ffffff 52%,#ecfeff 100%);background-size:18px 18px,100% 100%}
main.compact{width:960px;padding:24px 26px}
main.compact .chat-list{padding:16px 18px 12px}
main.compact .msg-row{gap:12px;margin-bottom:14px}
main.compact .avatar{width:40px;height:40px;border-radius:10px}
main.compact .bubble{padding:10px 14px;font-size:14px;line-height:1.52;font-family:"Cascadia Code","JetBrains Mono",Consolas,"PingFang SC","Microsoft YaHei",monospace}
.header{position:relative;z-index:3;display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-bottom:14px}
.ep-badge{display:inline-flex;align-items:center;gap:12px;min-width:0;flex:1}
.ep-num{background:#0f172a;color:#ffffff;padding:6px 15px;font-size:13px;font-weight:900;letter-spacing:0.08em;transform:skewX(-12deg);border-radius:4px;box-shadow:4px 4px 0 #38bdf8;flex-shrink:0}
.ep-num span{display:inline-block;transform:skewX(12deg)}
.ep-title{font-size:21px;font-weight:900;color:#0f172a;letter-spacing:0.03em;overflow-wrap:anywhere;min-width:0}
.ep-status{display:flex;align-items:center;gap:8px;flex-shrink:0}
.st-chip{padding:5px 12px;border-radius:6px;font-size:12px;font-weight:900;transform:skewX(-10deg)}
.st-chip span{display:inline-block;transform:skewX(10deg)}
.st-ok{background:#0ea5e9;color:#ffffff;border:2px solid #0f172a}
.st-ms{background:#fde047;color:#0f172a;border:2px solid #0f172a}
.frame{position:relative;z-index:3;background:rgba(255,255,255,0.96);border:2.5px solid #0f172a;border-radius:14px;overflow:hidden;box-shadow:8px 8px 0 rgba(14,165,233,0.52)}
.cmd-strip{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:11px 20px;background:#e0f2fe;border-bottom:2px solid #0f172a;font-size:13px;font-weight:800;color:#0c4a6e}
.chat-list{padding:22px 22px 16px}
.msg-row{display:flex;align-items:flex-start;gap:14px;margin-bottom:18px}
.msg-row:last-child{margin-bottom:4px}
.seq-col{display:flex;flex-direction:column;align-items:center;gap:5px;flex-shrink:0}
.avatar-wrap{flex-shrink:0}
.avatar{width:48px;height:48px;border-radius:12px;overflow:hidden;border:2.5px solid #0f172a;box-shadow:3px 3px 0 #38bdf8;background:#e0f2fe}
.avatar-user .avatar{box-shadow:3px 3px 0 #f59e0b}
.avatar img{display:block;width:100%;height:100%;object-fit:cover}
.avatar-text{display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:20px;font-weight:900;user-select:none}
.seq-no{font:900 11px/1 "Cascadia Code","JetBrains Mono",Consolas,monospace;color:#0284c7}
.msg-main{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start}
.meta{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 7px 2px}
.author{font-size:15.5px;font-weight:900;color:#0f172a;overflow-wrap:anywhere}
.bot-tag{display:inline-flex;padding:1.5px 9px;background:#0f172a;color:#38bdf8;font:900 11px/1.3 "Cascadia Code","JetBrains Mono",Consolas,monospace;transform:skewX(-10deg);border-radius:3px}
.bot-tag span{transform:skewX(10deg)}
time{font:700 12px/1.3 "Cascadia Code","JetBrains Mono",Consolas,monospace;color:#64748b}
.bubble{display:inline-block;max-width:100%;padding:12px 17px;border-radius:4px 14px 14px 14px;border:2px solid #0f172a}
.bubble-bot{background:#f0f9ff;box-shadow:4px 4px 0 #7dd3fc}
.bubble-user{background:#fffbeb;box-shadow:4px 4px 0 #fbbf24}
.line{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;color:#0f172a}
.line+.line{margin-top:5px}
.mention{display:inline-block;padding:0 8px;margin-right:6px;background:#0f172a;color:#fde047;border-radius:5px;font-weight:800}
.link{color:#0284c7;text-decoration:underline;text-underline-offset:3px;font-weight:700}
.note{display:inline-block;margin:4px 0;padding:4px 11px;border-radius:6px;background:#e0f2fe;border:1.5px solid #0f172a;color:#0c4a6e;font:700 14px/1.4 "Cascadia Code","JetBrains Mono","Microsoft YaHei",monospace}
.msg-img{display:block;max-width:100%;max-height:380px;border-radius:10px;margin:8px 0;border:2px solid #0f172a;box-shadow:4px 4px 0 rgba(56,189,248,0.45)}
.obi-strip{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 20px;background:linear-gradient(90deg,#f0f9ff 0%,#e0f2fe 100%);border-top:2px solid #0f172a;color:#0c4a6e}
.obi-left{font-size:13px;font-weight:800;letter-spacing:0.03em;overflow-wrap:anywhere}
.obi-left .star{color:#0284c7;margin-right:6px}
.obi-meta{font-size:12px;font-weight:800;color:#0369a1;flex-shrink:0}
</style>
<main id="container"${compact ? ' class="compact"' : ''}>
  <header class="header">
    <div class="ep-badge">
      <div class="ep-num mono"><span>LOG // ${countLabel}</span></div>
      <div class="ep-title">${escape(title)}</div>
    </div>
    <div class="ep-status mono">
      <div class="st-chip st-ok"><span>CHAT LOG</span></div>
      ${botChipHtml}
    </div>
  </header>
  <div class="frame">
    <div class="cmd-strip mono">
      <span>▶ 合并转发记录</span>
      <span>${nodes.length} MESSAGES</span>
    </div>
    <div class="chat-list">${rows}</div>
    <footer class="obi-strip">
      <div class="obi-left"><span class="star">✦</span>${escape(footLeft)}</div>
      <div class="obi-meta mono">共 ${nodes.length} 条消息</div>
    </footer>
  </div>
</main></html>`
  }
}

export async function renderForward (nodes, options = {}) {
  const defaultAvatar = await resolveAvatarDataUrl(options.defaultAvatar)
  const { html, extras } = forwardPage(nodes, { ...options, defaultAvatar })
  if (rendering >= 2) throw new Error('QQ 合并转发长图渲染繁忙')
  rendering++
  let page
  let timer
  let closing
  let expired = false
  const close = () => {
    if (page && !page.isClosed()) return (closing ??= page.close().catch(() => {}))
  }
  const task = (async () => {
    const { default: loader } = await import('../../../../lib/renderer/loader.js')
    const renderer = loader.getRenderer('puppeteer')
    const browser = expired ? undefined : await renderer.browserInit?.()
    if (!browser || expired) throw new Error('Puppeteer 不可用')
    page = await browser.newPage()
    try {
      if (expired) throw new Error('长图渲染超时')
      await page.setViewport({ width: 1024, height: 1200 })
      await page.setContent(html, { timeout, waitUntil: 'load' })
      const element = await page.$('#container')
      const box = await element?.boundingBox()
      if (!box || box.height > maxHeight) throw new Error('QQ 合并转发长图尺寸超限')
      const file = Buffer.from(await element.screenshot({ type: 'jpeg', quality: box.height > 4000 ? 82 : 90 }))
      if (file.length > maxImageBytes) throw new Error('QQ 合并转发长图体积超限')
      return { file, extras }
    } finally {
      await close()
    }
  })().finally(() => { rendering-- })
  try {
    return await Promise.race([task, new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        expired = true
        close()
        reject(new Error('QQ 合并转发长图渲染超时'))
      }, timeout)
      timer.unref()
    })])
  } finally {
    clearTimeout(timer)
  }
}

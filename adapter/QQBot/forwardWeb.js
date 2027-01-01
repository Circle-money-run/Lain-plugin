import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { authorTime, escape, imageData, isBotNode, pickPalette, resolveAvatarDataUrl } from './forwardImage.js'
import { forwardBaseUrl, forwardTtlHours } from './forwardSettings.js'

const keyPrefix = 'lain:qqbot:forward-web:'
const route = /^\/forward\/([A-Za-z0-9_-]{43})$/
const assetRoute = /^\/forward\/assets\/(tttgbnumber\.woff|NZBZ\.woff|HYWH-65W\.woff)$/
const maxRequestBytes = 8192
const maxPageBytes = 6 * 1024 * 1024
const maxSegments = 1000
const maxWebNodes = 200
const maxWebImages = 32
const maxWebImageBytes = 4 * 1024 * 1024
const maxWebText = 200000
const rateWindow = 60 * 1000
const rateLimit = 60
const bgMarker = '/*LAIN_FORWARD_BG*/'
const URL_RE = /(https?:\/\/[^\s<>"'`]+)/g
const resourcesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../resources')
const helpBgFile = path.join(resourcesDir, 'help/imgs/main.png')
const fontDir = path.join(resourcesDir, 'common/font')
const allowedFonts = new Set(['tttgbnumber.woff', 'NZBZ.woff', 'HYWH-65W.woff'])
const fontCache = new Map()

let helpBgPromise

function loadHelpBgCss () {
  helpBgPromise ??= (async () => {
    try {
      if (!fs.existsSync(helpBgFile)) return ''
      const { default: sharp } = await import('sharp')
      const buf = await sharp(helpBgFile)
        .resize({ width: 900, withoutEnlargement: true })
        .jpeg({ quality: 72, mozjpeg: true })
        .toBuffer()
      return `.bg-img{background:#091124 url("data:image/jpeg;base64,${buf.toString('base64')}") center 26% / cover no-repeat}`
    } catch {
      return ''
    }
  })()
  return helpBgPromise
}

function formatWebInline (text) {
  const parts = String(text).split(URL_RE)
  return parts.map((part, idx) => idx % 2 === 1
    ? `<a class="link" href="${escape(part)}" target="_blank" rel="noopener noreferrer">${escape(part)}</a>`
    : escape(part)
  ).join('')
}

function renderWebAvatar (author, avatarSrc, fromBot) {
  if (avatarSrc) {
    return `<div class="avatar ${fromBot ? 'avatar-bot' : 'avatar-user'}"><img src="${avatarSrc}" alt=""></div>`
  }
  const initial = Array.from(String(author || '?').trim())[0] || '?'
  const [from, to] = pickPalette(author)
  return `<div class="avatar ${fromBot ? 'avatar-bot' : 'avatar-user'} avatar-text" style="background:linear-gradient(135deg,${from},${to})">${escape(initial)}</div>`
}

export function forwardWebPage (nodes, options = {}) {
  if (nodes.length > maxWebNodes) throw new Error('QQ 转发网页节点过多')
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
  const ttlHours = forwardTtlHours(options.ttlHours)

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
        const image = imageData(item.url || item.file, maxWebImageBytes)
        if (image && images < maxWebImages && bytes + image.bytes <= maxWebImageBytes) {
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
        if (textLength > maxWebText) throw new Error('QQ 转发网页正文过长')
        inline.push(`<span class="mention">${escape(label)}</span>`)
        continue
      }
      const text = typeof item === 'string' ? item : (item.text ?? item.label ?? `[${type}]`)
      const str = String(text)
      textLength += str.length
      lineCount += str.split('\n').length
      if (textLength > maxWebText) throw new Error('QQ 转发网页正文过长')
      inline.push(formatWebInline(str))
    }
    flushInline()

    const fromBot = isBotNode(node, options)
    const rawAuthor = fromBot
      ? (node.nickname || defaultAuthor || node.user_id || '机器人')
      : (node.nickname || node.user_id || defaultAuthor || '未知发送者')
    const author = String(rawAuthor).slice(0, 100)
    const timeStr = authorTime(node.time)
    const avatarHtml = renderWebAvatar(author, fromBot ? defaultAvatar : '', fromBot)
    const badgeHtml = fromBot && defaultAuthor ? '<span class="bot-tag">BOT</span>' : ''
    const timeHtml = timeStr ? `<time>${escape(timeStr)}</time>` : ''
    const bubbleClass = fromBot ? 'bubble bubble-bot' : 'bubble bubble-user'
    const seq = String(index + 1).padStart(2, '0')

    return `<article class="msg-row"><div class="avatar-col">${avatarHtml}<span class="seq">#${seq}</span></div><div class="msg-main"><div class="meta"><span class="author">${escape(author)}</span>${badgeHtml}${timeHtml}</div><div class="${bubbleClass}">${bodyParts.join('')}</div></div></article>`
  }).join('')

  const compact = textLength > 1500 || lineCount > 25 || nodes.length > 12
  const botChip = defaultAuthor ? `<span class="head-chip">${escape(defaultAuthor.slice(0, 32))}</span>` : ''
  const footBrand = defaultAuthor
    ? `<strong>${escape(defaultAuthor.slice(0, 32))}</strong> · Miao-Yunzai &amp; Lain-plugin`
    : '<strong>Miao-Yunzai</strong> &amp; Lain-plugin'

  return {
    extras,
    title,
    html: `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'self'">
<title>${escape(title)} · 铃音聊天记录</title>
<style>
@font-face{font-family:'Number';src:url("./assets/tttgbnumber.woff") format('woff');font-display:swap}
@font-face{font-family:'NZBZ';src:url("./assets/NZBZ.woff") format('woff');font-display:swap}
@font-face{font-family:'YS';src:url("./assets/HYWH-65W.woff") format('woff');font-display:swap}
*{box-sizing:border-box;margin:0;padding:0}
html{min-height:100%;background:#091124}
body{min-height:100%;background:transparent;color:#f1f5f9;font:16px/1.68 Number,"汉仪文黑-65W",YS,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;-webkit-font-smoothing:antialiased}
.bg-img{position:fixed;inset:0;z-index:0;background:radial-gradient(ellipse 75% 55% at 15% 10%,rgba(56,189,248,0.28),transparent 60%),radial-gradient(ellipse 65% 50% at 88% 18%,rgba(99,102,241,0.26),transparent 58%),radial-gradient(ellipse 60% 55% at 50% 95%,rgba(14,165,233,0.2),transparent 62%),linear-gradient(165deg,#091124 0%,#0f1c3a 48%,#080f20 100%)}
${bgMarker}
.bg-scrim{position:fixed;inset:0;z-index:1;background:linear-gradient(180deg,rgba(8,14,26,0.14) 0%,rgba(8,14,26,0.28) 55%,rgba(8,14,26,0.52) 100%)}
.page{position:relative;z-index:2;max-width:860px;margin:0 auto;padding:34px 22px 42px}
.page.compact{max-width:1020px}
.head-box{padding:10px 4px 22px}
.head-kicker{display:inline-flex;align-items:center;gap:8px;font:700 11.5px/1.2 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;letter-spacing:0.18em;color:#7dd3fc;margin-bottom:8px;text-shadow:0 1px 6px rgba(0,0,0,0.65)}
.head-title{font-family:Number,"印品南征北战NZBZ体",NZBZ,"汉仪文黑-65W",YS,"PingFang SC","Microsoft YaHei",sans-serif;font-size:34px;font-weight:400;line-height:1.28;color:#ffffff;letter-spacing:0.03em;text-shadow:0 0 1px #000,1px 2px 12px rgba(9,17,36,0.92);overflow-wrap:anywhere}
.head-sub{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin-top:11px;font-size:13px}
.head-chip{display:inline-flex;align-items:center;padding:3px 11px;border-radius:999px;background:rgba(255,255,255,0.16);border:1px solid rgba(255,255,255,0.34);color:#ffffff;font-weight:600;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.cont-box{border-radius:16px;overflow:hidden;background:rgba(255,255,255,0.13);backdrop-filter:blur(16px) saturate(140%);-webkit-backdrop-filter:blur(16px) saturate(140%);border:1px solid rgba(255,255,255,0.30);box-shadow:0 18px 42px rgba(0,0,0,0.28),inset 0 1px 0 rgba(255,255,255,0.32)}
.box-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px;background:rgba(255,255,255,0.10);border-bottom:1px solid rgba(255,255,255,0.20)}
.box-group{font-size:17px;font-weight:700;color:#ffffff;letter-spacing:0.03em}
.box-count{font:600 13px/1 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;color:#e0f2fe}
.chat-list{padding:22px 24px 18px}
.page.compact .chat-list{padding:16px 20px 14px}
.msg-row{display:flex;align-items:flex-start;gap:14px;margin-bottom:20px}
.msg-row:last-child{margin-bottom:2px}
.page.compact .msg-row{gap:12px;margin-bottom:14px}
.avatar-col{display:flex;flex-direction:column;align-items:center;gap:5px;flex-shrink:0}
.avatar{width:44px;height:44px;border-radius:50%;overflow:hidden;border:2px solid #38bdf8;background:rgba(15,28,58,0.8);box-shadow:0 2px 10px rgba(0,0,0,0.25)}
.avatar-user{border-color:#a5b4fc}
.avatar img{display:block;width:100%;height:100%;object-fit:cover}
.avatar-text{display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:18px;font-weight:700;user-select:none}
.seq{font:600 11.5px/1 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;color:rgba(224,242,254,0.85)}
.msg-main{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start}
.meta{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px}
.author{font-size:15.5px;font-weight:700;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.35);overflow-wrap:anywhere}
.bot-tag{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;background:rgba(56,189,248,0.24);border:1px solid rgba(125,211,252,0.58);color:#e0f2fe;font:700 10.5px/1.3 Number,"Cascadia Code",Consolas,monospace;letter-spacing:0.05em}
time{font:500 12.5px/1.3 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;color:rgba(241,245,249,0.78)}
.bubble{display:inline-block;max-width:100%;padding:11px 16px;border-radius:4px 14px 14px 14px;background:rgba(10,18,32,0.54);border:1px solid rgba(255,255,255,0.20);box-shadow:0 6px 18px rgba(0,0,0,0.18)}
.bubble-user{background:rgba(20,24,44,0.56);border-color:rgba(255,255,255,0.24)}
.page.compact .bubble{padding:9px 13px;font-size:13.5px;line-height:1.54;font-family:"Cascadia Code","JetBrains Mono",Consolas,"汉仪文黑-65W",YS,"PingFang SC","Microsoft YaHei",monospace}
.line{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;color:#f8fafc}
.line+.line{margin-top:5px}
.mention{display:inline-block;padding:0 7px;margin-right:6px;border-radius:6px;background:rgba(56,189,248,0.24);border:1px solid rgba(125,211,252,0.55);color:#e0f2fe;font-weight:700}
.link{color:#7dd3fc;text-decoration:underline;text-decoration-color:rgba(125,211,252,0.6);text-underline-offset:3px}
.note{display:inline-block;margin:4px 0;padding:4px 10px;border-radius:6px;background:rgba(56,189,248,0.18);border:1px solid rgba(125,211,252,0.42);color:#e0f2fe;font:600 13.5px/1.4 Number,"汉仪文黑-65W",YS,"Microsoft YaHei",monospace}
.msg-img{display:block;max-width:100%;max-height:460px;border-radius:10px;margin:8px 0;border:1px solid rgba(255,255,255,0.28);box-shadow:0 8px 20px rgba(0,0,0,0.32)}
.box-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:11px 20px;background:rgba(255,255,255,0.08);border-top:1px solid rgba(255,255,255,0.18);font-size:12.5px;color:rgba(241,245,249,0.85)}
.box-foot strong{color:#ffffff;font-weight:700}
@media (max-width: 600px){
  body{font-size:15px}
  .page{padding:20px 12px 28px}
  .head-title{font-size:25px}
  .box-head,.box-foot{padding:11px 14px}
  .chat-list{padding:16px 14px 12px}
  .msg-row{gap:10px;margin-bottom:16px}
  .avatar{width:36px;height:36px}
  .avatar-text{font-size:15px}
  .bubble{padding:9px 12px}
  .page.compact .bubble{font-size:12.5px}
}
</style></head><body>
  <div class="bg-img" aria-hidden="true"></div>
  <div class="bg-scrim" aria-hidden="true"></div>
  <main class="page${compact ? ' compact' : ''}">
    <header class="head-box">
      <div class="head-kicker">✦ LAIN-PLUGIN · CHAT ARCHIVE</div>
      <h1 class="head-title">${escape(title)}</h1>
      <div class="head-sub">${botChip}<span class="head-chip">共 ${nodes.length} 条消息</span><span class="head-chip">${ttlHours} 小时内有效</span></div>
    </header>
    <section class="cont-box">
      <div class="box-head">
        <div class="box-group">合并转发记录</div>
        <div class="box-count">${String(nodes.length).padStart(2, '0')} ITEMS</div>
      </div>
      <div class="chat-list">${rows}</div>
      <footer class="box-foot">
        <span>${footBrand}</span>
        <span>页面限时有效，过期自动清理</span>
      </footer>
    </section>
  </main>
</body></html>`
  }
}

export async function injectForwardBg (html) {
  if (typeof html !== 'string' || !html.includes(bgMarker)) return html
  const bgCss = await loadHelpBgCss()
  return bgCss ? html.replace(bgMarker, bgCss) : html
}

export function forwardRequestId (req) {
  const raw = req.originalUrl || req.url
  if (req.method !== 'GET' || typeof raw !== 'string') return
  // QQ 可能在链接后追加查询参数，路径本身不能解码或规范化。
  const urlPath = raw.split('?', 1)[0]
  const id = route.exec(urlPath)?.[1]
  if (id && urlPath === `/forward/${id}`) return id
}

export function forwardAssetName (req) {
  const raw = req.originalUrl || req.url
  if (req.method !== 'GET' || typeof raw !== 'string') return
  const urlPath = raw.split('?', 1)[0]
  const name = assetRoute.exec(urlPath)?.[1]
  if (name && allowedFonts.has(name) && urlPath === `/forward/assets/${name}`) return name
}

function loadFontBuffer (name) {
  if (!allowedFonts.has(name)) return null
  if (fontCache.has(name)) return fontCache.get(name)
  const filePath = path.join(fontDir, name)
  try {
    const buf = fs.readFileSync(filePath)
    fontCache.set(name, buf)
    return buf
  } catch {
    return null
  }
}

export function isForwardLogPath (raw) {
  if (typeof raw !== 'string') return false
  const urlPath = raw.split(/[?#]/, 1)[0].replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return /(?:^|[/\\])forward[/\\]/i.test(urlPath)
}

async function put (redis, key, value, seconds) {
  if (typeof redis?.setEx === 'function') return redis.setEx(key, seconds, value)
  if (typeof redis?.setex === 'function') return redis.setex(key, seconds, value)
  if (typeof redis?.set === 'function') return redis.set(key, value, { EX: seconds })
  throw new Error('QQ 转发网页存储不可用')
}

function allowed (clients, req) {
  const now = Date.now()
  const address = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 128)
  const entry = clients.get(address)
  if (!entry || now - entry.start >= rateWindow) {
    clients.set(address, { start: now, count: 1 })
    if (clients.size > 4096) clients.delete(clients.keys().next().value)
    return true
  }
  entry.count++
  return entry.count <= rateLimit
}

function send (res, status, body, contentType = 'text/plain; charset=utf-8') {
  res.statusCode = status
  res.setHeader('Content-Type', contentType)
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  res.end(body)
}

export async function createForwardRecord (nodes, settings, redis, options = {}) {
  const baseUrl = forwardBaseUrl(settings?.baseUrl)
  if (settings?.enabled !== true || !baseUrl) throw new Error('QQ 转发网页未启用或公网地址无效')
  if (nodes.reduce((count, node) => count + node.message.length, 0) > maxSegments) throw new Error('QQ 转发网页消息段过多')
  const ttlHours = forwardTtlHours(settings.ttlHours)
  const defaultAvatar = await resolveAvatarDataUrl(options.defaultAvatar)
  const { html, extras, title } = forwardWebPage(nodes, { ...options, defaultAvatar, ttlHours })
  if (Buffer.byteLength(html) > maxPageBytes) throw new Error('QQ 转发网页体积超限')
  const id = randomBytes(32).toString('base64url')
  await put(redis, keyPrefix + id, html, ttlHours * 3600)
  return { url: `${baseUrl}/forward/${id}`, extras, nodeCount: nodes.length, ttlHours, title }
}

export function registerForwardRoute (app, getSettings, getRedis) {
  const clients = new Map()
  app.get(assetRoute, (req, res) => {
    const name = forwardAssetName(req)
    if (!name || !getSettings().enabled) return send(res, 404, 'Not Found')
    if (!allowed(clients, req)) return send(res, 429, 'Too Many Requests')
    const buf = loadFontBuffer(name)
    if (!buf) return send(res, 404, 'Not Found')
    res.statusCode = 200
    res.setHeader('Content-Type', 'font/woff')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(buf)
  })
  app.get(route, async (req, res) => {
    const id = forwardRequestId(req)
    if (!id || !getSettings().enabled) return send(res, 404, 'Not Found')
    if (!allowed(clients, req)) return send(res, 429, 'Too Many Requests')
    if (Number(req.headers['content-length'] || 0) > maxRequestBytes || req.headers['transfer-encoding']) {
      return send(res, 413, 'Request Entity Too Large')
    }
    try {
      const html = await getRedis()?.get(keyPrefix + id)
      if (typeof html === 'string' && html && Buffer.byteLength(html) <= maxPageBytes) {
        return send(res, 200, await injectForwardBg(html), 'text/html; charset=utf-8')
      }
    } catch {}
    return send(res, 404, 'Not Found')
  })
}

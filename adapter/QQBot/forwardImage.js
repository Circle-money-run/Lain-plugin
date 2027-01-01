import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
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
const resourcesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../resources')
const helpBgFile = path.join(resourcesDir, 'help/imgs/main.png')
const fontDir = path.join(resourcesDir, 'common/font')
let rendering = 0
let assetsPromise

export function loadForwardAssets () {
  assetsPromise ??= (async () => {
    let bgCss = ''
    try {
      if (fs.existsSync(helpBgFile)) {
        const { default: sharp } = await import('sharp')
        const buf = await sharp(helpBgFile)
          .resize({ width: 900, withoutEnlargement: true })
          .jpeg({ quality: 72, mozjpeg: true })
          .toBuffer()
        const bgUrl = `data:image/jpeg;base64,${buf.toString('base64')}`
        bgCss = `.bg-img{background:#091124 url("${bgUrl}") center 26% / cover no-repeat}main.compact .bg-img{background:#091124 url("${bgUrl}") center top / 100% auto no-repeat}`
      }
    } catch {}

    const fontSpecs = [
      ['Number', 'tttgbnumber.woff'],
      ['NZBZ', 'NZBZ.woff'],
      ['YS', 'HYWH-65W.woff']
    ]
    const rules = []
    for (const [family, file] of fontSpecs) {
      try {
        const filePath = path.join(fontDir, file)
        if (!fs.existsSync(filePath)) continue
        const b64 = fs.readFileSync(filePath).toString('base64')
        rules.push(`@font-face{font-family:'${family}';src:url("data:font/woff;base64,${b64}") format('woff')}`)
      } catch {}
    }
    return { bgCss, fontCss: rules.join('\n') }
  })()
  return assetsPromise
}

export const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

function formatInlineText (text) {
  const parts = String(text).split(URL_RE)
  return parts.map((part, idx) => idx % 2 === 1
    ? `<span class="link">${escape(part)}</span>`
    : escape(part)
  ).join('')
}

export function imageData (file, limit = maxImageBytes) {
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

export async function resolveAvatarDataUrl (avatar) {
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

export function authorTime (time) {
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

export function isBotNode (node, options) {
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

export function pickPalette (name) {
  let hash = 0
  for (const ch of String(name || 'U')) hash = ((hash * 31) + ch.codePointAt(0)) >>> 0
  return avatarPalette[hash % avatarPalette.length]
}

function renderAvatar (author, avatarSrc, fromBot) {
  if (avatarSrc) {
    return `<div class="avatar ${fromBot ? 'avatar-bot' : 'avatar-user'}"><img src="${avatarSrc}" alt=""></div>`
  }
  const initial = Array.from(String(author || '?').trim())[0] || '?'
  const [from, to] = pickPalette(author)
  return `<div class="avatar ${fromBot ? 'avatar-bot' : 'avatar-user'} avatar-text" style="background:linear-gradient(135deg,${from},${to})">${escape(initial)}</div>`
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
  const extraFontCss = typeof options.fontCss === 'string' ? options.fontCss : ''
  const extraBgCss = typeof options.bgCss === 'string' ? options.bgCss : ''

  return {
    extras,
    html: `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<style>
${extraFontCss}
*{box-sizing:border-box;margin:0;padding:0}
body{margin:0;background:#091124;color:#f1f5f9;font:17px/1.68 Number,"汉仪文黑-65W",YS,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;-webkit-font-smoothing:antialiased}
main{position:relative;width:820px;padding:32px 26px 36px;isolation:isolate;overflow:hidden;background:#091124}
main.compact{width:980px;padding:26px 24px 30px}
.bg-img{position:absolute;inset:0;z-index:0;background:radial-gradient(ellipse 75% 55% at 15% 10%,rgba(56,189,248,0.28),transparent 60%),radial-gradient(ellipse 65% 50% at 88% 18%,rgba(99,102,241,0.26),transparent 58%),radial-gradient(ellipse 60% 55% at 50% 95%,rgba(14,165,233,0.2),transparent 62%),linear-gradient(165deg,#091124 0%,#0f1c3a 48%,#080f20 100%)}
${extraBgCss}
.bg-scrim{position:absolute;inset:0;z-index:1;background:linear-gradient(180deg,rgba(8,14,26,0.14) 0%,rgba(8,14,26,0.28) 55%,rgba(8,14,26,0.52) 100%)}
main.compact .bg-scrim{background:linear-gradient(180deg,rgba(8,14,26,0.22) 0%,rgba(9,17,36,0.62) 720px,#091124 1400px)}
.page{position:relative;z-index:2}
.head-box{padding:4px 4px 20px}
.head-kicker{display:inline-flex;align-items:center;gap:8px;font:700 11.5px/1.2 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;letter-spacing:0.18em;color:#7dd3fc;margin-bottom:8px;text-shadow:0 1px 6px rgba(0,0,0,0.65)}
.head-title{font-family:Number,"印品南征北战NZBZ体",NZBZ,"汉仪文黑-65W",YS,"PingFang SC","Microsoft YaHei",sans-serif;font-size:34px;font-weight:400;line-height:1.28;color:#ffffff;letter-spacing:0.03em;text-shadow:0 0 1px #000,1px 2px 12px rgba(9,17,36,0.92);overflow-wrap:anywhere}
.head-sub{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin-top:11px;font-size:13px}
.head-chip{display:inline-flex;align-items:center;padding:3px 11px;border-radius:999px;background:rgba(255,255,255,0.16);border:1px solid rgba(255,255,255,0.34);color:#ffffff;font-weight:600;backdrop-filter:blur(8px)}
.cont-box{border-radius:16px;overflow:hidden;background:rgba(255,255,255,0.13);backdrop-filter:blur(16px) saturate(140%);border:1px solid rgba(255,255,255,0.30);box-shadow:0 18px 42px rgba(0,0,0,0.28),inset 0 1px 0 rgba(255,255,255,0.32)}
.box-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px;background:rgba(255,255,255,0.10);border-bottom:1px solid rgba(255,255,255,0.20)}
.box-group{font-size:17px;font-weight:700;color:#ffffff;letter-spacing:0.03em}
.box-count{font:600 13px/1 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;color:#e0f2fe}
.chat-list{padding:22px 24px 18px}
main.compact .chat-list{padding:16px 20px 14px}
.msg-row{display:flex;align-items:flex-start;gap:14px;margin-bottom:20px}
.msg-row:last-child{margin-bottom:2px}
main.compact .msg-row{gap:12px;margin-bottom:14px}
.avatar-col{display:flex;flex-direction:column;align-items:center;gap:5px;flex-shrink:0}
.avatar{width:46px;height:46px;border-radius:50%;overflow:hidden;border:2px solid #38bdf8;background:rgba(15,28,58,0.8);box-shadow:0 2px 10px rgba(0,0,0,0.25)}
main.compact .avatar{width:38px;height:38px}
.avatar-user{border-color:#a5b4fc}
.avatar img{display:block;width:100%;height:100%;object-fit:cover}
.avatar-text{display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:18px;font-weight:700;user-select:none}
.seq{font:600 11.5px/1 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;color:rgba(224,242,254,0.85)}
.msg-main{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start}
.meta{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px}
.author{font-size:15.5px;font-weight:700;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.35);overflow-wrap:anywhere}
.bot-tag{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;background:rgba(56,189,248,0.24);border:1px solid rgba(125,211,252,0.58);color:#e0f2fe;font:700 10.5px/1.3 Number,"Cascadia Code",Consolas,monospace;letter-spacing:0.05em}
time{font:500 12.5px/1.3 Number,"Cascadia Code","JetBrains Mono",Consolas,monospace;color:rgba(241,245,249,0.78)}
.bubble{display:inline-block;max-width:100%;padding:12px 17px;border-radius:4px 14px 14px 14px;background:rgba(10,18,32,0.54);border:1px solid rgba(255,255,255,0.20);box-shadow:0 6px 18px rgba(0,0,0,0.18)}
.bubble-user{background:rgba(20,24,44,0.56);border-color:rgba(255,255,255,0.24)}
main.compact .bubble{padding:10px 14px;font-size:14px;line-height:1.54;font-family:"Cascadia Code","JetBrains Mono",Consolas,"汉仪文黑-65W",YS,"PingFang SC","Microsoft YaHei",monospace}
.line{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;color:#f8fafc}
.line+.line{margin-top:5px}
.mention{display:inline-block;padding:0 7px;margin-right:6px;border-radius:6px;background:rgba(56,189,248,0.24);border:1px solid rgba(125,211,252,0.55);color:#e0f2fe;font-weight:700}
.link{color:#7dd3fc;text-decoration:underline;text-decoration-color:rgba(125,211,252,0.6);text-underline-offset:3px}
.note{display:inline-block;margin:4px 0;padding:4px 10px;border-radius:6px;background:rgba(56,189,248,0.18);border:1px solid rgba(125,211,252,0.42);color:#e0f2fe;font:600 13.5px/1.4 Number,"汉仪文黑-65W",YS,"Microsoft YaHei",monospace}
.msg-img{display:block;max-width:100%;max-height:380px;border-radius:10px;margin:8px 0;border:1px solid rgba(255,255,255,0.28);box-shadow:0 8px 20px rgba(0,0,0,0.32)}
.box-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:11px 20px;background:rgba(255,255,255,0.08);border-top:1px solid rgba(255,255,255,0.18);font-size:12.5px;color:rgba(241,245,249,0.85)}
.box-foot strong{color:#ffffff;font-weight:700}
</style>
<main id="container"${compact ? ' class="compact"' : ''}>
  <div class="bg-img" aria-hidden="true"></div>
  <div class="bg-scrim" aria-hidden="true"></div>
  <div class="page">
    <header class="head-box">
      <div class="head-kicker">✦ LAIN-PLUGIN · CHAT ARCHIVE</div>
      <div class="head-title">${escape(title)}</div>
      <div class="head-sub">${botChip}<span class="head-chip">共 ${nodes.length} 条消息</span></div>
    </header>
    <section class="cont-box">
      <div class="box-head">
        <div class="box-group">合并转发记录</div>
        <div class="box-count">${String(nodes.length).padStart(2, '0')} ITEMS</div>
      </div>
      <div class="chat-list">${rows}</div>
      <footer class="box-foot">
        <span>${footBrand}</span>
        <span>共 ${nodes.length} 条消息</span>
      </footer>
    </section>
  </div>
</main></html>`
  }
}

export async function renderForward (nodes, options = {}) {
  const [defaultAvatar, assets] = await Promise.all([
    resolveAvatarDataUrl(options.defaultAvatar),
    loadForwardAssets()
  ])
  const { html, extras } = forwardPage(nodes, { ...options, defaultAvatar, ...assets })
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
      await page.setViewport({ width: 1040, height: 1200 })
      await page.setContent(html, { timeout, waitUntil: 'load' })
      await page.evaluate(() => document.fonts?.ready).catch(() => {})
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

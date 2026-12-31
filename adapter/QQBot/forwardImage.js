import { Buffer } from 'node:buffer'
import sizeOf from 'image-size'

const maxImages = 16
const maxImageBytes = 4 * 1024 * 1024
const maxText = 5000
const timeout = 12000
let rendering = 0

const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

function imageData (file) {
  if (typeof file === 'string' && file.startsWith('base64://') && file.length <= maxImageBytes * 4 / 3 + 16) {
    file = Buffer.from(file.slice(9), 'base64')
  }
  if (!Buffer.isBuffer(file) || file.length > maxImageBytes) return
  try {
    const { type, width, height } = sizeOf(file)
    const mime = { jpg: 'jpeg', png: 'png', webp: 'webp' }[type]
    if (mime && width && height && width * height <= 6000000) return { src: `data:image/${mime};base64,${file.toString('base64')}`, bytes: file.length }
  } catch {}
}

function authorTime (time) {
  if (time == null || time === '') return ''
  const value = Number(time)
  const date = new Date(Number.isFinite(value) ? (value < 1e12 ? value * 1000 : value) : time)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

export function forwardPage (nodes) {
  if (nodes.length > 32) throw new Error('QQ 合并转发长图节点过多')
  const extras = []
  let images = 0; let bytes = 0; let textLength = 0
  const rows = nodes.map(node => {
    const body = node.message.map(item => {
      const type = item?.type
      if (type === 'reply') return ''
      if (type === 'image') {
        const image = imageData(item.url || item.file)
        if (image && images < maxImages && bytes + image.bytes <= maxImageBytes) {
          images++
          bytes += image.bytes
          return `<img src="${image.src}" alt="图片">`
        }
        extras.push(item)
        return '<div class="note">[图片，见后续消息]</div>'
      }
      const labels = { record: '语音', audio: '语音', video: '视频', file: '文件' }
      if (Object.hasOwn(labels, type)) {
        extras.push(item)
        return `<div class="note">[${labels[type]}，见后续消息]</div>`
      }
      const text = typeof item === 'string'
        ? item
        : type === 'at'
          ? `@${item.name ?? item.qq ?? item.user_id ?? item.id ?? ''}`
          : item.text ?? item.label ?? `[${type}]`
      textLength += String(text).length
      if (textLength > maxText) throw new Error('QQ 合并转发长图正文过长')
      return `<div>${escape(text)}</div>`
    }).join('')
    const author = String(node.nickname || node.user_id || '未知发送者').slice(0, 100)
    return `<article><header>${escape(author)} <time>${authorTime(node.time)}</time></header><section>${body}</section></article>`
  }).join('')
  return {
    extras,
    html: `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}body{margin:0;font:22px sans-serif;color:#202937}main{width:720px;padding:24px;background:#eef2f8}
h1{font-size:26px;margin:0 0 18px}article{margin:0 0 12px;padding:15px 18px;background:#fff;border-radius:12px}
header{font-size:18px;font-weight:bold;color:#435575;overflow-wrap:anywhere}time,.note{color:#62728a;font-size:16px}
section{padding-top:5px;white-space:pre-wrap;overflow-wrap:anywhere}img{display:block;max-width:100%;max-height:380px;margin:6px 0}
</style><main id="container"><h1>聊天记录</h1>${rows}</main></html>`
  }
}

export async function renderForward (nodes) {
  const { html, extras } = forwardPage(nodes)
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
      await page.setContent(html, { timeout, waitUntil: 'load' })
      const element = await page.$('#container')
      const box = await element?.boundingBox()
      if (!box || box.height > 8000) throw new Error('QQ 合并转发长图尺寸超限')
      const file = Buffer.from(await element.screenshot({ type: 'jpeg', quality: 88 }))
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

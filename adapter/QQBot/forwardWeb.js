import { randomBytes } from 'node:crypto'
import { forwardPage } from './forwardImage.js'
import { forwardBaseUrl, forwardTtlHours } from './forwardSettings.js'

const keyPrefix = 'lain:qqbot:forward-web:'
const route = /^\/forward\/([A-Za-z0-9_-]{43})$/
const maxRequestBytes = 8192
const maxPageBytes = 6 * 1024 * 1024
const maxSegments = 1000
const rateWindow = 60 * 1000
const rateLimit = 60

export function forwardRequestId (req) {
  const raw = req.originalUrl || req.url
  if (req.method !== 'GET' || typeof raw !== 'string') return
  // QQ 可能在链接后追加查询参数，路径本身不能解码或规范化。
  const path = raw.split('?', 1)[0]
  const id = route.exec(path)?.[1]
  if (id && path === `/forward/${id}`) return id
}

export function isForwardLogPath (raw) {
  if (typeof raw !== 'string') return false
  const path = raw.split(/[?#]/, 1)[0].replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  return /(?:^|[/\\])forward[/\\]/i.test(path)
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
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  res.end(body)
}

export async function createForwardRecord (nodes, settings, redis) {
  const baseUrl = forwardBaseUrl(settings?.baseUrl)
  if (settings?.enabled !== true || !baseUrl) throw new Error('QQ 转发网页未启用或公网地址无效')
  if (nodes.reduce((count, node) => count + node.message.length, 0) > maxSegments) throw new Error('QQ 转发网页消息段过多')
  const { html, extras } = forwardPage(nodes)
  if (Buffer.byteLength(html) > maxPageBytes) throw new Error('QQ 转发网页体积超限')
  const ttlHours = forwardTtlHours(settings.ttlHours)
  const id = randomBytes(32).toString('base64url')
  await put(redis, keyPrefix + id, html, ttlHours * 3600)
  return { url: `${baseUrl}/forward/${id}`, extras, nodeCount: nodes.length, ttlHours }
}

export function registerForwardRoute (app, getSettings, getRedis) {
  const clients = new Map()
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
        return send(res, 200, html, 'text/html; charset=utf-8')
      }
    } catch {}
    return send(res, 404, 'Not Found')
  })
}

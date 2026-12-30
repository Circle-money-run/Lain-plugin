import { createHash } from 'node:crypto'
import sizeOf from 'image-size'

// Group and guild adapters share the same SDK instance, never another bot's entries.
const stores = new WeakMap()
export const isMedia = file => typeof file === 'string' && file.startsWith('qqbot-media://')

function dimension (...values) {
  for (const value of values) {
    if (!['number', 'string'].includes(typeof value)) continue
    const number = Number(value)
    if (Number.isSafeInteger(number) && number > 0) return number
  }
}

/**
 * ImageBed 等实现可能返回 URL 字符串或不同形状的对象。
 * local 可为对象或返回尺寸的异步函数；只有结果缺有效宽高时才会调用，避免重复读取/下载原图。
 */
export async function normalizeImageHostResult (result, local = {}) {
  const candidates = [result, result?.url, result?.link, result?.data,
    result?.data?.url, result?.data?.link]
  let url
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue
    try {
      const parsed = new URL(candidate.trim())
      if (!['http:', 'https:'].includes(parsed.protocol)) continue
      url = parsed.href
      break
    } catch { /* 尝试下一个候选字段 */ }
  }
  if (!url) throw new Error('图片图床未返回有效的 HTTP/HTTPS URL')
  let width = dimension(result?.width, result?.data?.width)
  let height = dimension(result?.height, result?.data?.height)
  if (!width || !height) {
    const fallback = typeof local === 'function' ? await local() : local
    width ||= dimension(fallback?.width)
    height ||= dimension(fallback?.height)
  }
  if (!width || !height) throw new Error('图片图床返回的尺寸无效，且无法取得本地图片尺寸')
  return { url, width, height }
}

function publicHost (hostname) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase()
  return !!host && !['0.0.0.0', '::', '::1', 'localhost'].includes(host) && !host.startsWith('127.')
}

/** URL 是否是 QQ 能访问的 http(s) 公网地址（排除 0.0.0.0、回环和无效写法）。 */
export function isPublicImageUrl (value) {
  try {
    const url = new URL(String(value))
    return ['http:', 'https:'].includes(url.protocol) && publicHost(url.hostname)
  } catch {
    return false
  }
}

/** baseUrl 或 baseIP 是否提供 QQ 能访问的公网地址。 */
export function hasPublicFileServer (server = {}) {
  const baseUrl = String(server.baseUrl || '').trim()
  const baseIP = String(server.baseIP || '').trim()
  if (!baseUrl && !baseIP) return false
  return isPublicImageUrl(baseUrl || `http://${baseIP}`)
}

export function invalidate (sdk, id) {
  const state = stores.get(sdk)
  if (!state) return
  for (const [key, entry] of state.cache) {
    if (entry.id === id || entry.file === id) state.cache.delete(key)
  }
}

export async function officialImage (bot, buffer, limit = 90) {
  const sdk = bot.sdk
  let state = stores.get(sdk)
  if (!state) {
    state = { cache: new Map(), queue: Promise.resolve() }
    stores.set(sdk, state)
  }
  const key = createHash('sha256').update(buffer).digest('hex')
  // Serialize cache misses so simultaneous uploads cannot exceed the local budget.
  const task = state.queue.then(async () => {
    const now = Date.now()
    for (const [hash, item] of state.cache) if (item.expiry <= now) state.cache.delete(hash)
    if (state.cache.has(key)) return state.cache.get(key)
    const max = Number.isInteger(limit) ? Math.min(100, limit) : 90
    if (state.blockedUntil > now || state.cache.size >= max) throw new Error('素材配额不足')
    const { width, height, type } = sizeOf(buffer)
    const images = await bot.getMediaImages()
    if (!Array.isArray(images) || images.length >= max) throw new Error('素材配额不足')
    let result
    try {
      result = await bot.uploadMediaImage(buffer, `lain-${key.slice(0, 16)}.${type}`)
    } catch (error) {
      if (Number(error.detail?.code ?? error.code) === 40035007) state.blockedUntil = now + 60000
      throw error
    }
    const id = result?.image_id
    if (!id) throw new Error('素材上传未返回 image_id')
    const file = isMedia(result.url) ? result.url : `qqbot-media://${id}`
    const ttl = Number(result.ttl ?? 300)
    const expiry = now + Math.max(0, ttl * 1000 - Math.min(30000, ttl * 100))
    const item = { type: 'image', id, file, width, height, expiry }
    if (expiry > now) state.cache.set(key, item)
    return item
  })
  state.queue = task.catch(() => {})
  return task
}

export async function markdownImage (bot, file, segment, host) {
  if (isMedia(file)) return { file, width: segment.width, height: segment.height }
  const config = bot.config.markdown
  if (config.media === true) {
    try {
      const image = await officialImage(bot, Buffer.from(await Bot.Buffer(file)), config.mediaLimit)
      bot.sdk?.logger?.debug?.(`使用官方素材发送图片：${image.file}`)
      return image
    } catch (error) {
      bot.sdk.logger.warn(`官方素材不可用，改用图床: ${error.detail?.code || error.name}`)
    }
  }
  return host(file)
}

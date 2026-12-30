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

function ipv4Blocked ([a, b, c]) {
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
}

function ipv6Groups (value) {
  let host = value.split('%')[0]
  let tail
  if (host.includes('.')) {
    const cut = host.lastIndexOf(':')
    if (cut < 0) return null
    const parts = host.slice(cut + 1).split('.').map(Number)
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null
    tail = parts
    host = `${host.slice(0, cut + 1)}0:0`
  }
  const halves = host.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  let groups
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length
    if (missing < 1) return null
    groups = [...left, ...Array(missing).fill('0'), ...right]
  } else {
    if (left.length !== 8) return null
    groups = left
  }
  const nums = groups.map(group => /^[0-9a-f]{1,4}$/i.test(group) ? parseInt(group, 16) : NaN)
  if (nums.some(n => Number.isNaN(n))) return null
  return { nums, tail }
}

function publicIPv6 (host) {
  const parsed = ipv6Groups(host)
  if (!parsed) return false
  const { nums, tail } = parsed
  if (!tail && nums.every(n => n === 0)) return false
  if (!tail && nums.slice(0, 7).every(n => n === 0) && nums[7] === 1) return false
  const first = nums[0]
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 ||
    (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00) return false
  if (first === 0x2001 && nums[1] === 0x0db8) return false
  const v4 = tail || [nums[6] >> 8, nums[6] & 0xff, nums[7] >> 8, nums[7] & 0xff]
  if (nums.slice(0, 5).every(n => n === 0) && nums[5] === 0xffff && ipv4Blocked(v4)) return false
  if (!tail && nums.slice(0, 6).every(n => n === 0) && ipv4Blocked(v4)) return false
  return true
}

function publicHost (hostname) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) return false
  const name = host.replace(/\.$/, '')
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return false
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const parts = v4.slice(1).map(Number)
    return parts.every(n => n <= 255) && !ipv4Blocked(parts)
  }
  return host.includes(':') ? publicIPv6(host) : true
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

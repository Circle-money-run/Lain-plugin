import { createHash } from 'node:crypto'
import sizeOf from 'image-size'

// Group and guild adapters share the same SDK instance, never another bot's entries.
const stores = new WeakMap()
export const isMedia = file => typeof file === 'string' && file.startsWith('qqbot-media://')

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
      return await officialImage(bot, Buffer.from(await Bot.Buffer(file)), config.mediaLimit)
    } catch (error) {
      bot.sdk.logger.warn(`官方素材不可用，改用图床: ${error.detail?.code || error.name}`)
    }
  }
  return host(file)
}

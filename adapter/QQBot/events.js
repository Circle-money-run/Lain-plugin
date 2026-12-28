export function listen (sdk, name, handler) {
  sdk.on(name, async data => {
    try {
      await handler(data)
    } catch (error) {
      sdk.logger.error(`${name} 处理失败`, error.message)
    }
  })
}

export function sdkApi (sdk) {
  return new Proxy(sdk, {
    get (target, key) {
      const value = target[key]
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

export function makeEvent (data, id) {
  const { bot, ...event } = data
  event.self_id = id
  event.uin = id
  event.adapter = Bot[id].adapter
  Object.defineProperty(event, 'bot', { value: Bot[id], configurable: true })
  if (typeof data.reply === 'function' && data.sub_type === 'action') event.replyAction = data.reply.bind(data)
  return event
}

export function cacheContact (id, type, key, info) {
  const contact = { ...info, uin: id }
  Bot[id][type].set(key, contact)
  Bot[type]?.set(key, contact)
}

export function noticeTime (data) {
  const value = data.timestamp || data.time || data.raw?.d?.timestamp
  const seconds = Number(value) || Date.parse(value) / 1000
  return Math.floor((seconds > 1e12 ? seconds / 1000 : seconds) || Date.now() / 1000)
}

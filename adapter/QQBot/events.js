import { withQQButtons } from './buttons.js'

export function listen (sdk, name, handler) {
  async function run (data) {
    try {
      await withQQButtons(handler, data)
      return true
    } catch (error) {
      sdk.logger.error(`${name} 处理失败`, error?.message || '未知错误')
      return false
    }
  }
  sdk.on(name, data => {
    const task = run(data)
    sdk.dispatchTasks?.push(task)
    return task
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
  if (typeof data.reply === 'function' && data.sub_type === 'action') {
    event.replyAction = guardReply(data, event.bot.config.markdown?.ackTimeout)
  }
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

export function guardReply (data, timeout) {
  let pending, timer
  const reply = (...args) => {
    clearTimeout(timer)
    pending ??= Promise.resolve().then(() => data.reply(...args))
    return pending
  }
  if ([11, 12].includes(data.type) && Number.isFinite(timeout) && timeout > 0) {
    timer = setTimeout(() => reply(0).catch(error => data.bot.logger.warn(error.message)), Math.min(timeout, 2500))
    timer.unref()
  }
  return reply
}

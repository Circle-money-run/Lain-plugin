import { Bot as QQBot } from '@windtrace/qq-group-bot'
import { setTimeout as wait } from 'node:timers/promises'
import Cfg from '../../../../lib/config/config.js'
import { listenWebhook } from './webhook.js'

class LainQQBot extends QQBot {
  seen = new Map()

  async sendPrivateStreamMessage (userId, text, source = {}, options = {}) {
    source = { ...(source || {}), ...(options || {}) }
    if (typeof text !== 'string' || !text.length) throw new Error('流式回复需要非空文本')
    const characters = Array.from(text)
    const chunkSize = source.chunkSize ?? Math.ceil(characters.length / 2)
    const delay = source.delay ?? 100
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new Error('分片大小无效')
    if (!Number.isFinite(delay) || delay < 0) throw new Error('分片间隔无效')
    const context = source.id ? { msg_id: source.id } : { event_id: source.event_id }
    let result
    for (let offset = 0; offset < characters.length; offset += chunkSize) {
      if (offset && delay) await wait(delay)
      const { data } = await this.request.post(`/v2/users/${userId}/stream_messages`, {
        ...context,
        input_mode: 'append',
        input_state: offset + chunkSize < characters.length ? 1 : 10,
        content_type: 'markdown',
        content_raw: characters.slice(offset, offset + chunkSize).join(''),
        index: offset / chunkSize,
        stream_msg_id: result?.id
      })
      if (!data?.id) throw new Error('流式消息未返回 ID')
      result = data
    }
    return { ...result, content: text }
  }

  async getGroupRequestList (groupId) {
    const requests = []
    const seen = new Set()
    let cursor
    do {
      seen.add(cursor)
      const { data } = await this.request.get(`/v2/groups/${groupId}/join_request_list`, {
        params: { cursor, limit: 50 }
      }).catch(() => ({ data: { list: [], next_cursor: undefined } }))
      requests.push(...(data.list || []))
      cursor = data.next_cursor
    } while (cursor && !seen.has(cursor))
    return requests
  }

  dispatchEvent (type, packet) {
    if (!packet || typeof packet !== 'object') return
    const data = packet.d
    if (!data || typeof data !== 'object') return
    const eventId = (type === 'INTERACTION_CREATE' && data.id) || packet.id || data.join_request_id
    const now = Date.now()
    if (eventId) {
      for (const [key, expiry] of this.seen) {
        if (expiry <= now) this.seen.delete(key)
      }
      if (this.seen.has(eventId)) return
      if (this.seen.size >= 4096) this.seen.delete(this.seen.keys().next().value)
    }

    if (type === 'MESSAGE_REACTION_ADD' || type === 'MESSAGE_REACTION_REMOVE') {
      this.em('notice.guild.reaction', {
        ...data, raw: packet, event_id: packet.id,
        sub_type: type === 'MESSAGE_REACTION_ADD' ? 'reaction.add' : 'reaction.remove'
      })
    } else if (type === 'GUILD_MEMBER_UPDATE') {
      this.em('notice.guild.member.update', {
        ...data, raw: packet, event_id: packet.id, user_id: data.user?.id, operator_id: data.op_user_id
      })
    } else {
      super.dispatchEvent(type, packet)
    }
    if (eventId) this.seen.set(eventId, now + 300000)
  }

  processPayload (eventId, event, payload) {
    if (event === 'message.group' || event === 'message.private.friend') {
      const author = payload.author || {}
      if (event === 'message.group') payload.group_id = payload.group_openid || payload.group_id
      payload.author = { ...author, id: author.member_openid || author.user_openid || author.id }
    }
    if (event === 'notice' && payload.scene === 'guild') {
      const resolved = payload.data?.resolved || payload.data?.resoloved || {}
      payload.data = { ...payload.data, resoloved: { ...resolved, user_id: resolved.user_id || payload.user_id } }
    }
    return super.processPayload(eventId, event, payload)
  }
}

export default class QQSDK {
  constructor (config) {
    const model = Number(config.model ?? 0)
    const intents = new Set()
    if (model !== 1) {
      intents.add('C2C_MESSAGE_CREATE').add('GROUP_AT_MESSAGE_CREATE').add('GROUP_MESSAGE_CREATE').add('GROUP_MEMBER')
    }
    if (model !== 2) {
      intents.add('GUILDS').add('GUILD_MEMBERS').add('DIRECT_MESSAGE').add('GUILD_MESSAGE_REACTIONS')
      intents.add(config.allMsg ? 'GUILD_MESSAGES' : 'PUBLIC_GUILD_MESSAGES')
    }
    if (Array.isArray(config.intents)) {
      for (const intent of config.intents) intents.add(intent)
    }
    this.id = String(config.appid)
    this.config = {
      ...config,
      appid: this.id,
      model,
      mode: config.mode || 'websocket',
      newapi: config.newapi ?? true,
      other: { Prefix: true, ...config.other },
      button: { priority: 'custom', ...config.button },
      markdown: { type: 0, ...config.markdown },
      removeAt: true,
      maxRetry: config.maxRetry ?? 10,
      logLevel: Cfg.bot.log_level,
      intents: [...intents]
    }
  }

  async start (server) {
    const { mode, secret } = this.config
    if (typeof secret !== 'string' || !secret.trim()) throw new Error('请配置 AppSecret')
    if (!['websocket', 'webhook'].includes(mode)) throw new Error('连接模式应为 websocket 或 webhook')
    const listeners = new Set(process.rawListeners('uncaughtException'))
    this.sdk = new LainQQBot(this.config)
    this.sdkListeners = process.rawListeners('uncaughtException').filter(handler => !listeners.has(handler))
    const log = (level, ...items) => lain[level](this.id, ...items.map(item => item instanceof Error ? item.message : item))
    this.sdk.logger = {
      info: (...items) => log('info', ...items),
      trace: (...items) => log('trace', ...items),
      debug: message => {
        if (typeof message === 'string' && !message.startsWith('[CLIENT] 收到消息:')) log('debug', message)
      },
      mark: (...items) => log('mark', ...items),
      warn: (...items) => log('warn', ...items),
      error: (...items) => log('error', ...items),
      fatal: (...items) => log('fatal', ...items)
    }

    await this.sdk.sessionManager.getAccessToken()
    if (!this.sdk.sessionManager.access_token) throw new Error('获取访问凭证失败')
    const info = await this.sdk.getSelfInfo()
    this.sdk.self_id = info.id
    if (mode === 'webhook') {
      this.closeWebhook = await listenWebhook(this.sdk, server)
    } else {
      await this.sdk.start()
    }
    return info
  }

  async stop () {
    this.closeWebhook?.()
    if (!this.sdk || this.stopped) return
    this.stopped = true
    const sdk = this.sdk
    const manager = sdk.sessionManager
    clearTimeout(manager.reconnectTimer)
    clearTimeout(manager.heartbeatTimer)
    clearInterval(manager.heartbeatWatchdog)
    await sdk.stop()
    sdk.removeAllListeners()
    for (const handler of this.sdkListeners || []) process.off('uncaughtException', handler)
    for (const id of [this.id, `qg_${this.id}`]) {
      if (Bot[id]?.sdk !== sdk) continue
      for (const type of ['gl', 'fl']) {
        for (const key of Bot[id][type]?.keys() || []) {
          if (Bot[type]?.get(key)?.uin === id) Bot[type].delete(key)
        }
      }
      delete Bot[id]
      const index = Bot.adapter?.indexOf(id) ?? -1
      if (index !== -1) Bot.adapter.splice(index, 1)
    }
    this.sdk = null
  }
}

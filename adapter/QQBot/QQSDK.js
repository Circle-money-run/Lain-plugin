import { Bot as QQBot } from '@windtrace/qq-group-bot'
import { randomInt } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import Cfg from '../../../../lib/config/config.js'
import { listenWebhook } from './webhook.js'

class LainQQBot extends QQBot {
  seen = new Map()
  inFlight = new Map()

  async sendFriendInputNotify (userId, inputType = 1, inputSecond = 30, msgId) {
    const type = Number.isInteger(Number(inputType)) ? Number(inputType) : 1
    const rawSecond = Number(inputSecond)
    const second = Number.isFinite(rawSecond) && rawSecond > 0
      ? Math.min(60, Math.max(1, Math.round(rawSecond)))
      : 30
    const payload = {
      msg_type: 6,
      msg_seq: randomInt(1, 1000000),
      input_notify: { input_type: type, input_second: second }
    }
    if (msgId) payload.msg_id = msgId
    const result = await this.request.post(`/v2/users/${userId}/messages`, payload)
    return result.data?.ext_info || { ref_idx: '' }
  }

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

  async changeAutoApprove (strategyId, isEnable, expireAt, groupAction, remark) {
    if (!strategyId) throw new Error('缺少自动审批策略 ID')
    const body = {}
    if (isEnable != null) {
      if (!['on', 'off'].includes(isEnable)) throw new Error('is_enable 必须为 on 或 off')
      body.is_enable = isEnable
    }
    if (expireAt != null) body.expire_at = expireAt
    if (remark != null) body.remark = remark
    if (groupAction != null) {
      const { op, group_openids, group_ids } = groupAction
      if (!['add', 'del'].includes(op)) throw new Error('group_action.op 必须为 add 或 del')
      const openIds = Array.isArray(group_openids) && group_openids.length > 0
      const groupIds = Array.isArray(group_ids) && group_ids.length > 0
      if (openIds === groupIds) throw new Error('group_openids 与 group_ids 二选一必填')
      body.group_action = openIds ? { op, group_openids } : { op, group_ids }
    }
    if (!Object.keys(body).length) throw new Error('未提供自动审批策略修改项')
    const { data } = await this.request.patch(`/v2/groups/join_approval_strategy/${encodeURIComponent(strategyId)}`, body)
    return data
  }

  async changeWhitelistOfAutoApprove (strategyId, op, users) {
    if (!strategyId) throw new Error('缺少自动审批策略 ID')
    if (!['add', 'del'].includes(op)) throw new Error('op 必须为 add 或 del')
    if (!Array.isArray(users) || !users.length || users.length > 10000) throw new Error('白名单单次操作 1 至 10000 个号码')
    const whitelist_users = users.map(user => {
      if (!(typeof user === 'string' || Number.isSafeInteger(user)) || !/^\d+$/.test(user)) throw new Error('无效的白名单号码')
      return String(user)
    })
    const { data } = await this.request.post(`/v2/groups/join_approval_strategy/${encodeURIComponent(strategyId)}/whitelist_users`, {
      op, whitelist_users
    })
    return data
  }

  async setGroupMemberMute (groupId, users, seconds) {
    if (users.length > 20) throw new Error('禁言接口最多一次可操作20个')
    if (seconds > 30 * 86400) throw new Error('禁言时长不能超过30天')
    const state = await this.getGroupmuteState(groupId)
    const active = state?.members ?? []
    if (!state || typeof state !== 'object' || (!('members' in state) && !state.global_rule) || !Array.isArray(active)) {
      throw new Error('QQ群禁言状态响应无效')
    }
    const muted = new Set(active.map(member => member.member_openid))
    const mute_expire_at = new Date(Date.now() + seconds * 1000).toISOString()
    const members = users.map(member_openid => ({
      member_openid, mute_expire_at, op: muted.has(member_openid) ? 'update' : 'add'
    }))
    const result = await this.request.post(`/v2/groups/${groupId}/restrict_chat_setting`, { members })
    return result.status === 200
  }

  getGroupRequestList (groupId) {
    return this.groupPages(`/v2/groups/${groupId}/join_request_list`, 'list')
  }

  getGroupAnnounces (groupId) {
    return this.groupPages(`/v2/groups/${groupId}/announces`, 'announces')
  }

  async groupPages (url, field) {
    const items = []
    const seen = new Set()
    let cursor
    do {
      if (seen.has(cursor)) throw new Error('QQ群列表分页游标重复')
      seen.add(cursor)
      const { data } = await this.request.get(url, { params: { cursor, limit: 50 } })
      const page = data?.[field] ?? []
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(page)) {
        throw new Error(`QQ群列表响应无效：${field}`)
      }
      items.push(...page)
      cursor = data.next_cursor
    } while (cursor)
    return items
  }

  dispatchEvent (type, packet) {
    if (!packet || typeof packet !== 'object') return
    const data = packet.d
    if (!data || typeof data !== 'object') return
    const eventId = (type === 'INTERACTION_CREATE' && data.id) || packet.id || data.join_request_id
    const now = Date.now()
    if (this.seen.get(eventId) > now) return true
    if (this.inFlight.has(eventId)) return this.inFlight.get(eventId)

    const task = Promise.resolve().then(async () => {
      // SDK 同步 emit，不等待监听器返回的 Promise。只收集本次分发注册的适配器任务。
      const tasks = []
      let parsed = true
      this.dispatchTasks = tasks
      try {
        this.dispatchPacket(type, packet)
      } catch (error) {
        parsed = false
        this.logger.error('事件解析失败', error?.message || '未知错误')
      } finally {
        delete this.dispatchTasks
      }
      const results = await Promise.allSettled(tasks)
      if (!parsed || results.some(result => result.status !== 'fulfilled' || !result.value)) return false
      if (eventId && tasks.length) {
        const done = Date.now()
        for (const [key, expiry] of this.seen) {
          if (expiry > done && this.seen.size < 4096) break
          this.seen.delete(key)
        }
        this.seen.set(eventId, done + 300000)
      }
      return true
    }).catch(error => {
      this.logger.error('事件分发失败', error?.message || '未知错误')
      return false
    }).finally(() => {
      if (eventId) this.inFlight.delete(eventId)
    })
    if (eventId) this.inFlight.set(eventId, task)
    return task
  }

  dispatchPacket (type, packet) {
    const data = packet.d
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
      other: { Prefix: true, inputNotify: true, ...config.other },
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

export { LainQQBot }

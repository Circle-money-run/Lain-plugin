import { Bot as QQBot } from '@windtrace/qq-group-bot'
import { randomBytes, randomInt } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import Cfg from '../../../../lib/config/config.js'
import { listenWebhook } from './webhook.js'
import { qqOtherSettings, redactForwardLinks } from './forwardSettings.js'

const QUOTE_KEY = 'ref_msg_idx'

/** 取出 message_scene.ext 里的引用索引 ref_msg_idx 并从 ext 移除。REFIDX_/TMP_ 不是可回传的 message_id。 */
export function takeQuoteRef (payload) {
  const scene = payload?.message_scene
  if (!Array.isArray(scene?.ext)) return ''
  let ref = ''
  const ext = []
  for (const entry of scene.ext) {
    if (typeof entry === 'string') {
      const eq = entry.indexOf('=')
      if (eq !== -1 && entry.slice(0, eq).trim() === QUOTE_KEY) {
        ref = entry.slice(eq + 1).trim()
        continue
      }
    }
    ext.push(entry)
  }
  if (!ref) return ''
  if (ext.length) payload.message_scene = { ...scene, ext }
  else {
    const { ext: _ext, ...rest } = scene
    payload.message_scene = rest
  }
  return ref
}

/** 保留入站引用标记但去掉假 id；被引用正文放 quote 元数据，不并入用户输入。 */
export function attachQuote (result, refIdx, elements = []) {
  if (!refIdx) return result
  const message = Array.isArray(result.message) ? result.message : []
  if (!message.some(item => item?.type === 'reply' && (item.id || item.event_id))) {
    result.message = [{ type: 'reply', ref_idx: refIdx }, ...message]
  }
  result.quote = { ref_idx: refIdx, elements: Array.isArray(elements) ? elements : [] }
  return result
}

function detectImageMeta (buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: 'png', mime: 'image/png' }
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' }
  }
  if (buf.length >= 4 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { ext: 'gif', mime: 'image/gif' }
  }
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' }
  }
  return { ext: 'png', mime: 'image/png' }
}

async function buildMultipartForm (data, url = '') {
  const boundary = `----LainFormBoundary${randomBytes(12).toString('hex')}`
  const isGuildV1 = /^\/(?:dms|channels)\//.test(String(url))
  const chunks = []

  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue
    if (key === 'message_reference') continue
    if (isGuildV1 && (key === 'msg_seq' || key === 'msg_type')) continue
    if (isGuildV1 && key === 'content' && value === '' && data.file_image !== undefined) continue

    const isBinary = Buffer.isBuffer(value) || value instanceof Uint8Array || typeof value?.arrayBuffer === 'function'
    if (isBinary) {
      const buf = Buffer.isBuffer(value)
        ? value
        : value instanceof Uint8Array
          ? Buffer.from(value)
          : Buffer.from(await value.arrayBuffer())
      const { ext, mime } = detectImageMeta(buf)
      chunks.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"; filename="image.${ext}"\r\nContent-Type: ${mime}\r\n\r\n`, 'utf8'),
        buf,
        Buffer.from('\r\n', 'utf8')
      )
    } else {
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
      chunks.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${text}\r\n`, 'utf8')
      )
    }
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  return { body: Buffer.concat(chunks), boundary }
}

class LainQQBot extends QQBot {
  seen = new Map()
  inFlight = new Map()

  constructor (config) {
    super(config)
    // 频道/私信 multipart/form-data 请求先于 SDK 拦截器序列化为带 boundary 与正确图片元数据的原始 Buffer，
    // 规避新版 axios 与 formdata-node 兼容差异及 v1 表单不接受 msg_type/msg_seq 的 40034045 错误。
    this.request.interceptors.request.use(async reqConfig => {
      const target = reqConfig.method === 'post' && /^\/v2\/(groups|users)\/[^/]+\/(messages|stream_messages)$/.exec(reqConfig.url)
      // 输入状态共用消息端点；流式消息只有最后一次提交代表一条完整消息。
      if (target && (target[2] === 'messages' ? reqConfig.data?.msg_type !== 6 : reqConfig.data?.input_state === 10)) {
        reqConfig.dauScene = target[1] === 'groups' ? 'group' : 'private'
      }
      const headers = reqConfig.headers || {}
      const ct = String(headers.get?.('Content-Type') ?? headers['Content-Type'] ?? headers['content-type'] ?? '').trim().toLowerCase()
      if (ct === 'multipart/form-data' && reqConfig.data && typeof reqConfig.data === 'object' && !Buffer.isBuffer(reqConfig.data) && !(reqConfig.data instanceof Uint8Array)) {
        const { body, boundary } = await buildMultipartForm(reqConfig.data, reqConfig.url)
        reqConfig.data = body
        const fullType = `multipart/form-data; boundary=${boundary}`
        if (typeof headers.set === 'function') {
          headers.set('Content-Type', fullType)
          headers.set('Content-Length', String(body.length))
        } else {
          headers['Content-Type'] = fullType
          headers['Content-Length'] = body.length
        }
      }
      return reqConfig
    })
    this.request.interceptors.response.use(response => {
      const scene = response.config.dauScene
      if (scene && response.data?.id) this.onMessageSent?.(scene)
      return response
    })
  }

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
    let quoteRef = ''
    if (event === 'message.group' || event === 'message.private.friend') {
      const author = payload.author || {}
      if (event === 'message.group') payload.group_id = payload.group_openid || payload.group_id
      payload.author = { ...author, id: author.member_openid || author.user_openid || author.id }
      quoteRef = takeQuoteRef(payload)
    } else if (event === 'notice.group.poke' || event === 'notice.friend.poke') {
      const author = payload.author || {}
      if (event === 'notice.group.poke') payload.group_id = payload.group_openid || payload.group_id
      payload.author = { ...author, id: author.member_openid || author.user_openid || author.id }
    }
    if (event === 'notice' && payload.scene === 'guild') {
      const resolved = payload.data?.resolved || payload.data?.resoloved || {}
      payload.data = { ...payload.data, resoloved: { ...resolved, user_id: resolved.user_id || payload.user_id } }
    }
    const result = super.processPayload(eventId, event, payload)
    return quoteRef ? attachQuote(result, quoteRef, payload.msg_elements) : result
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
      other: qqOtherSettings(config.other),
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
    const log = (level, ...items) => lain[level](this.id, ...items.map(item => redactForwardLinks(item instanceof Error ? item.message : item)))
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

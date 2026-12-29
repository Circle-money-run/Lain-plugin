import { invalidate, isMedia, markdownImage } from './media.js'
import { isButton, menuRows, sceneButtons, selectMenu } from './buttons.js'
import { buildMarkdown, deliver, explicitMarkdown, modeFor } from './markdown.js'
import { exec } from 'child_process'
import fs from 'fs'
import lodash from 'lodash'
import path from 'path'
import moment from 'moment'
import { encode as encodeSilk } from 'silk-wasm'
import Yaml from 'yaml'
import MiaoCfg from '../../../../lib/config/config.js'
import sizeOf from 'image-size'
import { cacheContact, listen, makeEvent, noticeTime, sdkApi } from './events.js'
import common from '../../lib/common/common.js'
import Cfg from '../../lib/config/config.js'
import Button from './plugins.js'

lain.DAU = {}

// 在异步转换前取走本次覆盖值；同次回复的分片和模板回退共用它。
function replyOptions(event, source = {}) {
  const { smallbtn } = event
  if (typeof smallbtn === 'boolean') delete event.smallbtn
  return { ...source, smallbtn }
}

// SDK Sender 只在聚合 button 行时读取 source.smallbtn，手工 keyboard 不参与。
function buttonSource(source, config) {
  const smallbtn = [source.smallbtn, config.smallbtn, Cfg.getConfig('token').smallbtn]
    .find(value => typeof value === 'boolean') ?? false
  return { ...source, smallbtn }
}

const mediaTypes = new Set(['image', 'audio', 'video', 'file'])
const textTypes = new Set(['text', 'at', 'face', 'link'])
const richTypes = new Set(['markdown', 'ark', 'card'])
const ordinaryTypes = new Set([...mediaTypes, ...textTypes, ...richTypes, 'button', 'keyboard', 'record', 'forward', 'qqbot-cmd', 'buble', 'action_button'])

function checkedPlan(plan) {
  if (!plan.Pieces.length) throw new Error('QQBot 消息为空或没有支持的消息段')
  return plan
}

// Sender 的 media 和 msg_type 是单值；不能让后一段覆盖前面的媒体。
function nativePieces(items, plan, scene) {
  const pieces = []
  let piece = [], kind
  const flush = () => {
    if (kind) pieces.push(piece)
    piece = []
    kind = undefined
  }
  for (let item of items) {
    if (typeof item === 'string') item = { type: 'text', text: item }
    const type = item?.type
    if (type === 'reply') {
      if (item.id || item.event_id) plan.reply = item
      continue
    }
    if (mediaTypes.has(type)) {
      const file = item.file || item.url
      if (!(typeof file === 'string' || Buffer.isBuffer(file)) || !file.length) continue
      if (kind && kind !== 'text') flush()
      kind = 'media'
      piece.push({ ...item, file })
    } else if (textTypes.has(type)) {
      if (type === 'text' && (typeof item.text !== 'string' || !item.text)) continue
      if (kind && kind !== 'text') flush()
      kind = 'text'
      piece.push(item)
    } else if (richTypes.has(type)) {
      if (kind) flush()
      kind = type
      piece.push(item)
    } else if (type === 'keyboard' || type === 'button') {
      if (type === 'keyboard') {
        if (kind && kind !== 'markdown') flush()
        kind = 'keyboard'
      }
      piece.push(sceneButtons(item, scene))
    } else if (type === 'action_button' || type === 'buble') {
      piece.push(item)
    }
  }
  flush()
  return pieces
}

export default class adapterQQBot {
  /** 传入基本配置 */
  constructor(sdk) {
    this.id = String(sdk.config.appid)
    this.sdk = sdk
    this.config = sdk.config
    this.groupRoles = new Map()
  }

  async StartBot({ id, avatar, username }) {
    listen(this.sdk, 'message.group', async data => Bot.emit('message', await this.message(data, true)))
    listen(this.sdk, 'message.private.friend', async data => Bot.emit('message', await this.message(data)))
    listen(this.sdk, 'notice.group', data => this.emitNotice(data, 'group'))
    listen(this.sdk, 'notice.friend', data => this.emitNotice(data, 'friend'))
    listen(this.sdk, 'notice.audit', data => {
      if (['friend', 'group'].includes(data.notice_type)) return this.emitNotice(data, data.notice_type)
    })

    Bot[this.id] = {
      sdk: this.sdk,
      config: this.config,
      bkn: 0,
      avatar,
      adapter: 'QQBot',
      uin: this.id,
      api: sdkApi(this.sdk),
      tiny_id: id,
      fl: new Map(),
      gl: new Map(),
      tl: new Map(),
      gml: new Map(),
      guilds: new Map(),
      nickname: username,
      stat: { start_time: Date.now() / 1000, recv_msg_cnt: 0 },
      apk: Bot.lain.adapter.QQBot.apk,
      version: Bot.lain.adapter.QQBot.version,
      getFriendMap: () => Bot[this.id].fl,
      getFriendList: async () => [...Bot[this.id].fl.keys()],
      getFriendArray: async () => [...Bot[this.id].fl.values()],
      getGroupList: () => Bot[this.id].gl,
      getGroupArray: () => [...Bot[this.id].gl.values()],
      getFriendInfo: (userId) => this.sdk.getFriendInfo(this.openId(userId)),
      getGuildList: () => Bot[this.id].tl,
      readMsg: async () => common.recvMsg(this.id, 'QQBot', true),
      MsgTotal: async (type) => common.MsgTotal(this.id, 'QQBot', type, true),
      pickGroup: (groupID) => this.pickGroup(groupID),
      pickUser: (userId) => this.pickFriend(userId),
      pickFriend: (userId) => this.pickFriend(userId),
      pickMember: (groupId, userId) => this.pickMember(groupId, userId),
      makeForwardMsg: async (data) => await common.makeForwardMsg(data),
      getGroupMemberInfo: (group_id, user_id) => this.getGroupMemberInfo(group_id, user_id),
      getGroupMemberList: (group_id) => this.getGroupMemberList(group_id),
      getGroupInfo: (group_id) => this.getGroupInfo(group_id),
      getBotInfo: (group_id) => this.getGroupBotInfo(group_id),
      getGroupMemberBlackList: (group_id) => this.sdk.getGroupMemberBlackList(this.openId(group_id)),
      getGroupMuteState: (groupId) => this.sdk.getGroupmuteState(this.openId(groupId)),
      getGroupRequestList: (groupId) => this.sdk.getGroupRequestList(this.openId(groupId)),
      getGroupAnnounces: (groupId) => this.sdk.getGroupAnnounces(this.openId(groupId)),
      approvalGroupRequest: (group_id, user_id, op, request_id, reason, blacklist) => this.sdk.approvalGroupRequest(
        this.openId(group_id),
        this.openId(user_id),
        op,
        request_id,
        reason,
        blacklist
      ),
      sendPrivateMsg: (user_id, msg) => this.sendFriendMsg(user_id, msg),
      sendGroupMsg: (group_id, msg) => this.sendGroupMsg(group_id, msg),
      getGenerateUrl: (callbackData) => this.sdk.getGenerateUrl(callbackData),
      sendInputNotify: (userId, seconds = 30, msgId) => this.sdk.sendFriendInputNotify(this.openId(userId), 1, seconds, msgId),
      uploadMediaImage: (file, name) => this.sdk.uploadMediaImage(file, name),
      getMediaImages: (cursor) => this.sdk.getMediaImages(cursor),
      deleteMediaImage: async imageId => {
        const deleted = await this.sdk.deleteMediaImage(imageId)
        if (deleted) invalidate(this.sdk, imageId)
        return deleted
      }
    }
    await Promise.all([this.gmlList('gl'), this.gmlList('fl')])
    /** 保存id到adapter */
    if (!Bot.adapter.includes(String(this.id))) Bot.adapter.push(String(this.id))
    /** 初始化dau统计 */
    if (Cfg.Other.QQBotdau) lain.DAU[this.id] = await this.getDAU()
    /** 重启 */
    await common.init('Lain:restart:QQBot')
    lain.info(this.id, `QQBot：[${username}(${this.id})] 已启动`)
  }

  /** 加载缓存中的群、好友列表 */
  async gmlList(type = 'gl') {
    try {
      const List = await redis.keys(`lain:${type}:${this.id}:*`)
      await Promise.all(List.map(async i => {
        const value = await redis.get(i)
        if (!value) return
        const info = JSON.parse(value)
        const key = (type === 'gl' ? info.group_id : info.user_id) || i.split(':').pop()
        cacheContact(this.id, type, key, info)
      }))
    } catch { }
  }

  /** 群对象 */
  pickGroup(groupID) {
    const rawGroupId = this.openId(groupID)
    const roles = this.groupRoles
    return {
      group_id: this.localId(groupID),
      getInfo: () => this.getGroupInfo(groupID),
      getBotInfo: () => this.getGroupBotInfo(groupID),
      getAnnouncements: () => this.sdk.getGroupAnnounces(rawGroupId),
      getRequestList: () => this.sdk.getGroupRequestList(rawGroupId),
      getMuteState: () => this.sdk.getGroupmuteState(rawGroupId),
      getMemberBlackList: () => this.sdk.getGroupMemberBlackList(rawGroupId),
      changeMemberBlackList: (op, users) => this.sdk.changeGroupMemberBlackList(rawGroupId, op, this.memberIds(users)),
      get is_admin() { return ['admin', 'owner'].includes(roles.get(rawGroupId)?.role) },
      get is_owner() { return roles.get(rawGroupId)?.role === 'owner' },
      recallMsg: async (msg_id) => await this.recallGroupMsg(rawGroupId, msg_id),
      sendMsg: async (msg) => await this.sendGroupMsg(groupID, msg),
      makeForwardMsg: async (data) => await common.makeForwardMsg(data),
      getChatHistory: async () => [],
      pickMember: (userID) => this.pickMember(groupID, userID),
      /** 戳一戳 */
      pokeMember: async () => Promise.reject(new Error('QQBot 官方 API 暂不支持群戳一戳')),
      /** 禁言 */
      muteMember: (users, time = 120) => this.muteGroupMember(groupID, users, time),
      unmuteMember: (users) => this.unmuteGroupMember(groupID, users),
      /** 全体禁言 */
      muteAll: async (type) => Promise.reject(new Error('QQBot未支持')),
      getMemberMap: async () => {
        const list = await this.getGroupMemberList(rawGroupId)
        const map = new Map()
        for (const item of list || []) {
          if (item.error && item.err_message) throw new Error(item.err_message)
          const id = item.member_openid || item.openid || item.user_id
          if (id) {
            const userId = this.localId(id)
            map.set(userId, { ...item, user_id: userId, group_id: this.localId(groupID), nickname: item.nickname || item.username })
          }
        }
        Bot[this.id].gml.set(this.localId(groupID), map)
        return map
      },
      /** 退群 */
      quit: async () => Promise.reject(new Error('QQBot 官方 API 暂不支持主动退群')),
      /** 设置管理 */
      setAdmin: async () => Promise.reject(new Error('QQBot 官方 API 暂不支持群管理员设置')),
      /** 踢 */
      kickMember: async (qq, rejectAddRequest = false) => this.kickGroupMember(rawGroupId, qq, rejectAddRequest),
      /** 头衔 **/
      setTitle: async (qq, title, duration) => Promise.reject(new Error('QQBot未支持')),
      /** 修改群名片 **/
      setCard: async (qq, card) => Promise.reject(new Error('QQBot未支持'))
    }
  }

  /** 好友对象 */
  pickFriend(userId) {
    const openId = this.openId(userId)
    return {
      user_id: this.localId(userId),
      getInfo: () => this.sdk.getFriendInfo(openId),
      sendMsg: (msg) => this.sendFriendMsg(userId, msg),
      recallMsg: (messageId) => this.recallPrivateMsg(userId, messageId),
      sendInputNotify: (seconds = 30, msgId) => this.sdk.sendFriendInputNotify(openId, 1, seconds, msgId),
      makeForwardMsg: (data) => common.makeForwardMsg(data),
      getChatHistory: async () => [],
      getAvatarUrl: (size = 0) => this.getAvatarUrl(size, userId)
    }
  }

  pickMember(groupID, userID) {
    const member = this.member(groupID, userID)
    return { ...member, member }
  }

  member(groupId, userId, sender) {
    const group = this.localId(groupId)
    const user = this.localId(userId)
    const info = {
      ...Bot[this.id].gml.get(group)?.get(user),
      ...sender,
      group_id: group,
      user_id: user
    }
    return {
      info,
      _info: info,
      group_id: group,
      user_id: user,
      nickname: info.nickname,
      card: info.card,
      is_admin: ['owner', 'admin'].includes(info.role || info.member_role),
      is_owner: (info.role || info.member_role) === 'owner',
      getAvatarUrl: (size = 0) => this.getAvatarUrl(size, userId),
      getInfo: () => this.getGroupMemberInfo(groupId, userId),
      kick: (blacklist = false) => this.kickGroupMember(groupId, userId, blacklist),
      mute: (time = 120) => this.muteGroupMember(groupId, userId, time),
      unmute: () => this.unmuteGroupMember(groupId, userId)
    }
  }

  getAvatarUrl(size = 0, id) {
    return Number(id) ? `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${id}` : `https://q.qlogo.cn/qqapp/${this.id}/${this.openId(id)}/${size}`
  }

  openId(id) {
    const value = String(id ?? '')
    return value.startsWith(`${this.id}-`) ? value.slice(this.id.length + 1) : value
  }

  localId(id) {
    return `${this.id}-${this.openId(id)}`
  }

  memberIds(users) {
    const ids = [users].flat().map(user => this.openId(user))
    if (!ids.length || ids.some(id => !id)) throw new Error('缺少群成员 ID')
    return ids
  }

  async getGroupInfo(groupId) {
    return this.sdk.getGroupInfo(this.openId(groupId))
  }

  async getGroupBotInfo(groupId) {
    const rawGroupId = this.openId(groupId)
    let state = this.groupRoles.get(rawGroupId)
    if (!state) this.groupRoles.set(rawGroupId, state = {})
    if (!state.pending) {
      state.pending = this.sdk.getGroupBotInfo(rawGroupId).then(info => {
        if (this.groupRoles.get(rawGroupId) === state) {
          state.role = info.member_role
          state.refreshAfter = Date.now() + 300000
        }
        return info
      }).finally(() => { delete state.pending })
    }
    return state.pending
  }

  async ensureGroupRole(groupId) {
    const rawGroupId = this.openId(groupId)
    if (this.groupRoles.get(rawGroupId)?.refreshAfter > Date.now()) return
    const pending = this.getGroupBotInfo(rawGroupId)
    const state = this.groupRoles.get(rawGroupId)
    try {
      await pending
    } catch {
      if (this.groupRoles.get(rawGroupId) === state) {
        state.role = undefined
        state.refreshAfter = Date.now() + 30000
      }
    }
  }

  updateGroupRole(groupId, data) {
    if (!['owner', 'admin', 'member'].includes(data.member_role)) return
    const rawGroupId = this.openId(groupId)
    if (this.groupRoles.get(rawGroupId)?.eventTime > data.timestamp) return
    this.groupRoles.set(rawGroupId, {
      role: data.member_role, eventTime: data.timestamp, refreshAfter: Date.now() + 300000
    })
  }

  async getGroupMemberList(groupId) {
    return this.sdk.getGroupMemberList(this.openId(groupId))
  }

  async getGroupMemberInfo(groupId, userId) {
    return this.sdk.getGroupMemberInfo(this.openId(groupId), this.openId(userId))
  }

  async kickGroupMember(groupId, userId, blacklist = false) {
    return this.sdk.kickGroupMembers(this.openId(groupId), this.memberIds(userId), blacklist)
  }

  async muteGroupMember(groupId, userId, seconds = 120) {
    const duration = Number(seconds)
    if (!Number.isFinite(duration) || duration < 0) throw new Error('禁言时长无效')
    if (!duration) return this.unmuteGroupMember(groupId, userId)
    return this.sdk.setGroupMemberMute(this.openId(groupId), this.memberIds(userId), duration)
  }

  async unmuteGroupMember(groupId, userId) {
    return this.sdk.muteGroupMember(this.openId(groupId), 'del', this.memberIds(userId))
  }

  async recallGroupMsg(groupId, messageId) {
    return this.sdk.recallGroupMessage(await this.resolveId(groupId, null, 'group'), messageId)
  }

  async recallPrivateMsg(user_id, message_id) {
    return await this.sdk.recallPrivateMessage(this.openId(user_id), message_id)
  }

  /** 转换格式给云崽处理 */
  async message(data, isGroup) {
    const e = makeEvent(data, this.id)
    e.data = data
    e.tiny_id = data.self_id || e.bot.tiny_id
    e.time = noticeTime(data)
    e.message_id = data.message_id || data.id
    e.raw_message = String(data.raw_message || '').trim()
    e.user_id = this.localId(data.user_id)
    if (isGroup) e.group_id = this.localId(data.group_id)
    e.author = { ...data.author, id: e.user_id }
    e.sender = { ...data.sender, user_id: e.user_id }
    e.sender.card ||= e.sender.user_openid
    e.sender.nickname ||= e.sender.user_name || e.user_id
    e.message = data.message.map(segment => {
      if (segment.type !== 'at') return { ...segment }
      const target = segment.user_id || segment.qq
      const qq = segment.is_you ? this.id : target === 'all' ? 'all' : this.localId(target)
      return { ...segment, qq, id: qq }
    })
    if (e.bot.config.other?.Prefix) {
      const firstText = e.message.find(segment => segment.type === 'text')
      if (firstText) firstText.text = this.hasAlias(firstText.text, e)
    }
    e.reply = (msg, quote) => this.sendReplyMsg(e, msg, quote)
    e.sendMsg = e.reply
    e.toString = () => e.raw_message
    e.getAvatarUrl = (size = 0) => this.getAvatarUrl(size, data.user_id)

    if (isGroup) {
      e.group_name = e.group_id
      e.group = this.pickGroup(e.group_id)
      e.member = this.member(e.group_id, e.user_id, e.sender)
      e.recall = () => e.group.recallMsg(e.message_id)
      await Promise.all([this.cacheContact('gl', e.group_id), this.ensureGroupRole(e.group_id)])
      if (Bot.lain.cfg?.QQBotTips) await this.QQBotTips(data, e.group_id)
    } else {
      e.friend = this.pickFriend(e.user_id)
      e.recall = () => e.friend.recallMsg(e.message_id)
      e.sendInputNotify = (seconds = 30) => e.friend.sendInputNotify(seconds, e.message_id)
      e.replyStream = (text, options) => this.replyStream(e, text, options)
      const notifySetting = e.bot.config.other?.inputNotify
      if (notifySetting !== false && notifySetting !== 0 && e.message_id) {
        const seconds = typeof notifySetting === 'number' && Number.isFinite(notifySetting) && notifySetting > 0
          ? notifySetting
          : 30
        e.sendInputNotify(seconds).catch(err => {
          lain.debug(this.id, `单聊输入状态发送失败：${err?.message || err}`)
        })
      }
    }
    await this.cacheContact('fl', e.user_id)
    common.recvMsg(e.self_id, e.adapter).catch(() => lain.warn(this.id, '消息统计写入失败'))
    lain.info(this.id, `<${isGroup ? `群:${e.group_id}` : '好友'}><用户:${e.user_id}> -> ${this.messageLog(e.message)}`)
    this.msg_count(data)
    return e
  }

  async cacheContact(type, id) {
    const contacts = Bot[this.id][type]
    if (contacts.has(id)) return
    const info = { uin: this.id, [type === 'gl' ? 'group_id' : 'user_id']: id }
    cacheContact(this.id, type, id, info)
    try {
      await redis.set(`lain:${type}:${this.id}:${id}`, JSON.stringify(info))
    } catch {
      lain.warn(this.id, '联系人缓存写入失败')
    }
  }

  async replyStream(event, text, { chunkSize, delay } = {}) {
    const result = await this.sdk.sendPrivateStreamMessage(this.openId(event.user_id), text, {
      id: event.message_id, chunkSize, delay
    })
    this.send_count()
    return this.returnResult(result)
  }

  /** 前缀处理 */
  hasAlias(text, e, hasAlias = true) {
    text = text.trim()
    if (Bot[this.id].config.other.Prefix && text.startsWith('/')) {
      return text.replace(/^\s*\/\s*/, "#")
    }
    /** 兼容前缀 */
    let groupCfg = MiaoCfg.getGroup(e.group_id)
    let alias = groupCfg.botAlias
    if (!Array.isArray(alias)) {
      alias = [alias]
    }
    for (let name of alias) {
      if (text.startsWith(name)) {
        /** 先去掉前缀 再 / => # */
        text = lodash.trimStart(text, name)
        if (Bot[this.id].config.other.Prefix) text = text.replace(/^\s*\/\s*/, "#")
        if (hasAlias) return name + text
        return text
      }
    }
    return text
  }

  /** 日志 */
  messageLog(message) {
    const logMessage = []
    message.forEach(i => {
      switch (i.type) {
        case 'image':
          logMessage.push(`<图片:${i.url}>`)
          break
        case 'face':
          logMessage.push(`<face:${i.id}>`)
          break
        case 'text':
          logMessage.push(i.text)
          break
        default:
          logMessage.push(JSON.stringify(i))
      }
    })
    return logMessage.join('')
  }

  /** 小兔崽子 */
  async QQBotTips(data, groupId) {
    /** 首次进群后，推送防司马崽声明~ */
    if (!await redis.get(`lain:QQBot:tips:${groupId}`)) {
      const msg = []
      const name = `「${Bot[this.id].nickname}」`
      msg.push('温馨提示：')
      msg.push(`感谢使用${name}，本Bot完全开源免费~\n`)
      msg.push('请各位尊重Yunzai本体及其插件开发者们的努力~')
      msg.push('如果本Bot是付费入群,请立刻退款举报！！！\n')
      msg.push('来自：Lain-plugin防倒卖崽提示，本提示仅在首次入群后触发~')
      if (Bot.lain.cfg.QQBotGroupId) msg.push(`\n如有疑问，请添加${name}官方群: ${Bot.lain.cfg.QQBotGroupId}~`)
      await this.sdk.sendGroupMessage(data.group_id, msg.join('\n'), { id: data.message_id })
      redis.set(`lain:QQBot:tips:${groupId}`, JSON.stringify({ group_id: groupId }))
    }
  }

  /** 把 SDK 通知事件转换成 Yunzai 可消费的 notice 事件。 */
  async emitNotice(data, scene) {
    const event = makeEvent(data, this.id)
    const request = scene === 'group' && (data.sub_type === 'request' || Boolean(data.join_request_id))
    event.post_type = request ? 'request' : 'notice'
    event.notice_type = scene
    event.time = noticeTime(data)
    const userId = data.user_id || data.member_openid || data.group_member_openid || data.user_openid || data.operator_id
    if (userId) event.user_id = this.localId(userId)
    if (data.operator_id) event.operator_id = this.localId(data.operator_id)
    const passive = data.sub_type === 'action' || (scene === 'group' ? data.sub_type === 'add' : data.sub_type === 'increase')
    const source = passive && data.event_id ? { event_id: data.event_id } : {}
    if (scene === 'group') {
      const groupId = data.group_id || data.group_openid
      if (!groupId) return
      event.group_id = this.localId(groupId)
      if (data.sub_type === 'role_change') this.updateGroupRole(groupId, data)
      else if (data.sub_type === 'del') this.groupRoles.delete(this.openId(groupId))
      else if (request || data.sub_type === 'add') await this.ensureGroupRole(groupId)
      event.group = this.pickGroup(event.group_id)
      if (event.user_id) event.member = this.member(event.group_id, event.user_id, { nickname: data.user_name })
      if (request) {
        event.request_type = 'group'
        event.sub_type = 'add'
        event.flag = data.join_request_id
        event.comment = data.verify_info
        event.approve = (approve = true, reason = '', blacklist = false) => event.bot.approvalGroupRequest(
          event.group_id, event.user_id, approve ? 'approve' : 'decline', event.flag, reason, blacklist
        )
      }
      event.reply = msg => this.sendGroupMsg(event.group_id, msg, replyOptions(event, source))
    } else if (event.user_id) {
      event.friend = this.pickFriend(event.user_id)
      event.reply = msg => this.sendFriendMsg(event.user_id, msg, replyOptions(event, source))
    }
    if (!request) Bot.emit(`notice.${scene}`, event)
    Bot.emit(event.post_type, event)
    const type = scene === 'group' ? 'gl' : 'fl'
    const id = scene === 'group' ? event.group_id : event.user_id
    if (id && !request) {
      if (data.sub_type === (scene === 'group' ? 'add' : 'increase')) await this.cacheContact(type, id)
      if (data.sub_type === (scene === 'group' ? 'del' : 'decrease')) {
        event.bot[type].delete(id)
        if (Bot[type]?.get(id)?.uin === this.id) Bot[type].delete(id)
        if (type === 'gl') event.bot.gml.delete(id)
        await redis.del(`lain:${type}:${this.id}:${id}`)
      }
    }
  }

  /** ffmpeg转码 转为pcm */
  async runFfmpeg(input, output) {
    let cm
    let ret = await new Promise((resolve, reject) => exec('ffmpeg -version', { windowsHide: true }, (error, stdout, stderr) => resolve({ error, stdout, stderr })))
    return new Promise((resolve, reject) => {
      if (ret.stdout) {
        cm = 'ffmpeg'
      } else {
        const cfg = Yaml.parse(fs.readFileSync('./config/config/bot.yaml', 'utf8'))
        cm = cfg.ffmpeg_path ? `"${cfg.ffmpeg_path}"` : null
      }

      if (!cm) {
        throw new Error('未检测到 ffmpeg ，无法进行转码，请正确配置环境变量或手动前往 bot.yaml 进行配置')
      }

      exec(`${cm} -i "${input}" -f s16le -ar 48000 -ac 1 "${output}"`, async (error, stdout, stderr) => {
        if (error) {
          common.error('Lain-plugin', `执行错误: ${error}`)
          reject(error)
          return
        }
        resolve()
      }
      )
    })
  }

  /** raw 是 SDK 段，不是 Markdown 模式。普通段按连续区间沿用原编排。 */
  async getQQBot(data, e) {
    const selected = modeFor(e.bot.config.markdown || {}, data, e)
    const priority = e.bot.config.button?.priority
    const scene = e.group_id ? 'group' : 'private'
    let pending
    const rules = () => (pending ??= this.button(e))
    const items = common.array(data).filter(item => ordinaryTypes.has(item?.type) || ['reply', 'raw'].includes(item?.type))
    if (!items.some(item => item.type === 'raw')) {
      return checkedPlan(await this.planOrdinary(items, e, selected, rules))
    }
    const plan = { Pieces: [], fallbacks: [], templates: [], invalidations: [] }
    let ordinary = []
    const flush = async () => {
      if (!ordinary.length) return
      const part = await this.planOrdinary(ordinary, e, selected, rules)
      ordinary = []
      if (part.invalidate) plan.invalidate = part.invalidate
      for (const [index, piece] of part.Pieces.entries()) {
        const offset = plan.Pieces.push(piece) - 1
        for (const key of ['fallbacks', 'templates', 'invalidations']) {
          if (part[key]?.[index]) plan[key][offset] = part[key][index]
        }
      }
    }
    for (let n = 0; n < items.length; n++) {
      const item = items[n]
      if (item?.type === 'reply') { plan.reply = item; continue }
      if (item?.type !== 'raw') {
        ordinary.push(item)
        continue
      }
      const native = [item.data].flat()
      while (['button', 'keyboard'].includes(items[n + 1]?.type)) native.push(items[++n])
      // 原始媒体不触发自动菜单；只有显式键盘参与优先级选择。
      const payload = []
      for (let j = 0; j < native.length; j++) {
        const part = native[j]
        if (!isButton(part)) {
          payload.push(part)
          continue
        }
        const group = [part]
        if (part.type === 'button') {
          while (native[j + 1]?.type === 'button') group.push(native[++j])
        }
        payload.push(...await selectMenu(priority, group, rules, scene))
      }
      const pieces = nativePieces(payload, plan, scene)
      if (!pieces.length) continue
      await flush()
      plan.Pieces.push(...pieces)
    }
    await flush()
    return checkedPlan(plan)
  }

  async planOrdinary(data, e, selected, rules) {
    const priority = e.bot.config.button?.priority
    const scene = e.group_id ? 'group' : 'private'
    const config = e.bot.config.markdown || {}
    if (data.some(i => i.type === 'image' && isMedia(i.url || i.file))) {
      if (selected === 'legacy') throw new Error('qqbot-media:// 需要 Markdown 模式')
      selected ??= 'raw'
    }
    if (!selected && data.some(i => i.type === 'qqbot-cmd')) selected = 'raw'
    if (selected && selected !== 'legacy') {
      if (data.some(i => i.type === 'text')) common.MsgTotal(this.id, 'QQBot').catch(() => {})
      if (data.some(i => i.type === 'image')) common.MsgTotal(this.id, 'QQBot', 'image').catch(() => {})
      return buildMarkdown(data, {
        config, mode: selected, scene, priority, rules,
        hook: Bot.QQBotMarkdown && ((content, scene) => Bot.QQBotMarkdown(e, content, scene)),
        resolve: id => this.resolveId(id, e, 'user'), format: Bot.FormatFile,
        image: (file, item) => markdownImage(e.bot, file, item, file => this.getImage(file, e)),
        invalidate: url => invalidate(this.sdk, url),
        other: async i => {
          if (i.type === 'record') return this.getAudio(i.file)
          if (['file', 'audio', 'video'].includes(i.type)) return { ...i, file: await Bot.FormatFile(i.url || i.file) }
          return i
        }
      })
    }
    let reply
    const native = []
    const text = []
    const image = []
    const message = []
    const Pieces = []
    let normalMsg = []
    const content = []
    const addText = (str) => {
      text.push(str)
      content.push(str)
    }
    const mode = selected === 'legacy' ? 0 : Number(config.type) || 0
    const useLinkButtons = [1, 4].includes(mode) && !['off', 'customOnly'].includes(priority) && !data.some(i => i.type === 'keyboard')
    const links = []
    const addImage = async (file) => {
      if (!mode) {
        image.push({ type: 'image', file: await Bot.FormatFile(file) })
        return
      }
      const obj = await this.getImage(file, e)
      image.push(obj)
      content.push(`![Lain-plugin #${obj.width}px #${obj.height}px](${obj.file.replace(/_/g, '%5F')})`)
    }

    for (const item of data) {
      const i = { ...item }
      switch (i.type) {
        case 'qqbot-cmd':
        case 'text':
        case 'forward': {
          const value = String(i.text ?? i.label ?? '').replaceAll('@everyone', 'everyone').trim()
          if (!value) break
          if (useLinkButtons) {
            for (const part of this.HandleURL(value)) {
              part.type === 'button' ? links.push(part) : addText(part.text || '')
            }
          } else {
            for (const part of await Bot.HandleURL(value)) {
              if (part.type === 'image') await addImage(part.file)
              else addText(part.text || '')
            }
          }
          break
        }
        case 'at': {
          const target = i.qq || i.id || i.user_id
          if (!target) break
          const userId = target === 'all' ? 'all' : await this.resolveId(target, e, 'user')
          if (mode) {
            addText(userId === 'all' ? '@everyone' : `<@${userId}>`)
          } else {
            message.push({ type: 'at', user_id: userId })
          }
          break
        }
        case 'image':
          await addImage(i.url || i.file)
          break
        case 'file':
        case 'audio':
          message.push({ ...i, file: await Bot.FormatFile(i.url || i.file) })
          break
        case 'video':
          message.push(await this.getVideo(i?.url || i.file))
          break
        case 'record':
          message.push(await this.getAudio(i.file))
          break
        case 'reply':
          reply = i
          break
        case 'keyboard':
        case 'button':
          native.push(i)
          break
        case 'markdown':
          message.push(explicitMarkdown(i))
          break
        default:
          message.push(i)
          break
      }
    }

    /** 消息次数 */
    if (text.length) common.MsgTotal(this.id, 'QQBot').catch(() => {})
    if (image.length) common.MsgTotal(this.id, 'QQBot', 'image').catch(() => {})

    /** 浅拷贝一次消息为普通消息，用于模板发送失败重发 */
    if (mode) {
      const fallback = []
      if (text.length) fallback.push({ type: 'text', text: text.join('') })
      if (image.length) fallback.push(image[0])
      if (fallback.length) normalMsg = [fallback, ...image.slice(1)]
    }

    let matched = false
    const button = await selectMenu(priority, native, async () => {
      if (!native.length && !message.some(i => i.type === 'markdown') && !(mode && normalMsg.length)) return []
      const rows = await rules()
      matched = !!rows?.length
      return rows
    }, scene)
    // URL 占位符必须有对应链接；模板键盘不能追加行时恢复链接文字。
    if (links.length && button[0]?.type === 'keyboard') {
      for (const list of [text, content]) {
        const urls = links.flatMap(row => row.buttons.map(b => b.action.data))
        for (const [index, value] of list.entries()) list[index] = value.replaceAll('[链接(请点击按钮查看)]', match => urls.shift() ?? match)
      }
      normalMsg[0][0].text = text.join('')
    } else if (links.length) {
      const rows = await selectMenu('merge', [...button, ...links], () => [], scene)
      button.splice(0, button.length, ...rows)
    }
    const plain = () => {
      if (text.length) message.push({ type: 'text', text: text.join('') })
      if (image.length) message.push(image.shift())
      if (image.length) Pieces.push(...image)
    }
    switch (mode) {
      case 0:
      default:
        plain()
        break
      case 1:
      case 2:
        if (mode === 2 && !matched) {
          plain()
          break
        }
        for (const [index, part] of normalMsg.entries()) {
          const body = [part].flat().map(i => i.type === 'text' ? { ...i, text: text.join('\n') } : i)
          Pieces.push([...await this.markdown(e, body), ...(index === normalMsg.length - 1 ? button : [])])
        }
        if (normalMsg.length) button.length = 0
        break
      case 3:
        plain()
        if (matched && button.length && normalMsg.length) {
          Pieces.push([...await this.markdown(e, [{ type: 'text', text: '\u200B' }]), ...button])
          button.length = 0
        }
        break
      case 4:
        try {
          if (Bot.ContentToMarkdown && content.length) {
            Pieces.push(...await Bot.ContentToMarkdown(e, content, [...button]))
          } else if (Bot.Markdown && normalMsg.length) {
            const body = text.length ? [{ type: 'text', text: text.join('\n') }, ...image] : image
            Pieces.push(...await Bot.Markdown(e, body, [...button]))
          }
        } catch {
          lain.warn(this.id, '自定义 Markdown 转换失败，改用普通消息')
        }
        if (!Pieces.length) plain()
        else {
          // 转换器可能忽略按钮或在每一片上重复附加。
          const bodies = Pieces.map(p => [p].flat().filter(i => !isButton(i))).filter(p => p.length)
          Pieces.length = 0
          Pieces.push(...bodies)
          if (Pieces.length) Pieces.at(-1).push(...button.splice(0))
          else plain()
        }
        break
    }

    // 手工 keyboard 会在 SDK 内切换 msg_type，不能覆盖普通媒体。
    if (button[0]?.type === 'keyboard' && message.length && !message.some(i => i.type === 'markdown')) Pieces.push(button)
    else message.push(...button)
    const parts = []
    let part = []
    let hasMedia = false
    for (const segment of message) {
      const media = ['image', 'file', 'video', 'audio'].includes(segment.type)
      if (media && hasMedia) {
        parts.push(part)
        part = []
      }
      if (media) hasMedia = true
      part.push(segment)
    }
    if (part.length) parts.push(part)

    /** 合并为一个数组 */
    const fallbacks = []
    if ([1, 2, 4].includes(mode) && Pieces.length && Pieces.every(p => [p].flat().some(i => i.type === 'markdown'))) {
      if (Pieces.length === 1) fallbacks[parts.length] = normalMsg
      else if (mode !== 4 && Pieces.length === normalMsg.length) {
        normalMsg.forEach((item, index) => { fallbacks[parts.length + index] = [[item].flat()] })
      }
    }
    const output = [...parts, ...Pieces].map(piece => [piece].flat().map(i => {
      if (i.type === 'markdown' && config.force_verify_image_resource === true) return { force_verify_image_resource: true, ...i }
      return sceneButtons(i, e.group_id ? 'group' : 'private')
    }))
    return { Pieces: output, reply, fallbacks }
  }

  /** 处理图片 */
  async getImage(file, e) {
    file = await Bot.FormatFile(file)
    const type = 'image'
    try {
      /** 自定义图床 */
      if (Bot?.imageToUrl) {
        const { width, height, url } = await Bot.imageToUrl(file)
        common.mark('Lain-plugin', `使用自定义图床发送图片：${url}`)
        return { type, file: url, width, height }
      } else if (Bot?.uploadFile) {
        /** 老接口，后续废除 */
        const url = await Bot.uploadFile(file)
        common.mark('Lain-plugin', `使用自定义图床发送图片：${url}`)
        const { width, height } = sizeOf(await Bot.Buffer(file))
        console.warn('[Bot.uploadFile]接口即将废除，请查看文档更换新接口！')
        return { type, file: url, width, height }
      }
    } catch (error) {
      logger.error('[调用错误][自定义图床] 将继续公网发送图片')
      logger.error(error)
    }

    try {
      /** QQ图床 预留 */
      const QQ = Bot[this.id].config.other.QQ
      if (QQ) {
        const { width, height, url } = await Bot.uploadQQ(file, QQ)
        common.mark('Lain-plugin', `QQ图床上传成功：${url}`)
        return { type, file: url, width, height }
      }
    } catch (error) {
      logger.error('[调用错误][QQ图床] 将继续公网发送图片')
      logger.error(error)
    }

    /** 公网 */
    const { width, height, url } = await Bot.FileToUrl(file)
    common.mark('Lain-plugin', `使用公网临时服务器：${url}`)
    return { type, file: url, width, height }
  }

  /** 处理视频 */
  async getVideo(file) {
    return { type: 'video', file: await Bot.FormatFile(file) }
  }

  /** 处理语音 */
  async getAudio(file) {
    try {
      /** 自定义语音接口 */
      if (Bot?.silkToUrl) {
        const url = await Bot.silkToUrl(file)
        if (url) {
          common.mark('Lain-plugin', `<云转码:${url}>`)
          return { type: 'audio', file: url }
        }
      }
    } catch (error) {
      logger.error('云转码失败')
      logger.error(error)
    }

    const type = 'audio'
    const _path = process.cwd() + '/resources/temp'
    try { await fs.promises.mkdir(_path) } catch (error) { }  // 尝试创建文件夹
    const mp3 = path.join(_path, `${Date.now()}.mp3`)
    const pcm = path.join(_path, `${Date.now()}.pcm`)
    const silk = path.join(_path, `${Date.now()}.silk`)

    /** 保存为MP3文件 */
    fs.writeFileSync(mp3, await Bot.Buffer(file))
    /** mp3 转 pcm */
    await this.runFfmpeg(mp3, pcm)
    common.mark('Lain-plugin', 'mp3 => pcm 完成!')
    common.mark('Lain-plugin', 'pcm => silk 进行中!')

    /** pcm 转 silk */
    await encodeSilk(fs.readFileSync(pcm), 48000)
      .then((silkData) => {
        /** 转silk完成，保存 */
        fs.writeFileSync(silk, silkData?.data || silkData)
        /** 删除初始mp3文件 */
        fs.promises.unlink(mp3, () => { })
        /** 删除pcm文件 */
        fs.promises.unlink(pcm, () => { })
        common.mark('Lain-plugin', 'pcm => silk 完成!')
      })
      .catch((err) => {
        /** 删除初始mp3文件 */
        fs.promises.unlink(mp3, () => { })
        /** 删除pcm文件 */
        fs.promises.unlink(pcm, () => { })
        common.error('Lain-plugin', `转码失败${err}`)
        return { type: 'text', text: `转码失败${err}` }
      })

    const url = `file://${silk}`
    return { type, file: url }
  }

  /** 转换为全局md */
  async markdown(e, data) {
    const markdown = {
      type: 'markdown',
      custom_template_id: e.bot.config.markdown.id,
      params: []
    }

    for (let i of data) {
      switch (i.type) {
        case 'text':
          markdown.params.push({ key: e.bot.config.markdown.text || 'text_start', values: [i.text.replace(/\n/g, '\r')] })
          break
        case 'image':
          markdown.params.push({ key: e.bot.config.markdown.img_url || 'img_url', values: [i.file] })
          markdown.params.push({ key: e.bot.config.markdown.img_dec || 'img_dec', values: [`text #${i.width}px #${i.height}px`] })
          break
        default:
          break
      }
    }
    return [markdown]
  }

  async button(e) {
    for (const p of [...Button]) {
      if (!Array.isArray(p?.plugin?.rule)) continue
      for (const v of p.plugin.rule) {
        try {
          if (v?.permission === 'master' && !e.isMaster) continue
          if (!v?.reg || typeof p[v.fnc] !== 'function' || !new RegExp(v.reg).test(e.msg)) continue
          p.e = e
          const rows = menuRows(await p[v.fnc](e))
          if (rows.length) return rows
        } catch (error) {
          globalThis.logger?.error?.('[Lain-plugin] 按钮规则执行失败', error)
        }
      }
    }
    return false
  }

  async resolveId(id, event, type) {
    if (Bot.QQToOpenid) {
      try {
        const resolved = await Bot.QQToOpenid(id, event, type)
        if (resolved) return this.openId(resolved)
      } catch {}
    }
    return this.openId(id)
  }

  sendFriendMsg(userId, data, source) {
    return this.sendActive('user', userId, data, source)
  }

  sendGroupMsg(groupId, data, source) {
    return this.sendActive('group', groupId, data, source)
  }

  async sendActive(type, id, data, source) {
    const group = type === 'group'
    const message = common.array(data).filter(Boolean)
    const event = {
      bot: Bot[this.id],
      group_id: group ? this.localId(id) : undefined,
      user_id: group ? 'QQBot' : this.localId(id),
      message,
      msg: message.filter(item => item.type === 'text').map(item => item.text).join('').trim()
    }
    const plan = await this.getQQBot(data, event)
    const { reply } = plan
    const target = await this.resolveId(id, event, type)
    const context = buttonSource(source || (reply?.event_id ? { event_id: reply.event_id } : { id: reply?.id }), event.bot.config)
    const result = await deliver(plan, async piece => {
      const payload = reply ? [reply, ...[piece].flat()] : piece
      const sent = group
        ? await this.sdk.sendGroupMessage(target, payload, context)
        : await this.sdk.sendPrivateMessage(target, payload, context)
      this.send_count()
      return sent
    })
    return this.returnResult(result)
  }

  async sendReplyMsg(e, msg, quote = false) {
    if (typeof msg === 'string' && msg.includes('歌曲分享失败：')) return false
    const options = buttonSource(replyOptions(e), e.bot.config)
    const plan = await this.getQQBot(msg, e)
    const reference = plan.reply || (quote && { type: 'reply', id: e.message_id })
    const result = await deliver(plan, piece => this.sendMsg(e, piece, reference, options))
    return this.returnResult(result)
  }

  async sendMsg(e, msg, reference, options) {
    const message = reference ? [reference, ...[msg].flat()] : msg
    const source = reference?.event_id ? { ...options, event_id: reference.event_id } : { ...options, id: e.message_id }
    const result = e.message_type === 'group'
      ? await this.sdk.sendGroupMessage(this.openId(e.group_id), message, source)
      : await this.sdk.sendPrivateMessage(this.openId(e.user_id), message, source)
    this.send_count()
    return result
  }

  returnResult(res) {
    if (!res) return res
    const time = res.timestamp ? new Date(res.timestamp).getTime() : Date.now()
    return { ...res, rand: 1, time, message_id: res.id || res.message_id }
  }

  /** 转换文本中的URL为图片 */
  HandleURL(msg) {
    const message = []
    if (msg?.text) msg = msg.text
    /** 需要处理的url */
    let urls = Bot.getUrls(msg, Cfg.WhiteLink)

    urls.forEach(link => {
      message.push(...Bot.Button([{ link }]))
      msg = msg.replace(link, '[链接(请点击按钮查看)]')
      msg = msg.replace(link.replace(/^http:\/\//g, ''), '[链接(请点击按钮查看)]')
      msg = msg.replace(link.replace(/^https:\/\//g, ''), '[链接(请点击按钮查看)]')
    })
    message.unshift({ type: 'text', text: msg })
    return message
  }

  /** 获取日期 */
  getNowDate() {
    const date = new Date()
    const dtf = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    const [{ value: month }, , { value: day }, , { value: year }] = dtf.formatToParts(date)
    return `${year}-${month}-${day}`
  }

  /** 初始化 */
  async getDAU() {
    const time = this.getNowDate()
    const msg_count = (await redis.get(`QQBotDAU:msg_count:${this.id}`)) || 0
    const send_count = (await redis.get(`QQBotDAU:send_count:${this.id}`)) || 0
    let data = await redis.get(`QQBotDAU:${this.id}`)
    if (data) {
      data = JSON.parse(data)
      data.msg_count = Number(msg_count)
      data.send_count = Number(send_count)
      data.time = time
      return data
    } else {
      return {
        user_count: 0, // 上行消息人数
        group_count: 0, // 上行消息群数
        msg_count, // 上行消息量
        send_count, // 下行消息量
        user_cache: {},
        group_cache: {},
        time
      }
    }
  }

  /** dau统计 */
  async dau() {
    try {
      if (!Cfg.Other.QQBotdau) return
      if (!lain.DAU[this.id]) lain.DAU[this.id] = await this.getDAU()
      lain.DAU[this.id].send_count++
      const time = moment(Date.now()).add(1, 'days').format('YYYY-MM-DD 00:00:00')
      const EX = Math.round((new Date(time).getTime() - new Date().getTime()) / 1000)
      redis.set(`QQBotDAU:send_count:${this.id}`, lain.DAU[this.id].send_count * 1, { EX })
    } catch (error) {
      logger.error(error)
    }
  }

  /** 下行消息量 */
  async send_count() {
    try {
      if (!Cfg.Other.QQBotdau) return
      if (!lain.DAU[this.id]) lain.DAU[this.id] = await this.getDAU()
      lain.DAU[this.id].send_count++
      const time = moment(Date.now()).add(1, 'days').format('YYYY-MM-DD 00:00:00')
      const EX = Math.round((new Date(time).getTime() - new Date().getTime()) / 1000)
      redis.set(`QQBotDAU:send_count:${this.id}`, lain.DAU[this.id].send_count * 1, { EX })
    } catch (error) {
      logger.error(error)
    }
  }

  /** 上行消息量 */
  async msg_count(data) {
    try {
      if (!Cfg.Other.QQBotdau) return
      let needSetRedis = false
      if (!lain.DAU[this.id]) lain.DAU[this.id] = await this.getDAU()
      lain.DAU[this.id].msg_count++
      if (data.group_id && !lain.DAU[this.id].group_cache[data.group_id]) {
        lain.DAU[this.id].group_cache[data.group_id] = 1
        lain.DAU[this.id].group_count++
        needSetRedis = true
      }
      if (data.user_id && !lain.DAU[this.id].user_cache[data.user_id]) {
        lain.DAU[this.id].user_cache[data.user_id] = 1
        lain.DAU[this.id].user_count++
        needSetRedis = true
      }
      const time = moment(Date.now()).add(1, 'days').format('YYYY-MM-DD 00:00:00')
      const EX = Math.round((new Date(time).getTime() - new Date().getTime()) / 1000)
      if (needSetRedis) redis.set(`QQBotDAU:${this.id}`, JSON.stringify(lain.DAU[this.id]), { EX })
      redis.set(`QQBotDAU:msg_count:${this.id}`, lain.DAU[this.id].msg_count * 1, { EX })
    } catch (error) {
      logger.error(error)
    }
  }
}

common.info('Lain-plugin', 'QQ群Bot适配器加载完成')

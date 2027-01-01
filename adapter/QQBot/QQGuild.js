import { invalidate, isMedia, markdownImage } from './media.js'
import { sceneButtons } from './buttons.js'
import { makeQQForward, planQQForward } from './forward.js'
import { renderForward } from './forwardImage.js'
import { getForwardSettings, redactForwardLinks } from './forwardSettings.js'
import { createForwardRecord } from './forwardWeb.js'
import Cfg from '../../lib/config/config.js'
import { buildMarkdown, deliver, explicitMarkdown, modeFor } from './markdown.js'
import lodash from 'lodash'
import MiaoCfg from '../../../../lib/config/config.js'
import { cacheContact, listen, makeEvent, noticeTime, sdkApi } from './events.js'
import common from '../../lib/common/common.js'
import { faceMap } from '../../model/face.js'

export default class adapterQQGuild {
  /** 传入基本配置 */
  constructor(sdk) {
    /** sdk */
    this.sdk = sdk
    /** 基本配置 */
    this.config = sdk.config
    /** 开发者id */
    this.id = `qg_${this.config.appid}`
  }

  async StartBot({ id, avatar, username }) {
    listen(this.sdk, 'message.guild', async data => Bot.emit('message', await this.GroupMessage(data)))
    listen(this.sdk, 'message.private.direct', async data => Bot.emit('message', await this.GroupMessage(data, 'friend')))
    for (const scene of ['guild', 'channel', 'forum', 'open_forum']) {
      listen(this.sdk, `notice.${scene}`, data => this.emitNotice(data, scene))
    }
    listen(this.sdk, 'notice.audit', data => {
      if (!['friend', 'group'].includes(data.notice_type)) return this.emitNotice(data, 'audit')
    })

    Bot[this.id] = {
      sdk: this.sdk,
      config: this.config,
      bkn: 0,
      avatar,
      adapter: 'QQGuild',
      uploadMediaImage: (file, name) => this.sdk.uploadMediaImage(file, name),
      getMediaImages: cursor => this.sdk.getMediaImages(cursor),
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
      apk: Bot.lain.adapter.QQGuild.apk,
      version: { ...Bot.lain.adapter.QQGuild.version, id: this.config.allMsg ? '私域' : '公域' },
      getFriendMap: () => Bot[this.id].fl,
      getFriendList: async () => [...Bot[this.id].fl.keys()],
      getFriendArray: async () => [...Bot[this.id].fl.values()],
      getGroupList: () => Bot[this.id].gl,
      getGroupArray: () => [...Bot[this.id].gl.values()],
      readMsg: async () => common.recvMsg(this.id, 'QQGuild', true),
      MsgTotal: async (type) => common.MsgTotal(this.id, 'QQGuild', type, true),
      pickGroup: (groupID) => this.pickGroup(groupID),
      pickUser: (userId) => this.pickFriend(userId),
      pickFriend: (userId) => this.pickFriend(userId),
      makeForwardMsg: (data) => makeQQForward(data, common.makeForwardMsg),
      pickMember: (groupId, userId) => this.pickMember(groupId, userId),
      getGroupMemberInfo: (groupId, userId) => this.getGuildMemberInfo(groupId, userId),
      getGroupMemberList: (groupId) => this.sdk.getGuildMemberList(this.channelIds(groupId).guildId),
      getGuildList: () => this.sdk.getGuildList(),
      getChannelList: (guildId) => this.sdk.getChannelList(this.channelIds(guildId).guildId),
      sendPrivateMsg: (group_id, user_id, msg) => this.sendFriendMsg(group_id, user_id, msg),
      sendGroupMsg: (group_id, msg) => this.sendGroupMsg(group_id, msg)
    }

    if (!Bot.adapter.includes(String(this.id))) Bot.adapter.push(String(this.id))

    /** 重启 */
    await common.init('Lain:restart:QQGuild')
    return lain.info(this.id, `QQGuild：[${username}(${this.id})] 连接成功!`)
  }

  async GroupMessage(e, friend) {
    const data = makeEvent(e, this.id)
    const guildId = e.src_guild_id || e.guild_id
    const groupId = `qg_${guildId}-${e.channel_id}`
    const userId = `qg_${e.author?.id || e.user_id}`
    const roles = e.member?.roles?.map(String) || []
    const role = roles.includes('4') ? 'owner' : roles.includes('2') ? 'admin' : 'member'

    data.data = e
    data.user_id = userId
    data.sub_type = friend || 'normal'
    data.message_type = friend ? 'private' : 'group'
    data.time = noticeTime(e)
    data.group_name = await this.getGroupName(guildId, e.channel_id, friend)
    data.sender = {
      ...data.sender,
      user_id: userId,
      nickname: e.author?.username || data.sender?.nickname || userId,
      card: e.member?.nick || '',
      role
    }
    data.reply = (msg, quote) => this.sendReplyMsg(data, msg, quote)
    if (friend) {
      data.friend = this.pickFriend(userId, e.guild_id)
      data.recall = (hidetip = false) => data.friend.recallMsg(e.message_id, hidetip)
      cacheContact(this.id, 'fl', userId, { ...data.sender, guild_id: e.guild_id, avatar: e.author?.avatar })
    } else {
      data.group_id = groupId
      data.group = this.pickGroup(groupId)
      data.recall = (hidetip = false) => data.group.recallMsg(e.message_id, hidetip)
      data.pin = () => data.group.pin(e.message_id)
      data.reaction = (type, id) => this.sdk.reactionGuildMessage(e.channel_id, e.message_id, type, id)
      data.deleteReaction = (type, id) => this.sdk.deleteGuildMessageReaction(e.channel_id, e.message_id, type, id)
      data.getReactionMembers = (type, id) => this.sdk.getGuildMessageReactionMembers(e.channel_id, e.message_id, type, id)
      data.member = this.member(groupId, userId, {
        group: data.group, info: data.sender, avatar: e.author?.avatar, card: data.sender.card,
        is_owner: role === 'owner', is_admin: role !== 'member',
        recallMsg: () => data.recall(), sendMsg: data.reply
      })
    }
    const parsed = await this.getMessage(e.message)
    data.message = parsed.message
    if (data.bot.config.other?.Prefix) {
      const firstText = data.message.find(segment => segment.type === 'text')
      if (firstText) firstText.text = this.hasAlias(firstText.text, data)
    }
    data.raw_message = parsed.raw_message
    data.toString = () => parsed.ToString
    lain.info(this.id, `<${friend ? '私信' : '频道'}:${data.group_name}><用户:${userId}> -> ${redactForwardLinks(parsed.log_message)}`)
    return data
  }

  async getGroupName(guildId, channelId, friend) {
    const groupId = `qg_${guildId}-${channelId}`
    const cache = Bot[this.id].gl
    if (!friend && cache.get(groupId)?.group_name) return cache.get(groupId).group_name
    try {
      const guild = await this.sdk.getGuildInfo(guildId)
      if (friend) return `来自「${guild.guild_name}」频道`
      const channel = await this.sdk.getChannelInfo(channelId)
      const groupName = `${guild.guild_name}-${channel.channel_name || channel.name || channelId}`
      cacheContact(this.id, 'gl', groupId, { ...channel, group_id: groupId, group_name: groupName })
      return groupName
    } catch {
      if (!friend) cacheContact(this.id, 'gl', groupId, { group_id: groupId })
      return friend ? `qg_${guildId}` : groupId
    }
  }

  /** 群对象 */
  pickGroup(groupID) {
    const { guildId, channelId } = this.channelIds(groupID)
    return {
      group_id: groupID,
      is_admin: false,
      is_owner: false,
      recallMsg: (msgId, hidetip = false) => this.sdk.recallGuildMessage(channelId, msgId, hidetip),
      pin: (msgId) => this.sdk.pinChannelMessage(channelId, msgId),
      unpin: (msgId) => this.sdk.unPinChannelMessage(channelId, msgId),
      getPins: () => this.sdk.getChannelPins(channelId),
      getMsg: (msgId) => this.sdk.getGuildMessage(channelId, msgId),
      getRoles: () => this.sdk.getGuildRoles(guildId),
      setMemberRole: (userId, roleId, enabled) => this.setGuildMemberRole(groupID, userId, roleId, enabled),
      sendMsg: async (msg) => await this.sendGroupMsg(groupID, msg),
      makeForwardMsg: (data) => makeQQForward(data, common.makeForwardMsg),
      getChatHistory: async () => [],
      pickMember: (userID) => this.pickMember(groupID, userID),
      /** 戳一戳 */
      pokeMember: async () => Promise.reject(new Error('QQ频道官方 API 暂不支持戳一戳')),
      /** 禁言 */
      muteMember: (userId, time = 120) => this.muteMember(guildId, this.openId(userId), time),
      unmuteMember: userId => this.sdk.unMuteGuildMember(guildId, this.openId(userId)),
      /** 全体禁言 */
      muteAll: async (type, seconds = 120) => type
        ? this.sdk.muteGuild(guildId, seconds, this.muteEndTime(seconds))
        : this.sdk.unMuteGuild(guildId),
      getMemberMap: async () => {
        const list = await this.sdk.getGuildMemberList(guildId)
        const map = new Map()
        for (const item of list || []) {
          const id = item.member_id || item.user_id
          if (id) map.set(`qg_${id}`, { ...item, user_id: `qg_${id}`, group_id: groupID, nickname: item.username })
        }
        Bot[this.id].gml.set(groupID, map)
        return map
      },
      /** 退群 */
      quit: async () => Promise.reject(new Error('QQ频道官方 API 暂不支持主动退频道')),
      /** 设置管理 */
      setAdmin: async () => Promise.reject(new Error('请使用频道身份组 API 管理权限')),
      /** 踢 */
      kickMember: async (qq, addBlacklist = false) => this.sdk.kickGuildMember(guildId, this.openId(qq), addBlacklist),
      /** 头衔 **/
      setTitle: async (qq, title, duration) => Promise.reject(new Error('QQ频道未支持')),
      /** 修改群名片 **/
      setCard: async (qq, card) => Promise.reject(new Error('QQ频道官方 API 暂不支持修改成员名片'))
    }
  }

  /** 好友对象 */
  pickFriend(userId, sessionId) {
    const user = `qg_${this.openId(userId)}`
    const session = () => sessionId || Bot[this.id].fl.get(user)?.guild_id
    return {
      user_id: user,
      sendMsg: (groupId, msg) => msg === undefined
        ? this.sendDirect(session(), groupId)
        : this.sendFriendMsg(groupId, user, msg),
      recallMsg: (messageId, hidetip = false) => {
        if (!session()) throw new Error('缺少频道私信会话 ID')
        return this.sdk.recallDirectMessage(session(), messageId, hidetip)
      },
      makeForwardMsg: (data) => makeQQForward(data, common.makeForwardMsg),
      getChatHistory: async () => [],
      getAvatarUrl: () => Bot[this.id].fl.get(user)?.avatar
    }
  }

  pickMember(groupID, userID) {
    const member = this.member(groupID, userID)
    return { ...member, member }
  }

  member(groupID, userID, data = {}) {
    const { guildId } = this.channelIds(groupID)
    const memberId = this.openId(userID)
    const member = {
      ...data,
      group_id: groupID,
      user_id: userID,
      info: data.info || {},
      is_admin: Boolean(data.is_admin),
      is_owner: Boolean(data.is_owner),
      getInfo: async () => this.sdk.getGuildMemberInfo(guildId, memberId),
      getAvatarUrl: (size = 0) => data.avatar || `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${memberId}`,
      kick: async (blacklist = false) => this.sdk.kickGuildMember(guildId, memberId, blacklist),
      setAdmin: (roleId, enabled) => this.setGuildMemberRole(groupID, userID, roleId, enabled),
      getPermissions: () => this.sdk.getChannelMemberPermission(this.channelIds(groupID).channelId, memberId),
      setPermissions: permission => this.sdk.updateChannelMemberPermission(this.channelIds(groupID).channelId, memberId, permission),
      mute: (time = 120) => this.muteMember(guildId, memberId, time),
      unmute: async () => this.sdk.unMuteGuildMember(guildId, memberId)
    }
    member._info = member.info
    return member
  }

  async setGuildMemberRole(groupID, userID, roleId, enabled = true) {
    const { guildId, channelId } = this.channelIds(groupID)
    const memberId = this.openId(userID)
    const channel = channelId ? { id: channelId } : {}
    return enabled
      ? this.sdk.updateGuildMemberRole(guildId, memberId, roleId, channel)
      : this.sdk.deleteGuildMemberRole(guildId, memberId, roleId, channel)
  }

  muteMember(guildId, userId, seconds) {
    return Number(seconds) === 0
      ? this.sdk.unMuteGuildMember(guildId, userId)
      : this.sdk.muteGuildMember(guildId, userId, seconds, this.muteEndTime(seconds))
  }

  muteEndTime(seconds) {
    const duration = Number(seconds)
    if (!Number.isFinite(duration) || duration < 0) throw new Error('禁言时长无效')
    return Math.floor(Date.now() / 1000 + duration)
  }

  openId(id) {
    return String(id ?? '').replace(/^qg_/, '')
  }

  channelIds(groupID) {
    const value = this.openId(groupID)
    const [guildId, channelId] = value.split('-')
    return { guildId, channelId }
  }

  async getGuildMemberInfo(groupID, userID) {
    const { guildId } = this.channelIds(groupID)
    return this.sdk.getGuildMemberInfo(guildId, this.openId(userID))
  }

  async emitNotice(data, scene) {
    const event = makeEvent(data, this.id)
    event.post_type = 'notice'
    event.notice_type = scene
    event.time = noticeTime(data)
    const channelId = data.channel_id || data.raw?.d?.channel_id
    const userId = data.user_id || data.member_id || data.operator_id
    if (userId) event.user_id = `qg_${this.openId(userId)}`
    if (data.operator_id) event.operator_id = `qg_${this.openId(data.operator_id)}`
    if (data.guild_id) {
      event.group_id = `qg_${data.guild_id}${channelId ? '-' + channelId : ''}`
      event.group = this.pickGroup(event.group_id)
      if (userId) event.member = this.member(event.group_id, event.user_id)
      if (channelId) {
        const source = data.sub_type === 'action' ? { event_id: data.event_id } : {}
        event.reply = msg => this.sendGroupMsg(event.group_id, msg, source)
      }
    }
    Bot.emit(`notice.${scene}`, event)
    Bot.emit('notice', event)
  }

  /** 处理消息事件 */
  async getMessage(data) {
    const message = []
    const ToString = []
    const raw_message = []
    const log_message = []

    data.forEach(i => {
      switch (i.type) {
        case 'text':
          message.push({ ...i })
          raw_message.push(i.text)
          log_message.push(i.text)
          ToString.push(i.text)
          break
        case 'image':
          message.push(i)
          raw_message.push('[图片]')
          log_message.push(`<图片:${i.url || i.file}>`)
          ToString.push(`{image:${i.url || i.file}}`)
          break
        case 'face':
          message.push(i)
          raw_message.push(`[${faceMap[Number(i.id)] || '动画表情'}]`)
          log_message.push(`<${faceMap[Number(i.id)] || `动画表情:${i.id}`}>`)
          ToString.push(`{face:${i.id}}`)
          break
        case 'link':
          message.push(i)
          raw_message.push('[link]')
          log_message.push(`<link:${i.channel_id}>`)
          ToString.push(`{link:${i.channel_id}}`)
          break
        case 'at': {
          const id = i.user_id || i.qq
          const qq = i.is_you ? this.id : id === 'all' ? 'all' : `qg_${id}`
          message.push({ ...i, qq, id: qq, text: i.username || i.user_name || '' })
          raw_message.push(`@${i.username || i.user_name || i.user_id}`)
          log_message.push(`<提及:qg_${i.user_id}(${i.username || i.user_name || ''})>`)
          ToString.push(`{at:qg_${i.user_id}}`)
          break
        }
        case 'markdown':
          message.push(i)
          raw_message.push('[markdown]')
          log_message.push(`<markdown:${JSON.stringify(i)}>`)
          ToString.push(`{markdown:${JSON.stringify(i)}}`)
          break
        case 'button':
          message.push(i)
          raw_message.push('[按钮]')
          log_message.push(`<按钮:${JSON.stringify(i?.buttons || i)}>`)
          ToString.push(`{button:${JSON.stringify(i?.buttons || i)}}`)
          break
        case 'ark':
          message.push(i)
          raw_message.push(JSON.stringify(i))
          log_message.push(`<ark:${JSON.stringify(i)}>`)
          ToString.push(JSON.stringify(i))
          break
        default:
          message.push(i)
          raw_message.push(`[${i.type}]`)
          log_message.push(`<${i.type}>`)
          ToString.push(`{${i.type}}`)
          break
      }
    })

    return { message, raw_message: raw_message.join(''), log_message: log_message.join(''), ToString: ToString.join('') }
  }

  /** 处理回复消息 */
  async sendReplyMsg(event, msg, quote) {
    const source = { id: event.message_id }
    return event.message_type === 'private'
      ? this.sendDirect(event.data.guild_id, msg, source, quote)
      : this.sendGroupMsg(event.group_id, msg, source, quote)
  }

  async getQQGuild(data) {
    const plan = await planQQForward(data, this.config.other?.forwardMethod, async (items, _last, { forwardUrl } = {}) => {
      if (forwardUrl && Bot.getUrls?.(forwardUrl, Cfg.WhiteLink).length) {
        items = Object.assign(await Bot.HandleURL(forwardUrl), { markdownMode: items.markdownMode, legacy: items.legacy })
      }
      return this.planQQGuild(items, true)
    }, {
      record: (nodes, meta) => createForwardRecord(nodes, getForwardSettings(Cfg.Server), globalThis.redis, {
        ...meta,
        defaultAuthor: Bot[this.id]?.nickname || this.id,
        defaultUserId: this.id,
        defaultAvatar: Bot[this.id]?.avatar
      }),
      render: (nodes, meta) => renderForward(nodes, {
        ...meta,
        defaultAuthor: Bot[this.id]?.nickname || this.id,
        defaultUserId: this.id,
        defaultAvatar: Bot[this.id]?.avatar
      }),
      warn: text => globalThis.lain?.warn?.(this.id, text)
    })
    return plan ?? this.planQQGuild(data)
  }

  /** 转换message为sdk可接收的格式 */
  async planQQGuild (data, forwarding = false) {
    const config = this.config.markdown || {}
    let mode = modeFor(config, data, {})
    data = common.array(data)
    if (data.some(i => i.type === 'image' && isMedia(i.url || i.file))) {
      if (config.guild !== true || mode === 'legacy') throw new Error('频道素材需要启用 Markdown 权限')
      mode ??= 'raw'
    }
    if (config.guild === true && !mode && data.some(i => i.type === 'qqbot-cmd')) mode = 'raw'
    if (config.guild === true && mode && mode !== 'legacy') {
      return buildMarkdown(data, {
        config, mode, scene: 'guild', resolve: id => this.openId(id), format: Bot.FormatFile,
        invalidate: url => invalidate(this.sdk, url),
        image: (file, item) => markdownImage(Bot[this.id], file, item, async file => {
          const pic = await (Bot.imageToUrl || Bot.FileToUrl)(file)
          return { ...pic, file: pic.url }
        }),
        other: async i => ['record', 'audio', 'video', 'file'].includes(i.type)
          ? { ...i, type: i.type === 'record' ? 'audio' : i.type, file: await Bot.FormatFile(i.url || i.file) } : i
      })
    }
    let reply
    const text = []
    const image = []
    const message = []
    const Pieces = []
    const messageLog = []

    for (const item of data) {
      const i = { ...item }
      switch (i.type) {
        case 'qqbot-cmd':
          text.push(String(i.label))
          break
        case 'text':
        case 'forward':
          if (String(i.text).trim()) {
            messageLog.push(redactForwardLinks(i.text))
            for (let item of (await Bot.HandleURL(i.text.trim()))) {
              item.type === 'image' ? image.push(item) : text.push(item.text || '')
            }
          }
          break
        case 'at':
          i.user_id = this.openId(i.qq || i.id || i.user_id)
          message.push(i)
          messageLog.push(`<@:${i.qq || i.id}>`)
          break
        case 'image':
          i.file = await Bot.FormatFile(i.url || i.file)
          image.push(i)
          messageLog.push(`<图片:${typeof i.file === 'string' ? i.file.replace(/base64:\/\/.*/, 'base64://...') : 'base64://...'}>`)
          break
        case 'audio':
        case 'file':
        case 'video':
          if (forwarding || i.type === 'video') i.file = await Bot.FormatFile(i.url || i.file)
          message.push(i)
          messageLog.push(`<${i.type}>`)
          break
        case 'record':
          i.file = await Bot.FormatFile(i.file)
          i.type = 'audio'
          message.push(i)
          messageLog.push('<语音>')
          break
        case 'reply':
          reply = i
          break
        case 'ark':
        case 'button':
        case 'keyboard':
        case 'markdown':
          message.push(i.type === 'markdown' ? explicitMarkdown(i) : sceneButtons(i, 'guild'))
          break
        default:
          message.push(i)
          messageLog.push(`<${i.type}>`)
          break
      }
    }

    if (text.length) message.push({ type: 'text', text: text.length < 4 ? text.join('') : text.join('\n') })
    if (image.length) message.push(image.shift())
    if (image.length) Pieces.push(...image)

    /** 合并为一个数组 */
    return { Pieces: message.length ? [message, ...Pieces] : Pieces, reply, messageLog: messageLog.join('') }
  }

  /** 前缀处理 */
  hasAlias(text, e, hasAlias = true) {
    text = text.trim()
    if (Bot[this.id].config.other.Prefix && text.startsWith('/')) {
      return text.replace(/^\//, '#')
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
        if (Bot[this.id].config.other.Prefix) text = text.replace(/^\//, '#')
        if (hasAlias) return name + text
        return text
      }
    }
    return text
  }

  async sendFriendMsg(groupId, userId, data) {
    if (data === undefined) return this.pickFriend(groupId).sendMsg(userId)
    const { guildId } = this.channelIds(groupId)
    if (!guildId || !userId) throw new Error('请提供来源频道和用户 ID')
    const session = await this.sdk.createDirectSession(guildId, this.openId(userId))
    const user = `qg_${this.openId(userId)}`
    const friends = Bot[this.id].fl
    cacheContact(this.id, 'fl', user, { ...friends.get(user), user_id: user, guild_id: session.guild_id })
    return this.sendDirect(session.guild_id, data)
  }

  sendDirect(sessionId, data, source, quote) {
    if (!sessionId) throw new Error('请先指定来源频道创建私信会话')
    return this.sendPieces('sendDirectMessage', sessionId, data, source, quote)
  }

  sendGroupMsg(groupId, data, source, quote) {
    const { channelId } = this.channelIds(groupId)
    if (!channelId) throw new Error('缺少子频道 ID')
    return this.sendPieces('sendGuildMessage', channelId, data, source, quote)
  }

  async sendPieces(method, target, data, source, quote) {
    const plan = await this.getQQGuild(data)
    const { reply } = plan
    const context = source || (reply?.event_id ? { event_id: reply.event_id } : { id: reply?.id })
    const reference = reply || (quote && { type: 'reply', id: context.id })
    const result = await deliver(plan, piece => {
      const payload = reference ? [reference, ...[piece].flat()] : piece
      return this.sdk[method](target, payload, context)
    })
    if (result) return { ...result, message_id: result.id || result.message_id }
  }
}

common.info('Lain-plugin', 'QQ频道适配器加载完成')

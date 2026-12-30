import { WebSocketServer } from 'ws'
import common from '../../lib/common/common.js'
import { faceMap, pokeMap } from '../../model/face.js'
import { bindApi } from './api.js'
import { OneBotRPC } from './rpc.js'
import { encodeMessage, parseSegments, uploadParams } from './segments.js'

const sessions = new Map()
const adapterName = 'OneBotv11'
const accountId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null

function remember (map, id, ttl, origin) {
  const now = Date.now()
  for (const [key, entry] of map) {
    if (entry.until > now && map.size < 2048) break
    map.delete(key)
  }
  map.delete(id)
  map.set(id, { until: now + ttl, origin })
}

class OneBotv11 {
  constructor (bot, request) {
    this.bot = bot
    this.id = accountId(request?.headers?.['x-self-id'])
    this.rpc = new OneBotRPC(bot)
    // 绑定连接
    this.api = bindApi(id => {
      if (!this.active || this.id !== id) throw new Error('OneBot 连接已失效')
      return this.account
    })
    this.published = { gl: new Map(), fl: new Map(), gml: new Map() }
    this.sent = new Map()
    this.fileEvents = new Map()
    this.membersLoading = new Map()
    this.memberChanges = new Map()
    this.groupUpdates = new Map()
    bot.on('message', frame => { this.event(frame) })
    bot.on('close', () => this.close())
    bot.on('error', () => {
      this.close()
      bot.terminate?.()
    })
  }

  get active () {
    return !this.rpc.closed && !!this.account && this.account === Bot[this.id]
  }

  close () {
    if (this.rpc.closed) return
    this.rpc.close()
    clearInterval(this.refreshTimer)
    this.sent.clear()
    this.fileEvents.clear()
    this.membersLoading.clear()
    this.groupUpdates.clear()
    this.memberChanges.clear()
    if (sessions.get(this.id) !== this) return
    sessions.delete(this.id)
    if (!this.account || Bot[this.id] !== this.account) return
    const index = Bot.adapter.indexOf(this.id)
    if (index !== -1) Bot.adapter.splice(index, 1)
    for (const type of ['gl', 'fl', 'gml']) {
      for (const id of this.published[type].keys()) this.releaseContact(type, id)
      this.account[type].clear()
    }
    delete Bot[this.id]
    if (Bot.uin === this.id && this.previousDefault) {
      const next = sessions.values().next().value
      if (next) next.setDefault(this.previousDefault)
      else {
        for (const [key, descriptor] of this.previousDefault) {
          if (descriptor) Object.defineProperty(Bot, key, descriptor)
          else delete Bot[key]
        }
      }
    }
    common.warn(this.id, 'OneBot 连接已断开')
  }

  setDefault (previousDefault) {
    // Lain 直接代理喵崽实例，首次接管时保存原属性，账号切换时沿用这份记录。
    this.previousDefault = previousDefault ?? ['uin', 'nickname', 'sendApi', 'makeForwardMsg']
      .map(key => [key, Object.getOwnPropertyDescriptor(Bot, key)])
    Bot.uin = this.id
    Bot.sendApi = this.account.sendApi
    Bot.makeForwardMsg = this.account.makeForwardMsg
    Bot.nickname = this.account.nickname
  }

  async event (frame) {
    if (this.rpc.closed) return
    try {
      const data = JSON.parse(frame)
      if (!data || typeof data !== 'object') return
      if (!data.post_type && data.echo != null) {
        this.rpc.finish(data.echo, null, data)
        return
      }
      if (data.self_id != null && this.id && accountId(data.self_id) !== this.id) return
      if (data.post_type === 'meta_event') {
        await this.meta_event(data)
        return
      }
      if (!this.active) return
      for (const key of ['user_id', 'group_id', 'operator_id', 'target_id']) {
        if (accountId(data[key])) data[key] = Number(data[key])
      }
      if (['message', 'message_sent', 'notice', 'request'].includes(data.post_type)) {
        await this[data.post_type](data)
      }
    } catch (error) {
      common.error(this.id, 'OneBot 事件处理失败', error?.name || 'Error', error?.retcode ?? '')
    }
  }

  async meta_event (data) {
    if (data.meta_event_type === 'heartbeat') {
      if (this.active) {
        const status = data.status ?? {}
        const stat = this.account.stat
        for (const key of ['online', 'good', 'stat']) {
          if (status[key] != null) stat[key] = status[key]
        }
        const counters = { recv_msg_cnt: 'message_received', sent_msg_cnt: 'message_sent', recv_pkt_cnt: 'packet_received', sent_pkt_cnt: 'packet_sent', lost_pkt_cnt: 'packet_lost', lost_times: 'lost_times' }
        for (const [target, source] of Object.entries(counters)) {
          if (status.stat?.[source] != null) stat[target] = status.stat[source]
        }
        stat.last_heartbeat = Math.floor(Date.now() / 1000)
      }
      return
    }
    if (data.meta_event_type !== 'lifecycle') return
    if (data.sub_type === 'disable') {
      if (this.active) this.account.stat.online = false
      return
    }
    this.id ??= accountId(data.self_id)
    if (!this.id) return
    if (this.active) {
      this.account.stat.online = true
      return
    }
    await this.LoadBot()
  }

  // icqq.Client.em 会改写 self_id。保留分级监听，同时只向喵崽派发一次主事件。
  dispatch (event) {
    if (!this.active) return
    event.self_id = this.id
    event.uin = this.id
    event.bot = this.account
    const type = event.post_type
    const scene = event[type + '_type']
    if (scene && event.sub_type) Bot.emit([type, scene, event.sub_type].join('.'), event)
    if (scene) Bot.emit(type + '.' + scene, event)
    Bot.emit(type, event)
  }

  duplicateFile (data, id, origin) {
    if (!id) return false
    const key = [data.group_id || 'private', data.user_id, id].join(':')
    const previous = this.fileEvents.get(key)
    if (previous && previous.origin !== origin && previous.until > Date.now()) return true
    remember(this.fileEvents, key, 10000, origin)
    return false
  }

  async message (data) {
    const parts = parseSegments(data.message ?? data.raw_message)
    if (parts.length === 1 && parts[0].type === 'file') {
      const file = parts[0].data
      if (this.duplicateFile(data, file.file_id ?? file.id, 'message')) return
    }
    this.dispatch(await this.toMiaoEvent({ ...data, message: parts }))
  }

  async message_sent (data) {
    const key = String(data.message_id)
    // 部分实现先推回显，再返回发送结果。给发送回包留出时间。
    if (!this.sent.has(key)) await common.sleep(1500)
    if (!this.active || this.sent.get(key)?.until > Date.now()) return
    await this.message({ ...data, post_type: 'message' })
  }

  async notice (data) {
    const { group_id: gid, user_id: uid, notice_type: type } = data
    const account = this.account
    const event = { ...data, notice_type: gid ? 'group' : 'friend' }
    const update = fields => {
      const members = account.gml.get(gid) ?? new Map()
      members.set(uid, { ...members.get(uid), user_id: uid, group_id: gid, ...fields })
      this.storeContact('gml', gid, members)
      // 旧快照不应覆盖更晚到达的管理员或名片变更。
      this.memberChanges.get(gid)?.set(uid, members.get(uid))
    }
    switch (type) {
      case 'group_recall':
      case 'friend_recall':
        event.sub_type = 'recall'
        break
      case 'group_admin':
        event.sub_type = 'admin'
        event.set = data.sub_type === 'set'
        update({ role: event.set ? 'admin' : 'member' })
        break
      case 'group_card':
        event.sub_type = 'card'
        update({ card: data.card_new })
        break
      case 'group_ban':
        event.sub_type = 'ban'
        if (data.sub_type === 'lift_ban') event.duration = 0
        if (uid) update({ shutup_time: event.duration ? Math.floor(Date.now() / 1000) + Number(event.duration) : 0 })
        break
      case 'group_increase':
      case 'group_decrease':
        event.sub_type = type === 'group_increase' ? 'increase' : 'decrease'
        if (data.sub_type === 'leave') event.operator_id = uid
        if (event.sub_type === 'decrease') {
          account.gml.get(gid)?.delete(uid)
          this.memberChanges.get(gid)?.set(uid, null)
        }
        if (event.sub_type === 'decrease' && uid === this.id) {
          this.releaseContact('gl', gid)
          this.releaseContact('gml', gid)
          this.membersLoading.delete(gid)
          this.memberChanges.delete(gid)
          this.groupUpdates.delete(gid)
        } else {
          this.refreshGroup(gid).catch(() => common.warn(this.id, '刷新群资料失败'))
        }
        break
      case 'notify':
        if (data.sub_type === 'poke') event.operator_id ??= uid
        if (gid && data.sub_type === 'title') update({ title: data.title })
        if (gid && data.sub_type === 'group_name' && account.gl.has(gid)) account.gl.get(gid).group_name = data.name ?? data.group_name
        break
      case 'friend_add':
        event.sub_type = 'add'
        this.cacheContact('fl', uid, { user_id: uid })
        break
      case 'group_upload':
      case 'offline_file': {
        const file = data.file
        event.sub_type = gid ? 'upload' : 'file'
        if (file && !this.duplicateFile(data, file.file_id ?? file.id, 'notice')) {
          const message = [{ type: 'file', data: file }]
          const forwarded = { ...data, post_type: 'message', message_type: gid ? 'group' : 'private', sub_type: gid ? 'normal' : 'friend', message }
          this.dispatch(await this.toMiaoEvent(forwarded))
        }
        break
      }
      case 'bot_offline':
        account.stat.online = false
        Bot.emit('system.offline', { ...data, post_type: 'system', self_id: this.id, bot: account })
        return
      default:
        event.sub_type ??= type?.replace(/^(group|friend)_/, '')
    }
    if (type === 'group_msg_emoji_like') event.sub_type = 'msg_emoji_like'
    this.dispatch(await this.toMiaoEvent(event))
  }

  async request (data) {
    const event = { ...data, post_type: 'request', tips: data.comment }
    if (data.request_type === 'friend') event.sub_type = 'add'
    this.dispatch(await this.toMiaoEvent(event))
  }

  async LoadBot () {
    const api = this.api
    if (!this.id || this.rpc.closed || this.active) return
    const old = sessions.get(this.id)
    if (old) {
      old.close()
      old.bot.close?.()
    }
    if (Bot[this.id] && Bot[this.id].adapter !== adapterName) {
      common.warn(this.id, '账号已由其他适配器登录，跳过 OneBot 注册')
      this.bot.close?.()
      return
    }
    sessions.set(this.id, this)
    this.account = Bot[this.id] = {
      nickname: '',
      cookies: {},
      stat: { start_time: Math.floor(Date.now() / 1000), recv_msg_cnt: 0, online: true },
      ws: this.bot,
      bkn: 0,
      fl: new Map(),
      gl: new Map(),
      tl: new Map(),
      gml: new Map(),
      guilds: new Map(),
      adapter: 'OneBotv11',
      uin: this.id,
      tiny_id: String(this.id),
      avatar: `https://q1.qlogo.cn/g?b=qq&s=0&nk=${this.id}`,
      sendApi: async (action, params) => await this.sendApi(action, params),
      pickMember: (group_id, user_id) => this.pickMember(group_id, user_id),
      pickUser: (user_id) => this.pickFriend(Number(user_id)),
      pickFriend: (user_id) => this.pickFriend(Number(user_id)),
      pickGroup: (group_id) => this.pickGroup(Number(group_id)),
      setAvatar: (file) => api.set_qq_avatar(this.id, file), // 设置头像
      setNickname: (nickname) => api.set_qq_profile(this.id, nickname), // 设置昵称
      setSignature: (longNick) => api.set_self_longnick(this.id, longNick), // 设置个性签名
      setFriendAddRequest: (flag, approve = true, remark) => api.set_friend_add_request(this.id, flag, approve, remark),
      setGroupAddRequest: (flag, approve = true, reason, subType = 'add') => api.set_group_add_request(this.id, flag, subType, approve, reason),
      setEssenceMessage: async (msg_id) => await this.setEssenceMessage(msg_id),
      sendPrivateMsg: async (user_id, msg) => await this.sendFriendMsg(Number(user_id), msg),
      getGroupMemberInfo: async (group_id, user_id, no_cache) => await this.getGroupMemberInfo(Number(group_id), Number(user_id), no_cache),
      removeEssenceMessage: async (msg_id) => await this.removeEssenceMessage(msg_id),
      makeForwardMsg: async (message) => await this.makeForwardMsg(message),
      getSystemMsg: () => this.get_group_system_msg(),
      setOnlineStatus: async (status, ext_status, battery_status) => await api.set_online_status(this.id, status, ext_status, battery_status), // 设置在线状态
      getMsg: id => this.getMsg(id),
      getForwardMsg: id => this.getForwardMsg(id),
      sendGroupMsg: (gid, message) => this.sendGroupMsg(Number(gid), message),
      quit: (group_id) => this.quit(group_id),
      getFriendMap: () => this.account.fl,
      getGroupList: () => this.account.gl,
      getGuildList: () => this.account.tl,
      getMuteList: async (group_id) => await this.getMuteList(group_id),
      getChannelList: async (guild_id) => this.getChannelList(guild_id),
      _loadGroup: () => this.loadGroup(),
      _loadGroupMemberList: gid => this.loadGroupMemberList(gid),
      _loadFriendList: () => this.loadFriendList(),
      _loadAll: () => this.LoadAll(),
      readMsg: async () => common.recvMsg(this.id, 'OneBotv11', true),
      MsgTotal: async (type) => common.MsgTotal(this.id, 'OneBotv11', type, true),
      getCookies: async (domain) => await this.getSingleCookies(domain),
      getCsrfToken: () => this.account.bkn,
      api: new Proxy(api, {
        get: (target, prop) => typeof target[prop] === 'function'
          ? (...args) => target[prop](this.id, ...args)
          : target[prop]
      })
    }
    if (!Bot.uin || Bot.uin == 88888) this.setDefault()
    if (!Bot.adapter.includes(this.id)) Bot.adapter.push(this.id)
    const version = await api.SendApi(this.id, 'get_version_info', {}).catch(() => null)
    if (!this.active) return
    this.version = version || {}
    this.QQVersion = version?.nt_protocol
    this.account.version = { id: 'QQ', name: version?.app_name || adapterName, version: version?.app_version || '' }
    // 可选接口缺失不影响上线，也不记录敏感响应。
    api.get_csrf_token(this.id).then(data => {
      if (this.active) this.account.bkn = data?.token ?? 0
    }).catch(() => {})
    common.init('Lain:restart:' + adapterName).catch(() => common.warn(this.id, '重启通知失败'))
    this.LoadAll().catch(() => {
      if (this.active) common.warn(this.id, 'OneBot 资源加载失败')
    })
  }

  async LoadAll () {
    if (this.loading) return this.loading
    this.loading = this.loadResources().finally(() => { this.loading = null })
    return this.loading
  }

  async loadResources () {
    const info = await this.api.get_login_info(this.id).catch(() => null)
    if (!this.active) return
    this.nickname = this.account.nickname = info?.nickname || ''
    if (Bot.uin === this.id) Bot.nickname = this.nickname
    const [groups] = await Promise.all([this.loadGroup(), this.loadFriendList()])
    if (!this.active) return
    // 限制并发，防止群多时一次创建大量请求。
    const queue = groups.values()
    const worker = async () => {
      for (const { group_id } of queue) {
        if (!this.active) return
        await this.loadGroupMemberList(group_id)
      }
    }
    await Promise.all(Array.from({ length: Math.min(groups.length, 5) }, worker))
    if (!this.active) return
    this.getCookies()
    clearInterval(this.refreshTimer)
    this.refreshTimer = setInterval(() => { this.getCookies() }, 3600000)
    this.refreshTimer.unref?.()
    const log = 'OneBot 加载完成，好友 ' + this.account.fl.size + '，群 ' + this.account.gl.size
    common.info(this.id, log)
    Bot.emit('system.online', { self_id: this.id, bot: this.account })
    return log
  }

  // 保留归属
  storeContact (type, id, value) {
    const shared = Bot[type]
    const owned = this.published[type]
    this.account[type].set(id, value)
    if (shared.has(id) && shared.get(id) !== owned.get(id)) return
    shared.set(id, value)
    owned.set(id, value)
  }

  releaseContact (type, id) {
    const owned = this.published[type]
    this.account[type].delete(id)
    if (!owned.has(id)) return
    const original = owned.get(id)
    owned.delete(id)
    const shared = Bot[type]
    if (shared.get(id) !== original) return
    shared.delete(id)
    for (const other of Bot.adapter) {
      const replacement = Bot[other]?.[type]?.get(id)
      if (!replacement) continue
      shared.set(id, replacement)
      const session = sessions.get(other)
      if (session?.account === Bot[other]) session.published[type].set(id, replacement)
      break
    }
  }

  cacheContact (type, key, info) {
    const contact = { ...this.account[type].get(key), ...info, uin: this.id }
    this.storeContact(type, key, contact)
  }

  async loadContacts (type, fetchList, key) {
    for (let retry = 0; retry < 5 && this.active; retry++) {
      try {
        const list = await fetchList()
        if (!this.active) return []
        if (Array.isArray(list)) {
          const current = new Set()
          for (const item of list) {
            const id = accountId(item?.[key])
            if (!id) continue
            current.add(id)
            this.cacheContact(type, id, { ...item, [key]: id })
          }
          for (const id of this.account[type].keys()) {
            if (current.has(id)) continue
            this.releaseContact(type, id)
            if (type === 'gl') {
              this.releaseContact('gml', id)
              this.membersLoading.delete(id)
              this.memberChanges.delete(id)
              this.groupUpdates.delete(id)
            }
          }
          return Array.from(this.account[type].values())
        }
      } catch (error) {
        if (!this.active || [1400, 1401, 1403, 1404].includes(Number(error.retcode))) break
      }
      if (retry < 4) await common.sleep(100 * 2 ** retry)
    }
    if (this.active) common.warn(this.id, type === 'gl' ? '群列表加载失败' : '好友列表加载失败')
    return []
  }

  loadGroup () {
    return this.loadContacts('gl', () => this.api.get_group_list(this.id), 'group_id')
  }

  loadFriendList () {
    return this.loadContacts('fl', () => this.api.get_friend_list(this.id), 'user_id')
  }

  async refreshGroup (gid) {
    const update = this.api.get_group_info(this.id, gid, true).catch(() => null)
    this.groupUpdates.set(gid, update)
    const group = await update
    if (this.groupUpdates.get(gid) !== update) return
    this.groupUpdates.delete(gid)
    if (!this.active || !group?.group_id) return
    this.cacheContact('gl', gid, group)
    await this.loadGroupMemberList(gid)
  }

  async loadGroupMemberList (gid) {
    if (this.membersLoading.has(gid)) return this.membersLoading.get(gid)
    const changes = new Map()
    this.memberChanges.set(gid, changes)
    const task = this.getMemberMap(gid, true).then(members => {
      if (!this.active || this.membersLoading.get(gid) !== task) return
      for (const [id, entry] of changes) {
        if (entry) members.set(id, { ...members.get(id), ...entry })
        else members.delete(id)
      }
      this.storeContact('gml', gid, members)
      return members
    }).catch(() => this.account.gml.get(gid) ?? new Map()).finally(() => {
      if (this.membersLoading.get(gid) === task) {
        this.membersLoading.delete(gid)
        this.memberChanges.delete(gid)
      }
    })
    this.membersLoading.set(gid, task)
    return task
  }

  pickGroup (group_id) {
    const api = this.api
    const account = this.account
    const role = () => account.gml.get(group_id)?.get(this.id)?.role
    const notice = (content, options) => api.send_group_notice(this.id, group_id, content, options?.image ?? options)
    return {
      ...account.gl.get(group_id),
      group_id,
      name: account.gl.get(group_id)?.group_name || group_id,
      get is_admin () { return this.is_owner || role() === 'admin' },
      get is_owner () { return role() === 'owner' },
      getMsg: id => this.getMsg(id),
      getForwardMsg: id => this.getForwardMsg(id),
      sendForwardMsg: async messages => this.sendGroupMsg(group_id, await this.makeForwardMsg(messages)),
      /** 发送消息 */
      sendMsg: async (msg) => await this.sendGroupMsg(group_id, msg),
      /** 撤回消息 */
      recallMsg: async (msg_id) => await this.recallMsg(msg_id),
      /** 制作转发 */
      makeForwardMsg: async (message) => await this.makeForwardMsg(message),
      /** 戳一戳 */
      pokeMember: async (operator_id) => await api.group_poke(this.id, group_id, operator_id),
      /** 禁言 */
      muteMember: async (user_id, time) => await api.set_group_ban(this.id, group_id, Number(user_id), Number(time)),
      /** 全体禁言 */
      muteAll: async (type) => await api.set_group_whole_ban(this.id, group_id, type),
      /** 设置群名称 */
      setName: async (name) => await api.set_group_name(this.id, group_id, name),
      /** 退群 */
      quit: async () => await api.set_group_leave(this.id, group_id),
      /** 设置管理 */
      setAdmin: async (qq, type) => { await api.set_group_admin(this.id, group_id, qq, type); return true },
      /** 踢 */
      kickMember: async (qq, reject_add_request = false) => { await api.set_group_kick(this.id, group_id, qq, reject_add_request); return true },
      /** 头衔 **/
      setTitle: async (qq, title, duration) => { await api.set_group_special_title(this.id, group_id, qq, title); return true },
      /** 修改群名片 **/
      setCard: async (qq, card) => await api.set_group_card(this.id, group_id, qq, card),
      pickMember: (id) => this.pickMember(group_id, id),
      /** 获取群成员列表 */
      getMemberMap: async (no_cache) => no_cache || !account.gml.has(group_id) ? this.loadGroupMemberList(group_id) : account.gml.get(group_id),
      /** 设置精华 */
      addEssence: async (msg_id) => await this.setEssenceMessage(msg_id),
      /** 移除群精华消息 **/
      removeEssence: async (msg_id) => await this.removeEssenceMessage(msg_id),
      sendFile: (file, name) => this.upload_group_file(group_id, file, name),
      fs: {
        upload: (file, folder, name) => this.upload_group_file(group_id, file, name, folder),
        rm: (fid, busid) => api.delete_group_file(this.id, group_id, fid, busid),
        mkdir: name => api.create_group_file_folder(this.id, group_id, name),
        rmdir: folder => api.delete_group_folder(this.id, group_id, folder),
        df: () => api.get_group_file_system_info(this.id, group_id),
        ls: folder => !folder || folder === '/'
          ? api.get_group_root_files(this.id, group_id)
          : api.get_group_files_by_folder(this.id, group_id, folder),
        download: (fid, busid) => api.get_group_file_url(this.id, group_id, fid, busid)
      },
      /** 打卡 */
      sign: async () => await api.set_group_sign(this.id, String(group_id)),
      /** 音乐分享 */
      shareMusic: async (platform, id) => await this.shareMusic(group_id, platform, id),
      /** 获取文件下载地址 */
      getFileUrl: async (file_id) => await this.getFileUrl(file_id),
      /** 设置群头像 */
      setAvatar: async (file) => await api.set_group_portrait(this.id, group_id, file),
      setAnnounce: notice,
      announce: notice,
      sendNotice: notice,
      getAnnouncelist: (id = group_id) => api.get_group_notice(this.id, id),
      getNotice: () => api.get_group_notice(this.id, group_id),
      setReaction: (id, emoji) => api.set_msg_emoji_like(this.id, id, emoji, true),
      delReaction: (id, emoji) => api.set_msg_emoji_like(this.id, id, emoji, false),
      getReactionUsers: (id, emoji, opts) => this.reactionUsers(id, emoji, opts),
      getTodoList: async () => {
        const data = await api.get_group_todo_list(this.id, group_id)
        return this.normalizeMessages(data?.list ?? data, group_id, false)
      },
      setTodo: id => api.set_group_todo(this.id, group_id, id),
      completeTodo: id => api.complete_group_todo(this.id, group_id, id),
      cancelTodo: id => api.cancel_group_todo(this.id, group_id, id),
      getChatHistory: async (seq = 0, count = 20, reply = true, reverseOrder = true) => {
        const data = await api.get_group_msg_history(this.id, group_id, count, seq, reverseOrder)
        return this.normalizeMessages(data?.messages ?? data, group_id, reply)
      }
    }
  }

  async reactionUsers (id, emoji, opts) {
    const data = await this.api.fetch_emoji_like(this.id, id, emoji, opts)
    const users = data?.emojiLikesList ?? data?.users ?? []
    return {
      ...data,
      is_end: data?.is_end ?? data?.isLastPage,
      users: users.map(item => ({
        id: item.tinyId, nickname: item.nickName, head_url: item.headUrl, ...item
      }))
    }
  }

  pickFriend (user_id) {
    const api = this.api
    return {
      ...this.account.fl.get(user_id),
      user_id,
      getMsg: id => this.getMsg(id),
      getForwardMsg: id => this.getForwardMsg(id),
      sendForwardMsg: async messages => this.sendFriendMsg(user_id, await this.makeForwardMsg(messages)),
      sendMsg: async (msg) => await this.sendFriendMsg(user_id, msg, false),
      recallMsg: async (msg_id) => await this.recallMsg(msg_id),
      makeForwardMsg: async (message) => await this.makeForwardMsg(message),
      getAvatarUrl: (size = 0) => `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${user_id}`,
      sendFile: (file, name) => this.upload_private_file(user_id, file, name),
      /** 获取文件下载地址 */
      getFileUrl: async (file_id) => await this.getFileUrl(file_id),
      /* 删除好友 */
      delete: async (id) => await api.delete_friend(this.id, user_id),
      thumbUp: (times) => api.send_like(this.id, user_id, times),
      getChatHistory: async (seq = 0, count = 20, reply = true, reverseOrder = true) => {
        const data = await api.get_friend_msg_history(this.id, user_id, count, seq, reverseOrder)
        return this.normalizeMessages(data?.messages ?? data, null, reply)
      }
    }
  }

  pickMember (group_id, user_id, sender = {}) {
    group_id = accountId(group_id) ?? group_id
    user_id = accountId(user_id) ?? user_id
    const cached = this.account.gml.get(group_id)?.get(user_id)
    const info = { ...cached, ...sender, group_id, user_id }
    const knownRole = ['member', 'admin', 'owner'].includes(info.role)
    return {
      ...info,
      info,
      _info: knownRole ? info : undefined,
      card: info.card || info.nickname,
      is_owner: info.role === 'owner',
      is_admin: ['owner', 'admin'].includes(info.role),
      getInfo: refresh => this.getGroupMemberInfo(group_id, user_id, refresh),
      getAvatarUrl: (size = 0) => 'https://q1.qlogo.cn/g?b=qq&s=' + size + '&nk=' + user_id
    }
  }

  async getMemberMap (group_id, no_cache) {
    const members = await this.api.get_group_member_list(this.id, group_id, no_cache)
    if (!Array.isArray(members)) throw new TypeError('群成员列表格式错误')
    return new Map(members.map(item => [Number(item.user_id), item]))
  }

  /** 频道成员列表 */
  getChannelList (guild_id) {
    return {
      channel_id: 'string',
      channel_name: 'string',
      channel_type: 'ChannelType',
      guild_id: 'string'
    }
  }

  async getCookies () {
    if (this.refreshing || !this.active) return
    this.refreshing = true
    try {
      const domains = ['aq', 'connect', 'docs', 'game', 'gamecenter', 'haoma', 'id', 'kg', 'mail', 'mma', 'office', 'openmobile', 'qqweb', 'qun', 'qzone', 'ti', 'v', 'vip', 'y']
      for (const domain of domains) {
        if (!this.active) break
        const key = domain + '.qq.com'
        try {
          const response = await this.api.get_cookies(this.id, key)
          if (response?.cookies) this.account.cookies[key] = response.cookies
        } catch (error) {
          if (Number(error.retcode) === 1404) break
        }
      }
    } finally {
      this.refreshing = false
    }
  }

  async getSingleCookies (domain) {
    return this.account.cookies[domain]
  }

  async get_group_system_msg () {
    const data = await this.api.get_group_system_msg(this.id)
    const requests = []
    for (const [key, sub_type] of [['join_requests', 'add'], ['invited_requests', 'invite']]) {
      for (const request of data?.[key] ?? []) {
        requests.push(this.toMiaoEvent({
          ...request,
          post_type: 'request',
          request_type: 'group',
          sub_type,
          flag: request.flag ?? request.request_id,
          user_id: request.user_id ?? request.requester_uin ?? request.invitor_uin
        }))
      }
    }
    return Promise.all(requests)
  }

  async upload_group_file (group_id, input, name, folder) {
    const file = await uploadParams(input, name)
    return this.api.upload_group_file(this.id, group_id, file.file, file.name, folder)
  }

  async upload_private_file (user_id, input, name) {
    const file = await uploadParams(input, name)
    return this.api.upload_private_file(this.id, user_id, file.file, file.name)
  }

  /** 获取文件下载链接 */
  async getFileUrl (file_id) {
    let file = await this.api.get_file(this.id, file_id)
    if (file?.file_name?.endsWith('.json')) {
      file = file?.base64 ? `base64://${file?.base64}` : file.file
      const { url } = await Bot.FileToUrl(file, 'json')
      return url
    }
    return file
  }

  /** 音乐分享 */
  async shareMusic (group_id, platform, id) {
    if (!['qq', '163'].includes(platform)) {
      return 'platform not supported yet'
    }
    return await this.sendGroupMsg(group_id, { type: 'music', data: { type: platform, id } })
  }

  /** 设置精华 */
  async setEssenceMessage (msg_id) {
    let res = await this.api.set_essence_msg(this.id, msg_id)
    return res?.errCode == 0 ? '加精成功' : res?.errCode
  }

  /** 移除群精华消息 **/
  async removeEssenceMessage (msg_id) {
    let res = await this.api.delete_essence_msg(this.id, msg_id)
    return res?.errCode == 0 ? '移精成功' : res?.errCode
  }

  /** 获取群成员信息 */
  async getGroupMemberInfo (group_id, user_id, refresh) {
    if (user_id == '88888' || user_id == 'stdin') user_id = this.id
    try {
      let member = await this.api.get_group_member_info(this.id, group_id, user_id, refresh)
      return member
    } catch {
      return { card: 'OneBotv11', nickname: 'OneBotv11' }
    }
  }

  /** 退群 */
  async quit (group_id) {
    return await this.api.set_group_leave(this.id, group_id)
  }

  async makeForwardMsg (data) {
    const result = {
      test: true,
      message: [],
      data: { type: 'test', text: 'forward', app: 'com.tencent.multimsg', meta: { detail: { news: [{ text: '' }], resid: '', uniseq: '', prompt: '', summary: '', source: '' } } }
    }
    for (const item of Array.isArray(data) ? data : [data]) {
      const source = item?.test ? item : item?.message
      if (source?.test && Array.isArray(source.message)) {
        result.message.push(...source.message)
        continue
      }
      if (source == null) continue
      const { message: content } = await encodeMessage(await source, true)
      if (!content.length) continue
      const author = item.nickname || item.sender?.nickname || this.account.nickname || '匿名消息'
      const user = item.user_id ?? item.sender?.user_id ?? this.id
      result.message.push({
        type: 'node',
        data: { nickname: author, user_id: Number(user) || this.id, time: item.time, content }
      })
    }
    return result
  }

  async recallMsg (msg_id) {
    if (!Array.isArray(msg_id)) return this.api.delete_msg(this.id, msg_id)
    return Promise.all(msg_id.map(id => this.api.delete_msg(this.id, id).catch(error => error)))
  }

  /** 获取禁言列表 */
  async getMuteList (group_id) {
    return await this.api.get_prohibited_member_list(this.id, group_id)
  }

  async toMiaoEvent (data) {
    const api = this.api
    const { post_type, group_id, user_id, message_type, message_id } = data
    const isGroup = post_type === 'message' ? message_type === 'group' : !!group_id
    const replyGroup = isGroup ? group_id : null
    const e = { ...data, self_id: this.id, uin: this.id, adapter: adapterName, bot: this.account }
    if (post_type === 'message') {
      const result = await this.getMessage(data.message ?? data.raw_message, replyGroup)
      e.message = result.message
      e.seq = data.message_seq ?? data.seq ?? message_id
      e.raw_message = result.raw_message
      e.log_message = result.log_message
      e.toString = () => result.ToString
      if (result.file) e.file = result.file
      if (result.source) {
        e.source = result.source
        e.getReply = async () => result.source
      }
      const sender = e.sender ??= {}
      if (isGroup) {
        e.member = this.pickMember(group_id, user_id, sender)
        e.member.mute = time => api.set_group_ban(this.id, group_id, user_id, time)
        e.group = this.pickGroup(group_id)
      } else {
        e.friend = this.pickFriend(user_id)
      }
      if (e.log_message) common.info(this.id, replyGroup ? '收到群消息' : '收到好友消息', e.log_message.slice(0, 300))
      common.recvMsg(this.id, adapterName).catch(() => {})
    } else if (post_type === 'notice') {
      if (e.sub_type === 'poke') {
        e.action = e.poke_detail?.action || '戳一戳'
        e.raw_message = [e.operator_id, e.action, e.target_id].join(' ')
      }
      if (group_id) {
        e.group = this.pickGroup(group_id)
        e.member = this.pickMember(group_id, user_id)
        e.nickname = e.member.nickname ?? e.nickname
      } else {
        e.friend = this.pickFriend(user_id)
      }
    } else if (post_type === 'request') {
      const cached = this.account.fl.get(user_id)
      const user = cached?.nickname ? cached : (user_id && await api.get_stranger_info(this.id, user_id).catch(() => null))
      e.nickname ??= user?.nickname
      e.group_name ??= this.account.gl.get(group_id)?.group_name
      e.approve = async (approve = true, text = '') => {
        if (!e.flag || !this.active) return false
        if (e.request_type === 'group') return this.account.setGroupAddRequest(e.flag, approve, text, e.sub_type)
        if (e.request_type === 'friend') return this.account.setFriendAddRequest(e.flag, approve, text)
        return false
      }
    }
    e.recall = () => this.recallMsg(message_id)
    e.reply = (msg, quote) => this.sendReplyMsg(e, replyGroup, user_id, msg, quote)
    e.getAvatarUrl = (size = 0) => 'https://q1.qlogo.cn/g?b=qq&s=' + size + '&nk=' + user_id
    return e
  }

  async normalizeMessages (list, groupId, reply = false) {
    if (!Array.isArray(list)) return []
    return Promise.all(list.map(async item => {
      const msg = item.type === 'node' ? (item.data ?? item) : item
      const value = msg.message ?? msg.content
      if (value == null) return msg
      const parsed = await this.getMessage(value, groupId, reply)
      return {
        ...msg,
        ...parsed,
        seq: msg.message_seq ?? msg.seq ?? msg.message_id,
        user_id: msg.user_id ?? msg.sender?.user_id ?? msg.uin,
        group_name: msg.group_name ?? this.account.gl.get(groupId)?.group_name,
        atme: parsed.message.some(part => part.type === 'at' && part.qq === this.id)
      }
    }))
  }

  async getMsg (id) {
    const value = await this.api.get_msg(this.id, id)
    if (!value || typeof value !== 'object') return null
    const [result] = await this.normalizeMessages([value], value.group_id)
    return result
  }

  async getForwardMsg (id) {
    const result = await this.api.get_forward_msg(this.id, id)
    return this.normalizeMessages(result?.messages ?? result?.message ?? result)
  }

  async source (segment) {
    const id = segment.data?.id
    if (id == null || id === '') return false
    try {
      return await this.getMsg(id)
    } catch {
      return false
    }
  }

  async getMessage (msg, group_id, reply = true) {
    let file
    let source
    let message = []
    let ToString = []
    let log_message = []
    let raw_message = []

    for (const i of parseSegments(msg)) {
      switch (i.type) {
        /** AT 某人 */
        case 'at':
          message.push({ type: 'at', qq: i.data.qq === 'all' ? 'all' : Number(i.data.qq) })
          try {
            let qq = i.data.qq === 'all' ? '全体成员' : Number(i.data.qq)
            ToString.push(`{at:${qq}}`)
            let groupMemberList = this.account.gml.get(group_id)?.get(qq)
            let at = groupMemberList?.card || groupMemberList?.nickname || qq
            raw_message.push(`@${at}`)
            log_message.push(at == qq ? `@${qq}` : `<@${at}:${qq}>`)
          } catch (err) {
            raw_message.push(`@${i.data.qq}`)
            log_message.push(`@${i.data.qq}`)
          }
          break
        case 'text':
          message.push({ type: 'text', text: String(i.data.text ?? '') })
          raw_message.push(i.data.text)
          log_message.push(i.data.text)
          ToString.push(i.data.text)
          break
        /** 表情 */
        case 'face':
          message.push({ type: 'face', ...i.data })
          raw_message.push(`[${faceMap[Number(i.data.id)] || '动画表情'}]`)
          log_message.push(`<${faceMap[Number(i.data.id)] || `动画表情:${i.data.id}`}>`)
          ToString.push(`{face:${i.data.id}}`)
          break
        /** 回复 */
        case 'reply':
          if (reply) {
            source = await this.source(i)
            if (source?.user_id && group_id) {
              const qq = Number(source.user_id)
              const text = source.sender?.nickname ?? String(qq)
              message.unshift({ type: 'at', qq, text })
              raw_message.unshift('@' + text)
              log_message.unshift('[回复]')
            }
          }
          break
        /** 图片 */
        case 'image':
          message.push({ ...i.data, type: 'image' })
          raw_message.push('[图片]')
          log_message.push('[图片]')
          ToString.push(`{image:${i.data.file}}`)
          break
        /** 语音 */
        case 'record':
          message.push({ type: 'record', ...i.data })
          raw_message.push('[语音]')
          log_message.push('[语音]')
          ToString.push(`{record:${i.data.file}}`)
          break
        /** 视频 */
        case 'video':
          message.push({ type: 'video', ...i.data })
          raw_message.push('[视频]')
          log_message.push('[视频]')
          ToString.push(`{video:${i.data.file}}`)
          break
        /** 文件 */
        case 'file': {
          const name = i.data.name ?? i.data.file ?? i.data.file_name
          const fid = i.data.file_id ?? i.data.id ?? i.data.fid
          file = { ...i.data, name, fid }
          message.push({ ...file, type: 'file', text: name })
          raw_message.push('[文件：' + (name ?? '') + ']')
          log_message.push('[文件]')
          ToString.push('{file:' + fid + '}')
          break
        }
        case 'forward':
          message.push({ ...i.data, type: 'forward' })
          raw_message.push('[转发消息]')
          log_message.push('[转发消息]')
          ToString.push('{forward:' + i.data.id + '}')
          break
        case 'json':
          message.push({ ...i.data, type: 'json' })
          raw_message.push('[json消息]')
          log_message.push('[json消息]')
          ToString.push(typeof i.data.data === 'string' ? i.data.data : JSON.stringify(i.data.data))
          break
        /** XML消息 */
        case 'xml':
          message.push({ type: 'xml', ...i.data })
          raw_message.push('[xml消息]')
          log_message.push('[xml消息]')
          ToString.push(i.data.data)
          break
        /** 篮球 */
        case 'basketball':
          message.push({ type: 'basketball', ...i.data })
          raw_message.push('[篮球]')
          log_message.push(`<篮球:${i.data.id}>`)
          ToString.push(`{basketball:${i.data.id}}`)
          break
        /** 新猜拳 */
        case 'new_rps':
          message.push({ type: 'new_rps', ...i.data })
          raw_message.push('[猜拳]')
          log_message.push(`<猜拳:${i.data.id}>`)
          ToString.push(`{new_rps:${i.data.id}}`)
          break
        /** 新骰子 */
        case 'new_dice':
          message.push({ type: 'new_dice', ...i.data })
          raw_message.push('[骰子]')
          log_message.push(`<骰子:${i.data.id}>`)
          ToString.push(`{new_dice:${i.data.id}}`)
          break
        /** 骰子 (NTQQ废弃) */
        case 'dice':
          message.push({ type: 'dice', ...i.data })
          raw_message.push('[骰子]')
          log_message.push(`<骰子:${i.data.id}>`)
          ToString.push(`{dice:${i.data}}`)
          break
        /** 剪刀石头布 (NTQQ废弃) */
        case 'rps':
          message.push({ type: 'rps', ...i.data })
          raw_message.push('[剪刀石头布]')
          log_message.push(`<剪刀石头布:${i.data.id}>`)
          ToString.push(`{rps:${i.data}}`)
          break
        /** 戳一戳 */
        case 'poke':
          message.push({ type: 'poke', ...i.data })
          raw_message.push(`[${pokeMap[Number(i.data.id)]}]`)
          log_message.push(`<${pokeMap[Number(i.data.id)]}>`)
          ToString.push(`{poke:${i.data.id}}`)
          break
        /** 戳一戳(双击头像) */
        case 'touch':
          message.push({ type: 'touch', ...i.data })
          raw_message.push('[双击头像]')
          log_message.push(`<<双击头像:${i.data.id}>`)
          ToString.push(`{touch:${i.data.id}}`)
          break
        /** 音乐 */
        case 'music':
          message.push({ type: 'music', ...i.data })
          raw_message.push('[音乐]')
          log_message.push(`<音乐:${i.data.id}>`)
          ToString.push(`{music:${i.data.id}}`)
          break
        /** 音乐(自定义) */
        case 'custom':
          message.push({ type: 'custom', ...i.data })
          raw_message.push('[自定义音乐]')
          log_message.push('[自定义音乐]')
          ToString.push(`{custom:${i.data.url}}`)
          break
        /** 天气 */
        case 'weather':
          message.push({ type: 'weather', ...i.data })
          raw_message.push('[天气]')
          log_message.push(`<天气:${i.data.city}>`)
          ToString.push(`{weather:${i.data.city}}`)
          break
        /** 位置 */
        case 'location':
          message.push({ type: 'location', ...i.data })
          raw_message.push('[位置分享]')
          log_message.push(`<位置分享:${i.data.lat}-${i.data.lon}>`)
          ToString.push(`{location:${i.data.lat}-${i.data.lon}}`)
          break
        /** 链接分享 */
        case 'share':
          message.push({ type: 'share', ...i.data })
          raw_message.push('[链接分享]')
          log_message.push('[链接分享]')
          ToString.push(`{share:${i.data.url}}`)
          break
        /** 礼物 */
        case 'gift':
          message.push({ type: 'gift', ...i.data })
          raw_message.push('[礼物]')
          log_message.push(`<礼物:${i.data.id}>`)
          ToString.push(`{gift:${i.data.id}}`)
          break
        default:
          message.push({ ...i.data, type: i.type })
          raw_message.push('[' + i.type + ']')
          log_message.push('[' + i.type + ']')
          ToString.push('{' + i.type + '}')
          break
      }
    }

    ToString = ToString.join('').trim()
    raw_message = raw_message.join('').trim()
    log_message = log_message.join(' ').trim()
    return { message, ToString, raw_message, log_message, source, file }
  }

  getOneBotv11 (data) {
    return encodeMessage(data)
  }

  sendReplyMsg (event, group_id, user_id, msg, quote) {
    return this.sendMessage(group_id, user_id, msg, quote ? event.message_id : null)
  }

  sendFriendMsg (user_id, msg) {
    return this.sendMessage(null, user_id, msg)
  }

  sendGroupMsg (group_id, msg) {
    return this.sendMessage(group_id, null, msg)
  }

  rememberSent (response) {
    const value = response?.message_id
    for (const id of Array.isArray(value) ? value : [value]) {
      if (id != null) remember(this.sent, String(id), 60000)
    }
    return response
  }

  async sendMessage (gid, uid, input, quote) {
    const api = this.api
    const { message, raw_message, nodes, node, files } = await this.getOneBotv11(await input)
    if (!this.active) throw new Error('OneBot 连接已失效')
    const receipts = []
    const send = async (segments, log, forward) => {
      const result = gid
        ? await api.send_group_msg(this.id, gid, segments, log, forward)
        : await api.send_private_msg(this.id, uid, segments, log, forward)
      receipts.push(this.rememberSent(result))
    }
    if (nodes.length) await send(nodes, '[合并转发]', node)
    for (const file of files) {
      const receipt = gid
        ? await this.upload_group_file(gid, file.file, file.name)
        : await this.upload_private_file(uid, file.file, file.name)
      receipts.push(this.rememberSent(receipt))
    }
    if (message.length) {
      if (quote != null) message.unshift({ type: 'reply', data: { id: String(quote) } })
      await send(message, raw_message)
    }
    if (!receipts.length) return false
    if (receipts.length === 1) return receipts[0] ?? { data: null }
    const ids = receipts.flatMap(item => item?.message_id ?? [])
    return { data: receipts, message_id: ids.length ? ids : undefined }
  }

  async sendApi (action, params) {
    if (!this.active) throw new Error('OneBot 连接不可用')
    const result = await this.rpc.request(action, params)
    if (/^(send_(?:private_|group_)?(?:forward_)?msg|upload_(?:group|private)_file)$/.test(action)) {
      this.rememberSent(result.data)
    }
    return result
  }
}

const OneBotv11WS = new WebSocketServer({ noServer: true })
OneBotv11WS.on('connection', (bot, request) => new OneBotv11(bot, request))
OneBotv11WS.on('error', error => common.error('OneBot', error.name))

export default OneBotv11
export { OneBotv11WS }

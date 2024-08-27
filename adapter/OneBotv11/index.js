import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'
import { WebSocketServer } from 'ws'
import common from '../../lib/common/common.js'
import { faceMap, pokeMap } from '../../model/shamrock/face.js'
import api from './api.js'

class OneBotv11Core {
  constructor (bot, request) {
    /** 存一下 */
    bot.request = request
    /** 机器人QQ号 */
    this.id = Number(request.headers['x-self-id'])
    /** ws */
    this.bot = bot
    /** 监听事件 */
    this.bot.on('message', (data) => this.event(data))
    /** 监听连接关闭事件 */
    bot.on('close', () => logger.warn(`[Lain-plugin] [OneBotv11] QQ ${this.id} 连接已断开`))
  }

  /** 收到请求 */
  async event (data) {
    /** 解析得到的JSON */
    data = JSON.parse(data)
    /** debug日志 */
    common.debug(this.id, '[ws] received -> ', JSON.stringify(data))
    /** 带echo事件为主动请求得到的响应，另外保存 */
    if (data?.echo) {
      lain.echo[data.echo] = data
      return true
    }
    try {
      /** 处理事件 */
      this[data?.post_type](data)
    } catch (error) {
      /** 处理错误打印日志 */
      logger.error('[OneBotv11]事件处理错误', error)
      logger.mark('[OneBotv11]事件处理错误', data)
    }
  }

  /** 元事件 */
  async meta_event (data) {
    switch (data.meta_event_type) {
      /** 生命周期 */
      case 'lifecycle':
        this.LoadBot()
        common.info('Lain-plugin', `[OneBotv11] QQ ${this.id} 建立连接成功，正在加载资源中`)
        break
      /** 心跳 */
      case 'heartbeat':
        common.debug('Lain-plugin', `[OneBotv11] QQ ${this.id} 收到心跳：${JSON.stringify(data.status, null, 2)}`)
        break
      default:
        logger.error(`[OneBotv11][未知事件] ${JSON.stringify(data)}`)
        break
    }
  }

  /** 消息事件 */
  async message (data) {
    /** 转置消息后给喵崽 */
    await Bot.emit('message', await this.ICQQEvent(data))
  }

  /** 自身消息事件 */
  async message_sent (data) {
    data.post_type = 'message'
    /** 屏蔽由喵崽处理过后发送后的消息 */
    await common.sleep(1500)
    if (await redis.get(`OneBotv11:${this.id}:${data.message_id}`)) return
    /** 转置消息后给喵崽 */
    await Bot.emit('message', await this.ICQQEvent(data))
  }

  /** 通知事件 */
  async notice (data) {
    /** 啊啊啊，逼死强迫症 */
    data.post_type = 'notice';
    (async () => {
      if (['group_increase', 'group_decrease', 'group_admin'].includes(data.notice_type)) {
        // 加载或刷新该群的信息
        let group = await api.get_group_info(this.id, data.group_id, true)
        if (group?.group_id) {
          Bot.gl.set(data.group_id, group)
          Bot[this.id].gl.set(data.group_id, group)
          // 加载或刷新该群的群成员列表
          this.loadGroupMemberList(data.group_id)
        }
      }
    })().catch(common.error)
    switch (data.notice_type) {
      case 'group_msg_emoji_like':
        data.notice_type = 'group'
        data.sub_type = "msg_emoji_like"
        common.info(this.id, `群消息回应：[${data.group_id}]${data.user_id} 对消息 ${data.message_id} 点了 ${data.likes[0].count} 个 <${faceMap[Number(data.likes[0].emoji_id)]}>`)
        break
      case 'essence':
        data.notice_type = 'group'
        data.set = data.sub_type === 'add'
        data.sub_type = "essence"
        data.user_id = data.user_id || data.sender_id || data.self_id
        common.info(this.id, `群精华设置：[${data.group_id}]${data.user_id} 的消息 ${data.message_id} 被设为精华`)
        break
      case 'group_recall':
        try {
          let gl = Bot[this.id].gl.get(data.group_id)
          data = { ...data, ...gl }
        } catch { }
        if (data.operator_id === data.user_id) {
          common.info(this.id, `群消息撤回：[${data.group_id}，${data.user_id}] ${data.message_id}`)
        } else {
          common.info(this.id, `群消息撤回：[${data.group_id}]${data.operator_id} 撤回 ${data.user_id}的消息 ${data.message_id} `)
        }
        break
      case 'group_increase': {
        data.notice_type = 'group'
        let subType = data.sub_type
        data.sub_type = 'increase'
        // data.user_id = data.target_id
        if (this.id === data.user_id) {
          common.info(this.id, `机器人加入群聊：[${data.group_id}}]`)
        } else {
          switch (subType) {
            case 'invite': {
              common.info(this.id, `[${data.operator_id}]邀请[${data.user_id}]加入了群聊[${data.group_id}] `)
              break
            }
            default: {
              common.info(this.id, `新人${data.user_id}加入群聊[${data.group_id}] `)
            }
          }
        }
        break
        // return await Bot.emit('notice.group', await this.ICQQEvent(data))
      }
      case 'group_decrease': {
        data.notice_type = 'group'
        data.sub_type = 'decrease'
        // data.user_id = data.target_id
        if (this.id === data.user_id) {
          common.info(this.id, data.operator_id != data.user_id
            ? `机器人被[${data.operator_id}]踢出群聊：[${data.group_id}}]`
            : `机器人退出群聊：[${data.group_id}}]`)
          // 移除该群的信息
          Bot.gl.delete(data.group_id)
          Bot[this.id].gl.delete(data.group_id)
          Bot[this.id].gml.delete(data.group_id)
        } else {
          common.info(this.id, data.operator_id != data.user_id
            ? `成员[${data.user_id}]被[${data.operator_id}]踢出群聊：[${data.group_id}}]`
            : `成员[${data.user_id}]退出群聊[${data.group_id}}]`)
        }
        break
        // return await Bot.emit('notice.group', await this.ICQQEvent(data))
      }
      case 'group_admin': {
        data.notice_type = 'group'
        data.set = data.sub_type === 'set'
        data.sub_type = 'admin'
        // data.user_id = data.target_id
        if (this.id === data.user_id) {
          let gml = await Bot[this.id].gml.get(data.group_id)
          gml[this.id] = { ...gml[this.id] }
          if (data.set) {
            gml[this.id].role = 'admin'
            common.info(this.id, `机器人[${this.id}]在群[${data.group_id}]被设置为管理员`)
          } else {
            gml[this.id].role = 'member'
            common.info(this.id, `机器人[${this.id}]在群[${data.group_id}]被取消管理员`)
          }
          Bot[this.id].gml.set(data.group_id, { ...gml })
        } else {
          let gml = await Bot[this.id].gml.get(data.group_id)
          gml[data.target_id] = { ...gml[data.target_id] }
          if (data.set) {
            gml[data.target_id].role = 'admin'
            common.info(this.id, `成员[${data.target_id}]在群[${data.group_id}]被设置为管理员`)
          } else {
            gml[data.target_id].role = 'member'
            common.info(this.id, `成员[${data.target_id}]在群[${data.group_id}]被取消管理员`)
          }
          Bot[this.id].gml.set(data.group_id, { ...gml })
        }
        break
        // return await Bot.emit('notice.group', await this.ICQQEvent(data))
      }
      case 'group_ban': {
        data.notice_type = 'group'
        if (data.sub_type === 'lift_ban') {
          data.sub_type = 'ban'
          data.duration = 0
        } else {
          data.sub_type = 'ban'
        }
        if (this.id === data.user_id) {
          common.info(this.id, data.duration === 0
            ? `机器人[${this.id}]在群[${data.group_id}]被解除禁言`
            : `机器人[${this.id}]在群[${data.group_id}]被禁言${data.duration}秒`)
        } else if (data.user_id === 0) {
          common.info(this.id, data.duration === 0
            ? `群[${data.group_id}]被[${data.operator_id}]解除了全体禁言`
            : `群[${data.group_id}]被[${data.operator_id}]开启了全体禁言`)
        } else {
          common.info(this.id, data.duration === 0
            ? `成员[${data.user_id}]在群[${data.group_id}]被解除禁言`
            : `成员[${data.user_id}]在群[${data.group_id}]被禁言${data.duration}秒`)
        }
        // 异步加载或刷新该群的群成员列表以更新禁言时长
        this.loadGroupMemberList(data.group_id)
        break
        //return await Bot.emit('notice.group', await this.ICQQEvent(data))
      }
      case 'notify':
        switch (data.sub_type) {
          case 'poke': {
            let action = data.poke_detail?.action ?? data.raw_info[2]?.txt ?? (data.raw_info[1]?.type == 'img' ? '特效' : null) ?? '戳了戳'
            let suffix = data.poke_detail?.suffix ?? data.raw_info[4]?.txt ?? data.raw_info[3]?.txt ?? ''
            common.info(this.id, `[${data.user_id}]${action}[${data.target_id}]${suffix}`)
            break
          }
          case 'title': {
            common.info(this.id, `群[${data.group_id}]成员[${data.user_id}]获得头衔[${data.title}]`)
            let gml = Bot[this.id].gml.get(data.group_id)
            let user = gml.get(data.user_id)
            user.title = data.title
            gml.set(data.user_id, user)
            Bot[this.id].gml.set(data.group_id, gml)
            break
          }
          default:
        }
        // const time = Date.now()
        // if (time - pokeCD < 1500) return false
        // pokeCD = time
        break
      case 'friend_add':
        // 暂未实现
        break
      case 'essence': {
        // todo
        common.info(this.id, `群[${data.group_id}]成员[${data.sender_id}]的消息[${data.message_id}]被[${data.operator_id}]${data.sub_type === 'add' ? '设为' : '移除'}精华`)
        break
      }
      case 'group_card': {
        data.notice_type = 'group'
        data.sub_type = 'card'
        common.info(this.id, `群[${data.group_id}]成员[${data.user_id}]群名片变成为${data.card_new}`)
        let gml = Bot[this.id].gml.get(data.group_id)
        let user = gml.get(data.user_id)
        user.card = data.card_new
        gml.set(data.user_id, user)
        Bot[this.id].gml.set(data.group_id, gml)
        break
        // return await Bot.emit('notice.group', await this.ICQQEvent(data))
      }
      case 'friend_recall':
        data.sub_type = 'recall'
        data.notice_type = 'friend'
        try {
          let fl = Bot[this.id].fl.get(data.user_id)
          data = { ...data, ...fl }
        } catch { }

        common.info(this.id, `好友消息撤回：[${data.remark || data.nickname}(${data.user_id})] ${data.message_id}`)
        break
        // return await Bot.emit('notice.friend', await this.ICQQEvent(data))
      case 'group_upload': {
        data.notice_type = 'group'
        data.sub_type = 'upload'
        common.info(this.id, `群[${data.group_id}]成员[${data.user_id}]上传了文件`)
        break
      }
      default:
    }
    return await Bot.emit('notice', await this.ICQQEvent(data))
  }

  /** 请求事件 */
  async request (data) {
    data.post_type = 'request'
    switch (data.request_type) {
      case 'group': {
        data.tips = data.comment
        try {
          let gl = Bot[this.id].gl.get(data.group_id)
          let fl = await Bot[this.id].api.get_stranger_info(Number(data.user_id))
          data = { ...data, ...gl, ...fl }
          data.group_id = Number(data.group_id)
          data.user_id = Number(data.user_id)
        } catch { }
        if (data.sub_type === 'add') {
          common.info(this.id, `[${data.user_id}]申请入群[${data.group_id}]: ${data.tips}`)
        } else {
          // invite
          common.info(this.id, `[${data.user_id}]邀请机器人入群[${data.group_id}]: ${data.tips || '未附言'}`)
        }
        break
      }
      case 'friend': {
        data.sub_type = 'add'
        common.info(this.id, `[${data.user_id}]申请加机器人[${this.id}]好友: ${data.comment}`)
        break
      }
    }
    data.post_type = 'request'
    switch (data.request_type) {
      case 'group': {
        data.tips = data.comment
        try {
          let gl = Bot[this.id].gl.get(data.group_id)
          let fl = await Bot[this.id].api.get_stranger_info(Number(data.user_id))
          data = { ...data, ...gl, ...fl }
          data.group_id = Number(data.group_id)
          data.user_id = Number(data.user_id)
        } catch { }
        if (data.sub_type === 'add') {
          common.info(this.id, `[${data.user_id}]申请入群[${data.group_id}]: ${data.tips}`)
        } else {
          // invite
          common.info(this.id, `[${data.user_id}]邀请机器人入群[${data.group_id}]: ${data.tips || '未附言'}`)
        }
        break
      }
      case 'friend': {
        data.sub_type = 'add'
        try {
          let fl = await Bot[this.id].api.get_stranger_info(Number(data.user_id))
          data = { ...data, ...fl }
          data.user_id = Number(data.user_id)
        } catch { }
        common.info(this.id, `[${data.user_id}]申请加机器人[${this.id}]好友: ${data.comment}`)
        break
      }
    }
    return await Bot.emit('request', await this.ICQQEvent(data))
  }

  /** 注册Bot */
  async LoadBot () {
    /** 构建基本参数 */
    Bot[this.id] = {
      ws: this.bot,
      bkn: 0,
      fl: new Map(),
      gl: new Map(),
      tl: new Map(),
      gml: new Map(),
      guilds: new Map(),
      recallMsgs: new Map(),
      adapter: 'OneBotv11',
      uin: this.id,
      tiny_id: String(this.id),
      avatar: `https://q1.qlogo.cn/g?b=qq&s=0&nk=${this.id}`,
      sendApi: async (action, params) => await this.sendApi(action, params),
      pickMember: (group_id, user_id) => this.pickMember(group_id, user_id),
      pickUser: (user_id) => this.pickFriend(Number(user_id)),
      pickFriend: (user_id) => this.pickFriend(Number(user_id)),
      pickGroup: (group_id) => this.pickGroup(Number(group_id)),
      setEssenceMessage: async (msg_id) => await this.setEssenceMessage(msg_id),
      sendPrivateMsg: async (user_id, msg) => await this.sendFriendMsg(Number(user_id), msg),
      getGroupMemberInfo: async (group_id, user_id, no_cache) => await this.getGroupMemberInfo(Number(group_id), Number(user_id), no_cache),
      removeEssenceMessage: async (msg_id) => await this.removeEssenceMessage(msg_id),
      makeForwardMsg: async (message) => await this.makeForwardMsg(message),
      getMsg: (msg_id) => this.getMSG(msg_id),
      setMsgEmojiLike: (msg_id, emoji_id) => this.setMsgEmojiLike(msg_id, emoji_id),
      quit: (group_id) => this.quit(group_id),
      getFriendMap: () => Bot[this.id].fl,
      getGroupList: () => Bot[this.id].gl,
      getGuildList: () => Bot[this.id].tl,
      getMuteList: async (group_id) => await this.getMuteList(group_id),
      getChannelList: async (guild_id) => this.getChannelList(guild_id),
      _loadGroup: this.loadGroup,
      _loadGroupMemberList: this.loadGroupMemberList,
      _loadFriendList: this.loadFriendList,
      _loadAll: this.LoadAll,
      readMsg: async () => common.recvMsg(this.id, 'OneBotv11', true),
      MsgTotal: async (type) => common.MsgTotal(this.id, 'OneBotv11', type, true),
      setAvatar: async (imgPath) => await this.setAvatar(String(imgPath)),
      setNickname: async (name) => await this.setQQProfile(name),
      setGender: async (gender) => await this.setQQProfile({sex: gender}),
      setSignature: async (signature) => await this.setQQProfile({personal_note: signature}),
      api: new Proxy(api, {
        get: (target, prop) => {
          try {
            if (typeof target[prop] === 'function') {
              return (...args) => target[prop](this.id, ...args)
            } else {
              return target[prop]
            }
          } catch (error) {
            logger.error(error)
          }
        }
      })
    }

    const version_info = await api.SendApi(this.id, 'get_version_info', {})
    /** 获取版本信息 */
    this.version = version_info

    Bot[this.id].stat = { start_time: Date.now() / 1000, recv_msg_cnt: 0 }
    Bot[this.id].version = { id: 'QQ', name: version_info.app_name, version: version_info.app_version }

    /** 重启 */
    await common.init('Lain:restart:OneBotv11')
    /** 保存uin */
    if (!Bot.adapter.includes(this.id)) Bot.adapter.push(this.id)
    /** 加载缓存资源 */
    this.LoadAll()
  }

  /** 加载缓存资源 */
  async LoadAll () {
    /** 获取bot自身信息 */
    const info = await api.get_login_info(this.id)
    Bot[this.id].nickname = info?.nickname || ''
    this.nickname = info?.nickname || ''
    let _this = this
    await Promise.all([
      // 加载群信息
      (async () => {
        // 加载群列表
        let groupList = await _this.loadGroup()
        // 加载群员
        await Promise.all(groupList.map(async (group, index) => {
          await common.sleep(50 * Math.floor(index / 10))
          await _this.loadGroupMemberList(group.group_id)
        }))
      })(),
      // 加载好友信息
      _this.loadFriendList()
    ])

    /** 获取bkn */
    try {
      let { cookies } = await api.get_cookies(this.id, "qun.qq.com")
      if (cookies) {
        let match = cookies.match(/skey=([^;]+)/)
        if (match) {
          let skey = match[1]
          let n = 5381
          for (let e = skey || '', r = 0, o = e.length; r < o; ++r) {
            n += (n << 5) + e.charAt(r).charCodeAt(0)
          }
          Bot[this.id].bkn = 2147483647 & n
        }
      }
    } catch (err) {
      common.warn(this.id, `OneBotv11获取bkn失败：${error}`)
    }

    /** 获取cookies */
    Bot[this.id].cookies = {}
    let domains = ['aq.qq.com', 'buluo.qq.com', 'connect.qq.com', 'docs.qq.com', 'game.qq.com', 'gamecenter.qq.com', 'haoma.qq.com', 'id.qq.com', 'kg.qq.com', 'mail.qq.com', 'mma.qq.com', 'office.qq.com', 'openmobile.qq.com', 'qqweb.qq.com', 'qun.qq.com', 'qzone.qq.com', 'ti.qq.com', 'v.qq.com', 'vip.qq.com', 'y.qq.com', '']
    for (let domain of domains) {
      api.get_cookies(this.id, domain).then(ck => {
        ck = ck?.cookies
        if (ck) {
          try {
            // 适配椰奶逆天的ck转JSON方法
            ck = ck.trim().replace(/\w+=;/g, '').replace(/\w+=$/g, '')
          } catch (err) { }
        }
        Bot[this.id].cookies[domain] = ck
      }).catch(error => {
        common.debug(this.id, `${domain} 获取cookie失败：${error}`)
      })
    }

    const log = `OneBotv11加载资源成功：加载了${Bot[this.id].fl.size}个好友，${Bot[this.id].gl.size}个群。`
    common.info(this.id, log)
    return log
  }

/** 设置个人资料 */
  async setQQProfile ({nickname = this.nickname, personal_note, sex} = {}) {
    common.mark("参数：", nickname, personal_note, sex)
    return await api.set_qq_profile(this.id, nickname, personal_note, sex)
  }

  /** 设置头像 */
  async setAvatar (imgPath, groupId) {
    if (groupId) {
      return await api.set_group_portrait(this.id, groupId, imgPath)
    } else {
      return await api.set_qq_avatar(this.id, imgPath)
    }
  }

  /** 群列表 */
  async loadGroup (id = this.id) {
    let groupList
    for (let retries = 0; retries < 5; retries++) {
      groupList = await api.get_group_list(id)
      if (!(groupList && Array.isArray(groupList))) {
        common.error(this.id, `OneBotv11群列表获取失败，正在重试：${retries + 1}`)
      }
      await common.sleep(50)
    }

    if (groupList && typeof groupList === 'object') {
      for (const i of groupList) {
        i.uin = this.id
        /** 给锅巴用 */
        Bot.gl.set(i.group_id, i)
        /** 自身参数 */
        Bot[id].gl.set(i.group_id, i)
      }
    }
    common.debug(id, '加载群列表完成')
    return groupList
  }

  /** 获取群成员，缓存到gml中 */
  async loadGroupMemberList (groupId, id = this.id) {
    try {
      let gml = new Map()
      let memberList = await api.get_group_member_list(id, groupId)
      for (const user of memberList) {
        user.card = user.card
        user.uin = this.id
        gml.set(user.user_id, user)
      }
      Bot.gml.set(groupId, gml)
      Bot[id].gml.set(groupId, gml)
      common.debug(id, `加载[${groupId}]群成员完成`)
    } catch (error) { }
  }

  /** 好友列表 */
  async loadFriendList (id = this.id) {
    let friendList
    for (let retries = 0; retries < 5; retries++) {
      friendList = await api.get_friend_list(id)
      if (!(friendList && Array.isArray(friendList))) {
        common.error(this.id, `OneBotv11好友列表获取失败，正在重试：${retries + 1}`)
      }
      await common.sleep(50)
    }

    /** 好友列表获取失败 */
    if (!friendList || !(typeof friendList === 'object')) {
      common.error(this.id, 'OneBotv11好友列表获取失败次数过多，已停止重试')
    }

    if (friendList && typeof friendList === 'object') {
      for (let i of friendList) {
        i.nickname = i.nickname || i.user_displayname || i.remark
        i.uin = this.id
        /** 给锅巴用 */
        Bot.fl.set(i.user_id, i)
        /** 自身参数 */
        Bot[id].fl.set(i.user_id, i)
      }
    }
    common.debug(id, '加载好友列表完成')
  }

  /** 群对象 */
  pickGroup (group_id) {
    const name = Bot[this.id].gl.get(group_id)?.group_name || group_id
    const is_admin = (Bot[this.id].gml.get(group_id)?.[this.id]?.role || Bot[this.id].gml.get(group_id)?.get(this.id)?.role) === 'admin'
    const is_owner = (Bot[this.id].gml.get(group_id)?.[this.id]?.role || Bot[this.id].gml.get(group_id)?.get(this.id)?.role) === 'owner'
    return {
      name,
      is_admin: is_owner || is_admin,
      is_owner,
      /** 发送消息 */
      sendMsg: async (msg) => await this.sendGroupMsg(group_id, msg),
      /** 撤回消息 */
      recallMsg: async (msg_id) => await this.recallMsg(msg_id),
      /** 制作转发 */
      makeForwardMsg: async (message) => await this.makeForwardMsg(message),
      /** 戳一戳 */
      pokeMember: async (operator_id) => await api.group_touch(this.id, group_id, operator_id),
      /** 禁言 */
      muteMember: async (user_id, time) => await api.set_group_ban(this.id, group_id, Number(user_id), Number(time)),
      /** 全体禁言 */
      muteAll: async (type) => await api.set_group_whole_ban(this.id, group_id, type),
      /** 设置群名称 */
      setName: async (name) => await api.set_group_name(this.id, group_id, name),
      /** 退群 */
      quit: async () => await api.set_group_leave(this.id, group_id),
      /** 设置管理 */
      setAdmin: async (qq, type) => await api.set_group_admin(this.id, group_id, qq, type),
      /** 踢 */
      kickMember: async (qq, reject_add_request = false) => await api.set_group_kick(this.id, group_id, qq, reject_add_request),
      /** 头衔 **/
      setTitle: async (qq, title, duration) => await api.set_group_special_title(this.id, group_id, qq, title),
      /** 修改群名片 **/
      setCard: async (qq, card) => await api.set_group_card(this.id, group_id, qq, card),
      pickMember: (id) => this.pickMember(group_id, id),
      /** 获取群成员列表 */
      getMemberMap: async () => await this.getMemberMap(group_id),
      /** 设置精华 */
      setEssenceMessage: async (msg_id) => await this.setEssenceMessage(msg_id),
      /** 移除群精华消息 **/
      removeEssenceMessage: async (msg_id) => await this.removeEssenceMessage(msg_id),
      /** 上传群文件 */
      sendFile: async (filePath) => await this.upload_group_file(group_id, filePath),
      /** 打卡 */
      sign: async () => await api.send_group_sign(this.id, group_id),
      /** 音乐分享 */
      shareMusic: async (platform, id) => await this.shareMusic(group_id, platform, id),
      /** 获取文件下载地址 */
      getFileUrl: async (fid) => await this.getFileUrl(fid),
      /** 设置群头像 */
      setAvatar: async (imgPath) => await this.setAvatar(String(imgPath), group_id),
      /**
       * 获取聊天历史记录
       * @param msg_id 起始消息的message_id（默认为0，表示从最后一条发言往前）
       * @param num 数量
       * @param reply 是否展开回复引用的消息(source)（实测数量大的时候耗时且可能出错）
       * @return {Promise<Awaited<unknown>[]>}
       */
      getChatHistory: async (msg_id, num, reply) => {
        let { messages } = await api.get_group_msg_history(this.id, group_id, num, msg_id)
        if (!messages) {
          logger.warn('获取历史消息失败')
          return []
        }
        let group = Bot[this.id].gl.get(group_id)
        messages = messages.map(async m => {
          m.group_name = group?.group_name || group_id
          m.atme = !!m.message.find(msg => msg.type === 'at' && msg.data?.qq == this.id)
          let result = await this.getMessage(m.message, null, reply)
          m = Object.assign(m, result)
          return m
        })
        return Promise.all(messages)
      }
    }
  }

  /** 好友对象 */
  pickFriend (user_id) {
    return {
      thumbUp: async (times) => await this.thumbUp(user_id, times),
      sendMsg: async (msg) => await this.sendFriendMsg(user_id, msg, false),
      recallMsg: async (msg_id) => await this.recallMsg(msg_id),
      makeForwardMsg: async (message) => await this.makeForwardMsg(message),
      getAvatarUrl: (size = 0) => `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${user_id}`,
      sendFile: async (filePath) => await this.upload_private_file(user_id, filePath),
      /** 获取文件下载地址 */
      getFileUrl: async (fid) => await this.getFileUrl(fid),
      /**
       * 获取私聊聊天记录
       * @param msg_id 起始消息的message_id（默认为0，表示从最后一条发言往前）
       * @param num 数量
       * @param reply 是否展开回复引用的消息(source)（实测数量大的时候耗时且可能出错）
       * @return {Promise<Awaited<unknown>[]>}
       */
      getChatHistory: async (msg_id, num, reply) => {
        msg_id = Number(msg_id)
        let { messages } = await api.get_history_msg(this.id, 'private', user_id, null, num, msg_id)
        messages = messages.map(async m => {
          let result = await this.getMessage(m.message, null, reply)
          m = Object.assign(m, result)
          return m
        })
        return Promise.all(messages)
      }
    }
  }

   /**
   * 好友点赞
   * @param {number} user_id - 点赞用户
   * @param {number} times - 点赞次数
   * @return {Promise<void>} - 点赞结果
   */
  async thumbUp (user_id, times) {
    return await api.send_like(this.id, user_id, times)
  }

  /** 群员对象 */
  pickMember (group_id, user_id, refresh = false, cb = () => { }) {
    if (!refresh) {
      /** 取缓存！！！别问为什么，因为傻鸟同步 */
      let member = Bot[this.id].gml.get(group_id)?.get(user_id) || {}
      member.info = { ...member }
      member.getAvatarUrl = (size = 0) => `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${user_id}`
      return member
    } else {
      api.get_group_member_info(this.id, group_id, user_id, true).then(res => {
        if (typeof cb === 'function') {
          cb(res)
        }
      })
      return {}
    }
  }

  /** 群成员列表 */
  async getMemberMap (group_id) {
    let group_Member = Bot[this.id].gml.get(group_id)
    if (group_Member && Object.keys(group_Member) > 0) return group_Member
    group_Member = new Map()
    let member_list = await api.get_group_member_list(this.id, group_id)
    member_list.forEach(user => {
      group_Member.set(user.user_id, user)
    })
    return group_Member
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

  /** 上传群文件 */
  async upload_group_file (group_id, filePath) {
    if (!fs.existsSync(filePath)) return true
    /** 先传到shamrock... */
    const base64 = 'base64://' + fs.readFileSync(filePath).toString('base64')
    const { file } = await api.download_file(this.id, base64)
    const name = path.basename(filePath) || Date.now() + path.extname(filePath)
    return await api.upload_group_file(this.id, group_id, file, name)
  }

  /** 上传好友文件 */
  async upload_private_file (user_id, filePath) {
    if (!fs.existsSync(filePath)) return true
    /** 先传到shamrock... */
    const base64 = 'base64://' + fs.readFileSync(filePath).toString('base64')
    const { file } = await api.download_file(this.id, base64)
    const name = path.basename(filePath) || Date.now() + path.extname(filePath)
    return await api.upload_private_file(this.id, user_id, file, name)
  }

  /** 获取文件下载链接 */
  async getFileUrl () {
    return logger.warn('暂未实现，请先使用 [e.file]')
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
    let res = await api.set_essence_msg(this.id, msg_id)
    return res?.result?.errorCode === 0 ? '加精成功' : res?.result?.wording
  }

  /** 移除群精华消息 **/
  async removeEssenceMessage (msg_id) {
    let res = await api.delete_essence_msg(this.id, msg_id)
    return res?.result?.errorCode  === 0 ? '移精成功' : res?.result?.wording
  }

  /** 获取群成员信息 */
  async getGroupMemberInfo (group_id, user_id, refresh) {
    /** 被自己坑了 */
    if (user_id == '88888' || user_id == 'stdin') user_id = this.id
    try {
      let member = await api.get_group_member_info(this.id, group_id, user_id, refresh)
      member.card = member.nickname
      return member
    } catch {
      return { card: 'OneBotv11', nickname: 'OneBotv11' }
    }
  }

  /** 退群 */
  async quit (group_id) {
    return await api.set_group_leave(this.id, group_id)
  }

  /** 制作转发消息 */
  async makeForwardMsg (data) {
    if (!Array.isArray(data)) data = [data]
    let makeForwardMsg = {
      /** 标记下，视为转发消息，防止套娃 */
      test: true,
      message: [],
      data: { type: 'test', text: 'forward', app: 'com.tencent.multimsg', meta: { detail: { news: [{ text: '1' }] }, resid: '', uniseq: '', summary: '' } }
    }

    let msg = []
    for (let i in data) {
      /** 该死的套娃，能不能死一死啊... */
      if (typeof data[i] === 'object' && (data[i]?.test || data[i]?.message?.test)) {
        if (data[i]?.message?.test) {
          makeForwardMsg.message.push(...data[i].message.message)
        } else {
          makeForwardMsg.message.push(...data[i].message)
        }
      } else {
        if (!data[i]?.message) continue
        msg.push(data[i].message)
      }
    }

    if (msg.length) {
      for (let i of msg) {
        try {
          const { message: content } = await this.getOneBotv11Core(i)
          if (content[0].type === 'node') {
            makeForwardMsg.message.push(...content)
          } else {
            makeForwardMsg.message.push({ type: 'node', data: {type: 'node', data: { name: this.nickname || 'OneBotv11', uin: String(this.id), content }}})
          }
        } catch (err) {
          common.error(this.id, err)
        }
      }
    }
    return makeForwardMsg
  }

  /** 撤回消息 */
  async recallMsg (msg_id) {
    // 把已撤回的MSGID存起来，椰奶校验撤回成功与否要用到
    Bot[this.id].recallMsgs.set(msg_id, true)
    return await api.delete_msg(this.id, msg_id)
  }

  /** 获取禁言列表 */
  async getMuteList (group_id) {
    return await api.get_prohibited_member_list(this.id, group_id)
  }

  /** 转换消息为ICQQ格式 */
  async ICQQEvent (data) {
    const { post_type, group_id, user_id, message_type, message_id, sender } = data
    /** 初始化e */
    let e = data

    /** 消息事件 */
    const messagePostType = async function () {
      /** 处理message、引用消息、toString、raw_message */
      const { message, ToString, raw_message, log_message, source, file } = await this.getMessage(data.m
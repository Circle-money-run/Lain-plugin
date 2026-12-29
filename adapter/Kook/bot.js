import { bare, key, decode, encode } from './messages.js'

async function forward (bot, message) {
  const { default: Runtime } = await import('../../../../lib/plugins/runtime.js')
  const { default: render } = await import('../../model/tool.js')
  const e = { bot, user_id: bot.uin, adapter: 'Kook' }
  await Runtime.init(e)
  const result = await render(message, e)
  if (result?.file) return segment.image(result.file)
}

async function collect (pages) {
  const rows = []
  for await (const { data } of pages) rows.push(...data.items)
  return rows
}

function userInfo (user) {
  const user_id = key(user.id)
  return { ...user, nickname: user.nickname || user.username, user_id, qq: user_id, sex: 'unknown' }
}

export function createBot (me, API, config, stop, warn, active) {
  const self_id = key(me.id)
  const { apk, version } = Bot.lain.adapter.Kook
  const bot = {
    adapter: 'Kook', uin: self_id, tiny_id: self_id, nickname: me.username || 'KOOK',
    avatar: me.avatar || 'https://img.kookapp.cn/assets/item/resources/logo.png',
    apk, version, bkn: 0, stop, API, sdk: { API, me: { ...me, userId: me.id } },
    stat: { start_time: Date.now() / 1000, recv_msg_cnt: 0, send_msg_cnt: 0, send_img_cnt: 0 },
    fl: new Map(), gl: new Map(), gml: new Map(), guilds: new Map(), roles: new Map(),
    pickGroup, pickMember, pickFriend, pickUser: pickFriend,
    getGroupArray: async () => [...bot.gl.values()],
    getGroupList: async () => [...bot.gl.keys()],
    getGroupMap: async () => bot.gl,
    getUserIntimacy: async id => (await API.intimacy.get(bare(id))).data,
    readMsg: async () => (await globalThis.redis?.get(`lain:recvMsg:Kook:${self_id}`)) || 0,
    MsgTotal: async (type = 'text') => (await globalThis.redis?.get(`lain:sendMsg:Kook:${self_id}:${type}`)) || 0
  }
  async function count (kind, amount = 1) {
    const receive = kind === 'recv'
    const image = kind === 'image'
    const field = receive ? 'recv_msg_cnt' : image ? 'send_img_cnt' : 'send_msg_cnt'
    const total = (bot.stat[field] = Number(bot.stat[field]) + amount)
    if (!globalThis.redis) return
    try {
      const path = receive ? 'receive:msg' : image ? 'send:image' : 'send:msg'
      await redis.set(`Yz:count:${path}:bot:${self_id}${receive || image ? ':total' : ''}`, total)
      const name = receive ? `lain:recvMsg:Kook:${self_id}` : `lain:sendMsg:Kook:${self_id}:${kind}`
      for (let i = 0; i < amount; i++) await redis.incr(name)
    } catch {}
  }
  async function send (group, target, msg, quote) {
    const result = { message_id: [], data: [] }
    const api = group ? API.message : API.directMessage
    for (const part of await encode(API, msg, config(), quote)) {
      const res = await api.create(part.type, bare(target), part.content, part.quote, part.extra)
      result.message_id.push(res.data.msg_id)
      result.data.push(res)
      void count('text')
      if (part.images) void count('image', part.images)
    }
    return result
  }
  function contact (group, id) {
    const api = group ? API.message : API.directMessage
    return {
      self_id, bot,
      sendMsg: msg => send(group, id, msg),
      sendFile: (file, name) => send(group, id, { type: 'file', file, name }),
      recallMsg: ids => Promise.all([ids?.message_id ?? ids].flat().map(mid => api.delete(mid))),
      makeForwardMsg: msg => forward(bot, msg),
      async getChatHistory (mid) {
        let code
        if (!group) {
          const chats = await collect(api.chat.list())
          code = chats.find(chat => key(chat.target_info?.id) === key(id))?.code
          if (!code) return []
        }
        const { data } = await api.view([mid].flat()[0], code)
        if (!data) return []
        return [format({ ...data, target_id: bare(id), channel_type: group ? 'GROUP' : 'PERSON' })]
      }
    }
  }
  function pickGroup (id) {
    const group_id = key(id)
    const getInfo = async () => {
      const { data: channel } = await API.channel.view(bare(id))
      const { data: guild } = await API.guild.view(channel.guild_id)
      return cacheChannel(channel, guild)
    }
    return {
      ...bot.gl.get(group_id), ...contact(true, id), group_id, getInfo,
      getAvatarUrl: async () => (await getInfo()).guild.icon,
      getMemberMap: async () => bot.gml.get(key(bot.gl.get(group_id)?.guild_id)) || new Map(),
      pickMember: uid => pickMember(id, uid)
    }
  }
  function pickFriend (id) {
    const user_id = key(id)
    const getInfo = async () => userInfo((await API.user.view(bare(id))).data)
    return {
      ...bot.fl.get(user_id), ...contact(false, id), user_id, getInfo,
      getAvatarUrl: async () => (await getInfo()).avatar,
      getIntimacy: async () => (await bot.getUserIntimacy(id)).score
    }
  }
  function pickMember (gid, uid) {
    const group_id = key(gid)
    const guild = bot.gl.get(group_id)?.guild_id
    const member = bot.gml.get(key(guild))?.get(key(uid)) || {}
    const roles = bot.roles.get(key(guild)) || []
    const getInfo = async () => {
      const guildId = guild || (await pickGroup(gid).getInfo()).guild.id
      return { ...userInfo((await API.user.view(bare(uid), guildId)).data), group_id }
    }
    return {
      ...pickFriend(uid), ...member, group_id, getInfo, card: member.nickname,
      info: { ...member, group_id, user_id: key(uid) },
      is_owner: key(bot.guilds.get(key(guild))?.user_id) === key(uid),
      is_admin: roles.some(r => member.roles?.includes(r.role_id) && (r.permissions & 1)),
      getAvatarUrl: async () => (await getInfo()).avatar
    }
  }
  function cacheChannel (channel, guild) {
    const group_id = key(channel.id)
    const entry = { ...channel, guild_id: guild.id, guild, channel, group_id, group_name: `${guild.name}-${channel.name}` }
    bot.gl.set(group_id, entry)
    return entry
  }
  async function load () {
    for (const item of await collect(API.guild.list())) {
      if (!active()) return
      const id = key(item.id)
      let guild = item
      try { guild = (await API.guild.view(item.id)).data || item } catch { warn('服务器详情加载失败') }
      bot.guilds.set(id, guild)
      try {
        for (const c of await collect(API.channel.list(item.id))) cacheChannel(c, guild)
      } catch { warn('频道列表加载失败') }
      try {
        bot.roles.set(id, await collect(API.guild.role.list(item.id)))
      } catch { warn('角色列表加载失败') }
      try {
        const members = new Map()
        for (const u of await collect(API.guild.userList({ guildId: item.id }))) members.set(key(u.id), userInfo(u))
        bot.gml.set(id, members)
      } catch { warn('成员列表加载失败') }
    }
  }
  function format (raw) {
    const author = raw.extra?.author ?? raw.author ?? {}
    const id = raw.author_id ?? author.id
    const user_id = key(id)
    const sender = userInfo({ ...bot.fl.get(user_id), ...author, id })
    const group = raw.channel_type === 'GROUP'
    const target = group ? raw.channel_id ?? raw.target_id : id
    const chat = group ? pickGroup(target) : pickFriend(target)
    const message_id = raw.msg_id ?? raw.id
    const e = {
      bot, adapter: 'Kook', self_id, user_id, sender, raw, message_id, post_type: 'message',
      time: raw.msg_timestamp ?? raw.create_at, seq: 0, rand: 0,
      message_type: group ? 'group' : 'private', sub_type: group ? 'normal' : 'friend',
      ...decode(raw, self_id),
      reply: (msg, quote) => send(group, target, msg, quote ? message_id : undefined),
      recall: () => chat.recallMsg(message_id)
    }
    if (group) {
      e.group = chat
      e.group_id = key(target)
      e.group_name = raw.extra?.channel_name ?? chat.name ?? '未知群'
      e.member = pickMember(target, id)
      e.member.info.last_sent_time = e.time
    } else {
      e.friend = chat
      e.from_id = user_id
    }
    return e
  }
  function message (raw, value) {
    const author = raw.extra?.author ?? raw.author ?? {}
    const id = raw.author_id ?? author.id
    if (!active() || !id || key(id) === self_id || author.bot) return
    const guild = raw.extra?.guild_id ?? bot.gl.get(key(raw.target_id))?.guild_id
    const sender = userInfo({ ...bot.fl.get(key(id)), ...author, id })
    bot.fl.set(key(id), sender)
    if (guild) {
      const members = bot.gml.get(key(guild)) || new Map()
      members.set(key(id), userInfo({ ...members.get(key(id)), ...author, id }))
      bot.gml.set(key(guild), members)
      if (raw.target_id && !bot.gl.has(key(raw.target_id))) {
        cacheChannel({ id: raw.target_id, name: raw.extra?.channel_name }, bot.guilds.get(key(guild)) || { id: guild })
      }
    }
    const e = format(raw)
    if (value) e.value = value
    void count('recv')
    return Bot.emit('message', e)
  }
  async function event (raw) {
    if (!active()) return
    if (raw.type !== 255) return message(raw)
    const { type, body = {}, guild_id } = raw.extra || {}
    if (type === 'message_btn_click') {
      const value = typeof body.value === 'string' ? JSON.parse(body.value) : body.value
      const content = value?.input || value?.callback
      const uid = body.user_id ?? body.user_info?.id
      if (!uid || typeof content !== 'string') return
      const group = body.channel_type === 'GROUP' || (!body.channel_type && Boolean(body.guild_id || raw.channel_type === 'GROUP'))
      const target = body.target_id ?? body.channel_id
      if (value.input && !value.send) return (group ? pickGroup(target) : pickFriend(uid)).sendMsg(`请输入'${content}'`)
      return message({
        ...raw, type: 1, content, author_id: uid, channel_type: group ? 'GROUP' : 'PERSON',
        target_id: target, msg_id: body.msg_id ?? raw.msg_id,
        extra: { author: body.user_info, guild_id: body.guild_id, quote: { msg_id: body.msg_id, author_id: me.id } }
      }, value)
    }
    const direct = type?.includes('private')
    if (['updated_message', 'message_updated', 'updated_private_message', 'private_message_updated'].includes(type)) {
      const { data } = await (direct ? API.directMessage : API.message).view(body.msg_id, body.chat_code)
      if (!data) return
      const author = data.author ?? (direct && data.author_id ? bot.fl.get(key(data.author_id)) : undefined)
      return message({ ...body, ...data, author, channel_type: direct ? 'PERSON' : 'GROUP' })
    }
    const sub_type = new Map([
      ['deleted_message', 'recall'], ['deleted_private_message', 'recall'], ['joined_guild', 'increase'],
      ['exited_guild', 'decrease'], ['guild_member_online', 'online'], ['guild_member_offline', 'offline'],
      ['added_reaction', 'reaction'], ['deleted_reaction', 'reaction_remove'],
      ['pinned_message', 'pin'], ['unpinned_message', 'unpin'], ['joined_channel', 'join'], ['exited_channel', 'leave']
    ]).get(type)
    const gid = body.guild_id ?? guild_id ?? raw.target_id
    const guild = bot.guilds.get(key(gid))
    if (['added_channel', 'updated_channel', 'deleted_channel'].includes(type)) {
      if (type === 'deleted_channel') bot.gl.delete(key(body.id))
      else if (guild) cacheChannel(body, guild)
      return
    }
    if (!sub_type) return
    const uid = body.author_id ?? body.user_id ?? body.user_info?.id
    if (key(uid) === self_id && sub_type === 'recall') return
    const target = body.channel_id ?? guild?.welcome_channel_id ?? raw.target_id
    const e = {
      bot, adapter: 'Kook', self_id, raw, post_type: 'notice', notice_type: direct ? 'friend' : 'group',
      sub_type, user_id: key(uid), operator_id: key(body.operator_id ?? uid), message_id: body.msg_id,
      time: body.deleted_at ?? raw.msg_timestamp, seq: 0, rand: 0
    }
    if (direct) e.friend = pickFriend(uid)
    else {
      e.group_id = key(target)
      e.group = pickGroup(target)
      const members = bot.gml.get(key(gid))
      if (sub_type === 'increase') {
        const user = body.user_info || (await API.user.view(uid, gid)).data
        members?.set(key(uid), userInfo(user))
        e.nickname = user.nickname || user.username
      }
      if (sub_type === 'decrease') members?.delete(key(uid))
    }
    if (active()) return Bot.emit('notice', e)
  }
  return { bot, load, event }
}

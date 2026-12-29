import { randomUUID } from 'node:crypto'
import { bare, key, decode, sendSegments } from './messages.js'

const MAX_CALLBACKS = 256

async function forward (bot, message) {
  const { default: Runtime } = await import('../../../../lib/plugins/runtime.js')
  const { default: render } = await import('../../model/tool.js')
  const e = { bot, user_id: bot.uin, adapter: 'Telegram' }
  await Runtime.init(e)
  const result = await render(message, e)
  if (result?.file) return segment.image(result.file)
}

function displayName (user = {}) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ')
  if (name && user.username) return `${name}-${user.username}`
  return name || user.username || String(user.id ?? 'Telegram')
}

function userInfo (user = {}) {
  const user_id = key(user.id)
  return {
    ...user,
    user_id,
    qq: user_id,
    nickname: displayName(user),
    sex: 'unknown'
  }
}

export function createBot (me, client, config, stop, warn, active) {
  const self_id = key(me.id)
  const { apk, version } = Bot.lain?.adapter?.Telegram || {
    apk: { display: 'Telegram Bot API', version: 'native', ver: 'native' },
    version: { id: 'Telegram', name: 'Telegram', version: '1.0.0' }
  }
  const callbacks = new Map()

  function registerCallback (payload) {
    const id = `cb:${randomUUID().slice(0, 12)}`
    callbacks.set(id, payload)
    if (callbacks.size > MAX_CALLBACKS) {
      const oldest = callbacks.keys().next().value
      callbacks.delete(oldest)
    }
    return id
  }

  const bot = {
    adapter: 'Telegram',
    uin: self_id,
    tiny_id: self_id,
    nickname: displayName(me),
    avatar: '',
    apk,
    version,
    bkn: 0,
    stop,
    sdk: client,
    API: client,
    info: me,
    stat: { start_time: Date.now() / 1000, recv_msg_cnt: 0, send_msg_cnt: 0, send_img_cnt: 0 },
    fl: new Map(),
    gl: new Map(),
    gml: new Map(),
    guilds: new Map(),
    pickGroup,
    pickMember,
    pickFriend,
    pickUser: pickFriend,
    getGroupArray: async () => [...bot.gl.values()],
    getGroupList: async () => [...bot.gl.keys()],
    getGroupMap: async () => bot.gl,
    readMsg: async () => (await globalThis.redis?.get(`lain:recvMsg:Telegram:${self_id}`)) || 0,
    MsgTotal: async (type = 'text') => (await globalThis.redis?.get(`lain:sendMsg:Telegram:${self_id}:${type}`)) || 0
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
      const name = receive ? `lain:recvMsg:Telegram:${self_id}` : `lain:sendMsg:Telegram:${self_id}:${kind}`
      for (let i = 0; i < amount; i++) await redis.incr(name)
    } catch {}
  }

  async function resolveMention (uid) {
    const userId = key(uid)
    let info = bot.fl.get(userId)
    if (!info?.username) {
      try {
        info = await client.getChat(bare(userId))
      } catch {}
    }
    if (info?.username) return `@${info.username} `
    return info?.nickname || info?.first_name ? `@${info.nickname || info.first_name} ` : ''
  }

  async function getAvatarUrl (chatId) {
    try {
      const chat = await client.getChat(bare(chatId))
      if (!chat?.photo?.big_file_id) return ''
      return await client.getFileLink(chat.photo.big_file_id)
    } catch {
      return ''
    }
  }

  async function send (target, msg, quote) {
    return sendSegments({
      client,
      chatId: bare(target),
      msg,
      config: config(),
      quote,
      resolveMention,
      registerCallback,
      onSent: kind => {
        void count('text')
        if (kind === 'image') void count('image')
      }
    })
  }

  function contact (id) {
    const chatId = bare(id)
    return {
      self_id,
      bot,
      sendMsg: (msg, quote) => send(chatId, msg, quote),
      sendFile: (file, name) => send(chatId, { type: 'file', file, name }),
      recallMsg: ids => Promise.all([ids?.message_id ?? ids].flat().map(mid => client.deleteMessage(chatId, mid))),
      makeForwardMsg: msg => forward(bot, msg),
      getInfo: () => client.getChat(chatId),
      getAvatarUrl: () => getAvatarUrl(chatId)
    }
  }

  function pickFriend (id) {
    const user_id = key(id)
    return {
      ...bot.fl.get(user_id),
      ...contact(id),
      user_id
    }
  }

  function pickMember (gid, uid) {
    const group_id = key(gid)
    const user_id = key(uid)
    const cached = bot.gml.get(group_id)?.get(user_id) || bot.fl.get(user_id) || {}
    return {
      ...pickFriend(uid),
      ...cached,
      group_id,
      user_id,
      card: cached.nickname || '',
      info: { ...cached, group_id, user_id },
      getInfo: () => client.getChatMember(bare(gid), bare(uid))
    }
  }

  function pickGroup (id) {
    const group_id = key(id)
    return {
      ...bot.gl.get(group_id),
      ...contact(id),
      group_id,
      getMemberMap: async () => bot.gml.get(group_id) || new Map(),
      pickMember: uid => pickMember(id, uid)
    }
  }

  function format (raw) {
    const from = raw.from || {}
    const user_id = key(from.id)
    const sender = userInfo({ ...bot.fl.get(user_id), ...from })
    const isPrivate = raw.chat?.type === 'private' || String(from.id) === String(raw.chat?.id)
    const target = isPrivate ? from.id : raw.chat.id
    const chat = isPrivate ? pickFriend(target) : pickGroup(target)
    const message_id = raw.message_id
    const decoded = decode(raw, me)
    const e = {
      bot,
      adapter: 'Telegram',
      self_id,
      user_id,
      sender,
      raw,
      message_id,
      post_type: 'message',
      time: raw.date || Math.floor(Date.now() / 1000),
      seq: message_id || 0,
      rand: 0,
      message_type: isPrivate ? 'private' : 'group',
      sub_type: isPrivate ? 'friend' : 'normal',
      ...decoded,
      reply: (msg, quote) => send(target, msg, quote ? message_id : undefined),
      recall: () => chat.recallMsg(message_id)
    }
    if (isPrivate) {
      e.friend = chat
      e.from_id = user_id
    } else {
      const group_id = key(target)
      const group_name = raw.chat?.title
        ? (raw.chat.username ? `${raw.chat.title}-${raw.chat.username}` : raw.chat.title)
        : group_id
      e.group = chat
      e.group_id = group_id
      e.group_name = group_name
      e.member = pickMember(target, from.id)
      e.member.info.last_sent_time = e.time
    }
    return e
  }

  function onMessage (raw, extraValue) {
    if (!active() || !raw?.from?.id || !raw?.chat?.id) return
    const uid = key(raw.from.id)
    if (uid === self_id || raw.from.is_bot) return
    const sender = userInfo({ ...bot.fl.get(uid), ...raw.from })
    bot.fl.set(uid, sender)
    const isPrivate = raw.chat.type === 'private' || String(raw.from.id) === String(raw.chat.id)
    if (!isPrivate) {
      const group_id = key(raw.chat.id)
      const group_name = raw.chat.title
        ? (raw.chat.username ? `${raw.chat.title}-${raw.chat.username}` : raw.chat.title)
        : group_id
      bot.gl.set(group_id, { ...raw.chat, group_id, group_name })
      const members = bot.gml.get(group_id) || new Map()
      members.set(uid, sender)
      bot.gml.set(group_id, members)
    }
    const e = format(raw)
    if (extraValue !== undefined) e.value = extraValue
    void count('recv')
    return Bot.emit('message', e)
  }

  async function onCallbackQuery (query) {
    if (!active() || !query?.id || !query?.from?.id) return
    try { await client.answerCallbackQuery(query.id) } catch {}
    const payload = callbacks.get(query.data)
    const text = payload ? (payload.callback ?? payload.input) : query.data
    if (!text || !query.message?.chat?.id) return
    if (payload?.input && !payload.send) {
      return send(query.message.chat.id, `请输入 '${text}'`, query.message.message_id)
    }
    return onMessage({
      message_id: query.message.message_id,
      date: Math.floor(Date.now() / 1000),
      chat: query.message.chat,
      from: query.from,
      text: String(text),
      reply_to_message: query.message
    }, payload ?? query.data)
  }

  async function initAvatar () {
    const url = await getAvatarUrl(me.id)
    if (url) bot.avatar = url
  }

  return { bot, onMessage, onCallbackQuery, initAvatar }
}

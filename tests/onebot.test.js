// 从喵崽根目录执行 node --test plugins/Lain-plugin/tests/onebot.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { setImmediate as tick } from 'node:timers/promises'
import { Client, segment } from 'icqq'
import WebSocket, { WebSocketServer } from 'ws'
import { OneBotRPC } from '../adapter/OneBotv11/rpc.js'

const noop = () => {}
globalThis.logger = new Proxy({}, { get: () => noop })
globalThis.redis = { get: async () => null, incr: async () => 1 }
globalThis.Bot = Object.assign(new EventEmitter(), {
  uin: 88888, em: Client.prototype.em, gl: new Map(), fl: new Map(), gml: new Map()
})

// 只载入消息处理与真实的 Lain 代理，隔离配置、渲染和插件启动过程。
const stub = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
const hooks = registerHooks({
  resolve (name, context, next) {
    if (name.endsWith('/config/config.js')) {
      return stub('export default { masterQQ: [], bot: {}, getOther: () => ({}), getGroup: () => ({onlyReplyAt: 0,botAlias: []}) }')
    }
    if (name.endsWith('/puppeteer.js')) return stub('export default {}')
    if (context.parentURL?.endsWith('/lib/plugins/loader.js') &&
      ['./runtime.js', './plugin.js', './handler.js'].includes(name)) return stub('export default {init: async () => {}}')
    return next(name, context)
  }
})
const { default: loader } = await import('../../../lib/plugins/loader.js')
const { default: OneBot, OneBotv11WS } = await import('../adapter/OneBotv11/index.js')
const { encodeMessage, parseSegments } = await import('../adapter/OneBotv11/segments.js')
await import('../lib/bot.js')
await import('../adapter/Bot/bot.js')
hooks.deregister()
loader.count = noop

test('请求在发送前登记，处理同步回包、超时、发送失败和断线', async () => {
  const ws = { send: body => rpc.finish(JSON.parse(body).echo, null, { retcode: 0, data: 7 }) }
  const rpc = new OneBotRPC(ws, 20)
  assert.equal((await rpc.request('immediate')).data, 7)
  ws.send = () => { throw new Error('同步失败') }
  await assert.rejects(rpc.request('sync'), /同步失败/)
  ws.send = (msg, done) => done(new Error('异步失败'))
  await assert.rejects(rpc.request('callback'), /异步失败/)
  let echo
  ws.send = body => { echo = JSON.parse(body).echo }
  await assert.rejects(rpc.request('late'), /请求超时/)
  rpc.finish(echo, null, { retcode: 0 })
  const pending = [rpc.request('first'), rpc.request('second')]
  rpc.close()
  for (const job of pending) await assert.rejects(job, /断开/)
  assert.equal(rpc.pending.size, 0)
  await assert.rejects(rpc.request('closed'), /不可用/)
})

test('字符串、CQ 转义、@全体、JSON、位置和媒体段', async () => {
  const parts = parseSegments('hi&#91;CQ:face,id=1&#93;[CQ:at,qq=all][CQ:share,title=a&#44;b]')
  assert.deepEqual(parts.map(it => it.type), ['text', 'at', 'share'])
  assert.equal(parts[0].data.text, 'hi[CQ:face,id=1]')
  assert.equal(parts[1].data.qq, 'all')
  assert.equal(parts[2].data.title, 'a,b')
  const { message, nodes } = await encodeMessage([
    segment.json('{"x":1}'), segment.at('all'), { type: 'location', lat: 1, lng: 2 },
    { type: 'share', title: 'card', url: 'mock' }, segment.image(Buffer.from('x'))
  ])
  assert.equal(nodes.length, 0)
  assert.deepEqual(message.map(it => it.type), ['json', 'at', 'location', 'share', 'image'])
  assert.equal(message[2].data.lon, 2)
  assert.equal(message[3].data.title, 'card')
  assert.equal(message[4].data.file, 'base64://eA==')
})

const waitEvent = (target, name) => once(target, name, { signal: AbortSignal.timeout(4000) }).then(([data]) => data)

function respond (action, params, id) {
  switch (action) {
    case 'get_login_info': return { user_id: id, nickname: 'bot' + id }
    case 'get_version_info': return { app_name: 'mock' }
    case 'get_group_list': return [{ group_id: 41, group_name: 'test' }]
    case 'get_friend_list': return [{ user_id: 31, nickname: 'friend' }]
    case 'get_group_member_list': return [{ user_id: id, role: 'owner' }, { user_id: 31, role: 'member' }]
    case 'get_msg': return {
      message_id: params.message_id,
      message_seq: 77,
      time: 12345,
      sender: { user_id: 31 },
      message: [{ type: 'image', data: { url: 'mock' } }]
    }
    case 'get_forward_msg': return { message: [{ type: 'node', data: { uin: '31', content: 'hello' } }] }
    case 'get_group_msg_history': return { messages: [{ message: 'history', message_seq: params.message_seq }] }
    case 'get_group_todo_list': return [{ message: 'todo' }]
    case 'fetch_emoji_like': return { isLastPage: true, emojiLikesList: [{ tinyId: '31', nickName: 'member' }] }
    case 'upload_group_file': return { message_id: 61 }
    case 'send_group_msg': return { message_id: 62 }
    case 'send_group_forward_msg': return { message_id: 63 }
    case 'send_private_msg': return { message_id: 64 }
    case 'upload_private_file': return null
    default: return params ?? {}
  }
}

async function connect (t, id, reverse = true) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  await waitEvent(server, 'listening')
  const serverSocket = waitEvent(server, 'connection')
  const client = new WebSocket('ws://127.0.0.1:' + server.address().port)
  t.after(() => client.terminate())
  await waitEvent(client, 'open')
  const peer = await serverSocket
  const [ws, protocol] = reverse ? [peer, client] : [client, peer]
  if (reverse) OneBotv11WS.emit('connection', ws, { headers: {} })
  else {
    const adapter = new OneBot(ws, { headers: { 'x-self-id': String(id) } })
    assert.equal(adapter.id, id)
  }
  const send = value => protocol.send(JSON.stringify(value))
  const calls = []
  let held
  protocol.on('message', frame => {
    const { action, params, echo } = JSON.parse(frame)
    calls.push({ action, params })
    if (['get_csrf_token', 'get_cookies', 'unsupported'].includes(action)) {
      return send({ echo, status: 'failed', retcode: 1404, data: null })
    }
    if (action === 'async') return send({ echo, status: 'async', retcode: 1, data: null })
    const reply = { echo, status: 'ok', retcode: 0, data: respond(action, params, id) }
    if (action === 'first') {
      held = reply
      return
    }
    send(reply)
    if (action === 'second') send(held)
  })
  const ready = waitEvent(Bot, 'system.online')
  const lifecycle = { post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'connect', self_id: id }
  send(lifecycle)
  send(lifecycle)
  assert.equal((await ready).self_id, id)
  const bot = Bot[id]
  const disconnect = async () => {
    if (ws.readyState === 3) return
    const closed = waitEvent(ws, 'close')
    protocol.close()
    await closed
  }
  return { protocol, ws, bot, send, calls, disconnect }
}

const groupMessage = {
  post_type: 'message',
  message_type: 'group',
  sub_type: 'normal',
  user_id: 31,
  group_id: 41,
  message_id: 73,
  sender: { nickname: 'test' }
}

test('正反向连接共存，回包乱序，喵崽账号绑定及重连清理', async t => {
  const a = await connect(t, 11)
  const b = await connect(t, 22, false)
  assert.equal(Bot.uin, 11)
  assert.equal(a.calls.filter(c => c.action === 'get_group_list').length, 1)
  assert.equal(a.calls.filter(c => c.action === 'get_friend_list').length, 1)
  const results = await Promise.all([a.bot.sendApi('first', { n: 1 }), a.bot.api.SendApi('second', { n: 2 })])
  assert.equal(results[0].data.n, 1)
  assert.equal(results[1].n, 2)
  assert.equal((await b.bot.sendApi('async')).status, 'async')
  await assert.rejects(a.bot.sendApi('unsupported'), { retcode: 1404 })
  const incoming = waitEvent(Bot, 'message')
  b.protocol.send('incorrect frame')
  b.send({ ...groupMessage, self_id: 11, message: 'mismatch' })
  b.send({ ...groupMessage, self_id: 22, message: '[CQ:at,qq=22]#test' })
  const e = await incoming
  await loader.deal(e)
  assert.equal(e.msg, '#test')
  assert.equal(e.atBot, true)
  assert.equal(e.self_id, 22)
  assert.equal(e.bot, b.bot)
  await e.reply('answer', true)
  assert.equal(b.calls.at(-1).params.message[0].data.id, '73')
  await e.bot.pickGroup(41).sendMsg('direct')
  assert.equal(b.calls.filter(c => c.action === 'send_group_msg').length, 2)
  assert.equal(a.calls.some(c => c.action === 'send_group_msg'), false)
  const replacement = await connect(t, 22)
  await tick()
  assert.equal(Bot[22], replacement.bot)
  assert.deepEqual(Bot.adapter, [11, 22])
  await assert.rejects(b.bot.sendApi('stale'), /不可用/)
  await replacement.disconnect()
  assert.equal(Bot.gl.get(41).uin, 11)
  assert.equal(Bot.fl.get(31).uin, 11)
  await a.disconnect()
  assert.equal(Bot.uin, 88888)
  assert.equal(Bot.gl.size + Bot.gml.size + Bot.fl.size, 0)
})

test('管理员冷缓存、申请、心跳和文件通知', async t => {
  const { bot, send, calls, disconnect } = await connect(t, 11)
  bot.gml.clear()
  const change = waitEvent(Bot, 'notice.group.admin')
  send({ self_id: 11, post_type: 'meta_event', meta_event_type: 'heartbeat', status: { online: true, stat: { message_received: 7 } } })
  send({ self_id: 11, post_type: 'notice', notice_type: 'group_admin', sub_type: 'set', group_id: 41, user_id: 31 })
  assert.equal((await change).member.is_admin, true)
  assert.equal(bot.gml.get(41).get(31).role, 'admin')
  assert.equal(bot.stat.recv_msg_cnt, 7)
  const invite = waitEvent(Bot, 'request.group.invite')
  send({ self_id: 11, post_type: 'request', request_type: 'group', sub_type: 'invite', flag: 'fixture', group_id: 41, user_id: 31 })
  await (await invite).approve(false, 'decline')
  assert.deepEqual(calls.at(-1), {
    action: 'set_group_add_request',
    params: {
      flag: 'fixture', approve: false, sub_type: 'invite', reason: 'decline'
    }
  })
  const files = []
  const collect = e => files.push(e)
  Bot.on('message', collect)
  t.after(() => Bot.off('message', collect))
  const file = { name: 'fixture.txt', id: 'f' }
  send({ self_id: 11, post_type: 'notice', notice_type: 'group_upload', group_id: 41, user_id: 31, file })
  send({ ...groupMessage, message: [{ type: 'file', data: { ...file, file_id: 'f' } }] })
  const done = waitEvent(Bot, 'notice.friend.file')
  send({ self_id: 11, post_type: 'notice', notice_type: 'offline_file', user_id: 31, file })
  await done
  assert.deepEqual(files.map(e => [e.message_type, e.file.fid]), [['group', 'f'], ['private', 'f']])
  await disconnect()
})

test('文件拆分和批量撤回、引用、转发署名、历史、表态和待办', async t => {
  const { bot, send, calls, disconnect } = await connect(t, 11)
  const group = bot.pickGroup(41)
  const file = { type: 'file', name: 'x.txt', file: Buffer.from('x') }
  const ret = await group.sendMsg(['caption', file])
  assert.deepEqual(ret.message_id, [61, 62])
  assert.equal(calls.at(-2).params.name, file.name)
  await group.recallMsg(ret.message_id)
  assert.deepEqual(calls.slice(-2).map(c => c.params.message_id), [61, 62])
  const forward = await group.makeForwardMsg([{ nickname: 'author', user_id: 31, message: [file] }])
  await group.sendMsg(forward)
  assert.equal(calls.at(-1).action, 'send_group_forward_msg')
  const { content, nickname } = calls.at(-1).params.messages[0].data
  assert.equal(nickname, 'author')
  assert.equal(content[0].type, 'file')
  const incoming = waitEvent(Bot, 'message')
  send({ ...groupMessage, message: '[CQ:reply,id=79]#image' })
  const event = await incoming
  assert.equal(event.source.time, 12345)
  assert.equal((await event.getReply()).message[0].url, 'mock')
  assert.equal((await bot.getForwardMsg('res'))[0].message[0].text, 'hello')
  assert.equal((await group.getChatHistory(79, 5))[0].seq, 79)
  await group.getAnnouncelist()
  assert.equal(calls.at(-1).action, '_get_group_notice')
  await group.setReaction(7, 8)
  assert.equal(calls.at(-1).params.set, true)
  await group.delReaction(7, 8)
  assert.equal(calls.at(-1).params.set, false)
  assert.equal((await group.getReactionUsers(7, 8)).users[0].nickname, 'member')
  await group.fs.mkdir('docs')
  assert.equal(calls.at(-1).params.name, 'docs')
  await group.fs.upload(file.file, '/docs', file.name)
  assert.equal(calls.at(-1).params.folder, '/docs')
  assert.equal((await group.getTodoList())[0].message[0].text, 'todo')
  await group.setTodo(7)
  await group.completeTodo(7)
  await group.cancelTodo(7)
  assert.deepEqual(calls.slice(-3).map(c => c.action), ['set_group_todo', 'complete_group_todo', 'cancel_group_todo'])
  await bot.pickFriend(31).sendMsg(file)
  assert.equal(calls.at(-1).action, 'upload_private_file')
  await disconnect()
})

test('延迟的群成员快照不覆盖新通知，重连后同账号旧任务失效', async t => {
  const { bot, disconnect } = await connect(t, 11)
  const group = bot.pickGroup(41)
  const original = bot.sendApi
  let finish
  bot.sendApi = (action, params) => {
    if (action === 'get_group_member_list') return new Promise(resolve => { finish = resolve })
    return original(action, params)
  }
  const pending = group.getMemberMap(true)
  const changed = waitEvent(Bot, 'notice.group.admin')
  bot.ws.emit('message', JSON.stringify({ post_type: 'notice', notice_type: 'group_admin', sub_type: 'set', group_id: 41, user_id: 31, self_id: 11 }))
  await changed
  finish({ data: [{ user_id: 31, role: 'member' }] })
  await pending
  assert.equal(group.pickMember(31).is_admin, true)
  await disconnect()
  const next = await connect(t, 11)
  await assert.rejects(group.sendMsg('stale'), /已失效/)
  assert.equal(next.calls.some(c => c.action === 'send_group_msg'), false)
  await next.disconnect()
})

test('默认 OneBot 账号切换后，最后断线时恢复喵崽原有属性和方法', async t => {
  const original = Object.getOwnPropertyDescriptor(Bot, 'uin')
  const nickname = { value: '喵崽', writable: true, configurable: true, enumerable: false }
  Object.defineProperty(Bot, 'nickname', nickname)
  Bot.sendApi = noop
  t.after(() => {
    Object.defineProperty(Bot, 'uin', original)
    delete Bot.nickname
    delete Bot.sendApi
    delete Bot.makeForwardMsg
  })
  const first = await connect(t, 11)
  const second = await connect(t, 22)
  assert.equal(Bot.sendApi, first.bot.sendApi)
  await first.disconnect()
  assert.equal(Bot.uin, 22)
  assert.equal(Bot.nickname, second.bot.nickname)
  assert.equal(Bot.sendApi, second.bot.sendApi)
  await second.disconnect()
  assert.deepEqual(Object.getOwnPropertyDescriptor(Bot, 'uin'), original)
  assert.deepEqual(Object.getOwnPropertyDescriptor(Bot, 'nickname'), nickname)
  assert.equal(Bot.sendApi, noop)
  assert.equal(Object.hasOwn(Bot, 'makeForwardMsg'), false)
})

test('主框架已登录的账号和全局方法保留', async t => {
  const main = { uin: 55, adapter: 'ICQQ' }
  const previous = Bot.uin
  Bot[55] = main
  Bot.uin = 55
  Bot.sendApi = noop
  t.after(() => {
    delete Bot[55]
    delete Bot.sendApi
    Bot.uin = previous
  })
  const { disconnect } = await connect(t, 11)
  assert.equal(Bot.uin, 55)
  assert.equal(Bot.sendApi, noop)
  const fake = new EventEmitter()
  let closed = false
  fake.close = () => { closed = true }
  const collision = new OneBot(fake, { headers: { 'x-self-id': '55' } })
  await collision.LoadBot()
  assert.equal(closed, true)
  assert.equal(Bot[55], main)
  await disconnect()
  assert.equal(Bot.uin, 55)
  assert.equal(Bot.sendApi, noop)
})

test('私聊回复和直发过滤 at，保留正文和引用且不修改原消息', async t => {
  const { bot, send, calls, disconnect } = await connect(t, 11)
  const incoming = waitEvent(Bot, 'message')
  send({ ...groupMessage, group_id: undefined, self_id: 11, message_type: 'private', sub_type: 'friend', message: '#设置主人' })
  const e = await incoming
  const message = [segment.at(31), '请输入控制台的验证码', { type: 'at', data: { qq: 'all' } }]
  const original = structuredClone(message)
  const text = { type: 'text', data: { text: '请输入控制台的验证码' } }
  const privateCalls = () => calls.filter(call => call.action === 'send_private_msg')
  const senders = [
    value => e.reply(value),
    value => e.friend.sendMsg(value),
    value => bot.sendPrivateMsg(31, value),
    value => bot.pickUser(31).sendMsg(value)
  ]
  for (const sendMsg of senders) {
    const count = privateCalls().length
    assert.equal((await sendMsg(message)).message_id, 64)
    assert.equal(privateCalls().length, count + 1)
    assert.deepEqual(privateCalls().at(-1), { action: 'send_private_msg', params: { user_id: 31, message: [text] } })
  }
  await e.reply(Promise.resolve(message), true)
  assert.deepEqual(privateCalls().at(-1).params.message, [{ type: 'reply', data: { id: '73' } }, text])
  assert.deepEqual(message, original)
  const count = privateCalls().length
  assert.equal(await e.reply([segment.at(31), segment.at('all')], true), false)
  assert.equal(privateCalls().length, count)
  await disconnect()
})

test('群聊仍保留普通 at 和全体成员 at', async t => {
  const { bot, calls, disconnect } = await connect(t, 11)
  await bot.pickGroup(41).sendMsg([segment.at(31), 'hello', segment.at('all')])
  assert.deepEqual(calls.at(-1), {
    action: 'send_group_msg',
    params: {
      group_id: 41,
      message: [
        { type: 'at', data: { qq: '31' } },
        { type: 'text', data: { text: 'hello' } },
        { type: 'at', data: { qq: 'all' } }
      ]
    }
  })
  await disconnect()
})

test('临时私聊不回群', async t => {
  const { send, calls, disconnect } = await connect(t, 11)
  const incoming = waitEvent(Bot, 'message')
  send({ ...groupMessage, self_id: 11, message_type: 'private', sub_type: 'group', message: 'temp' })
  const e = await incoming
  await e.reply([segment.at(31), 'reply'], true)
  const { action, params } = calls.at(-1)
  assert.equal(action, 'send_private_msg')
  assert.equal(params.user_id, 31)
  assert.equal(params.group_id, undefined)
  assert.deepEqual(params.message, [{ type: 'reply', data: { id: '73' } }, { type: 'text', data: { text: 'reply' } }])
  await disconnect()
})

test('群成员角色判断', async t => {
  const { send, bot, disconnect } = await connect(t, 11)
  assert.equal(bot.pickMember('41', '11')._info?.role, 'owner')
  assert.equal(bot.pickGroup(41).pickMember('31')._info?.role, 'member')
  assert.equal(bot.pickMember(41, 999)._info, undefined)
  for (const role of ['owner', 'admin', 'member']) {
    const incoming = waitEvent(Bot, 'message')
    send({ ...groupMessage, self_id: 11, sender: { role }, message: '#role' })
    const e = await incoming
    loader.dealMsg(e)
    e.reply = noop
    assert.equal(e.member._info?.role, role)
    assert.equal(loader.filtPermission(e, { permission: 'admin' }), role !== 'member')
    assert.equal(loader.filtPermission(e, { permission: 'owner' }), role === 'owner')
  }
  assert.equal(bot.gml.get(41).get(31).role, 'member')
  await disconnect()
})

test('重连隔离旧请求', async t => {
  const old = await connect(t, 11)
  const group = old.bot.pickGroup(41)
  const started = Promise.withResolvers()
  const ready = Promise.withResolvers()
  t.mock.method(Bot, 'FormatFile', async file => {
    started.resolve()
    await ready.promise
    return file
  })
  const upload = group.sendMsg([{ type: 'file', file: Buffer.from('x') }, 'text'])
  await started.promise
  const next = await connect(t, 11)
  ready.resolve()
  await assert.rejects(upload)
  await assert.rejects(group.recallMsg(73))
  await assert.rejects(group.setCard(31, 'old'))
  await assert.rejects(old.bot.api.get_group_info(41))
  await assert.rejects(old.bot.setGroupAddRequest('old', false))
  const actions = ['upload_group_file', 'send_group_msg', 'delete_msg', 'set_group_card', 'get_group_info', 'set_group_add_request']
  assert.deepEqual(next.calls.filter(c => actions.includes(c.action)), [])
  await next.bot.pickGroup(41).sendMsg('ok')
  assert.equal(next.calls.at(-1).action, 'send_group_msg')
  await next.disconnect()
})

test('保留主账号缓存', async t => {
  const previous = { uin: Bot.uin, adapter: Bot.adapter, gl: Bot.gl, fl: Bot.fl, gml: Bot.gml }
  const main = {
    uin: 55,
    gl: new Map([[41, { group_id: 41 }]]),
    fl: new Map([[31, { user_id: 31 }]]),
    gml: new Map([[41, new Map([[55, { role: 'owner' }]])]])
  }
  const records = [main.gl.get(41), main.fl.get(31), main.gml.get(41)]
  Object.assign(Bot, main, { 55: main, adapter: [55] })
  t.after(() => {
    delete Bot[55]
    Object.assign(Bot, previous)
  })
  const { bot, disconnect } = await connect(t, 11)
  const verify = () => {
    assert.equal(main.gl.get(41), records[0])
    assert.equal(main.fl.get(31), records[1])
    assert.equal(main.gml.get(41), records[2])
  }
  verify()
  assert.equal(bot.gl.get(41).uin, 11)
  assert.equal(bot.gml.get(41).get(11).role, 'owner')
  await disconnect()
  verify()
})

test('共群索引接替', async t => {
  const first = await connect(t, 11)
  const second = await connect(t, 22)
  const verify = bot => {
    assert.equal(Bot.gl.get(41), bot.gl.get(41))
    assert.equal(Bot.fl.get(31), bot.fl.get(31))
    assert.equal(Bot.gml.get(41), bot.gml.get(41))
  }
  const updated = waitEvent(Bot, 'notice.group.admin')
  second.send({ self_id: 22, post_type: 'notice', notice_type: 'group_admin', sub_type: 'set', group_id: 41, user_id: 31 })
  await updated
  verify(first.bot)
  assert.equal(first.bot.pickMember(41, 31).role, 'member')
  assert.equal(second.bot.pickMember(41, 31).role, 'admin')
  first.bot.gml.clear()
  await first.disconnect()
  verify(second.bot)
  await second.disconnect()
  assert.equal(Bot.gl.size + Bot.fl.size + Bot.gml.size, 0)
})

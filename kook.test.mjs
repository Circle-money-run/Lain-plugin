import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { AccountStore } from './lib/config/accounts.js'
import Kook from './adapter/Kook/index.js'
import { createAPI } from './adapter/Kook/protocol.js'
import { buttons } from './adapter/QQBot/buttons.js'

const token = 'offline-test-secret'
const ok = data => Response.json({ code: 0, data })
function fixture (t, override) {
  const dir = mkdtempSync(join(tmpdir(), 'lain-kook-'))
  const requests = [], sockets = [], events = [], warnings = []
  globalThis.Bot = {
    adapter: ['other'], lain: { adapter: { Kook: {} } }, Buffer: async file => Buffer.from(file),
    emit: (name, event) => events.push([name, event])
  }
  globalThis.logger = { warn: text => warnings.push(text) }
  class Socket extends EventEmitter {
    sent = []
    constructor (url) {
      super()
      this.url = new URL(url)
      sockets.push(this)
    }
    packet (s, d, sn) { this.emit('message', Buffer.from(JSON.stringify({ s, d, sn }))) }
    send (data) { this.sent.push(JSON.parse(data)) }
    terminate () { this.closed = true; this.emit('close') }
  }
  const fetch = async (url, opts) => {
    const path = url.pathname.replace('/api/v3/', '')
    const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body
    requests.push({ path, url, opts, body })
    const custom = override?.(path, opts)
    if (custom) return custom
    const page = Number(url.searchParams.get('page'))
    switch (path) {
      case 'user/me': return ok({ id: opts.headers.Authorization.endsWith(token) ? '11' : '22', username: 'test' })
      case 'gateway/index': return ok({ url: 'wss://mock.invalid/?ticket=hidden' })
      case 'guild/list': return ok({ items: [{ id: '9' }] })
      case 'guild/view': return ok({ id: '9', name: 'guild', user_id: '21', welcome_channel_id: '42' })
      case 'channel/list': return ok({ items: [{ id: '42', name: 'main' }] })
      case 'guild/user-list': return ok({ items: [{ id: String(20 + page) }], meta: { page_total: 2 } })
      case 'guild-role/list': return ok({ items: [{ role_id: 7, permissions: 1 }] })
      case 'user-chat/list': return ok({ items: [{ code: 'abc', target_info: { id: '21' } }] })
      case 'direct-message/view': case 'message/view': return ok({ id: 'prev', author_id: '21', type: 1, content: 'history', channel_id: '42' })
      case 'asset/create': return ok({ url: 'https://cdn.invalid/file' })
      default: return ok({ msg_id: `m${requests.length}`, nonce: body?.nonce })
    }
  }
  const accounts = new AccountStore(join(dir, 'Account.yaml'))
  accounts.init()
  const client = new Kook({ accounts, Socket, fetch, heartbeat: 100, pong: 20, backoff: 10 })
  client.update(cfg => { cfg.bot = [{ token, id: 1 }] })
  t.after(async () => {
    await Promise.all([client.stop(token), client.stop('second')])
    rmSync(dir, { recursive: true })
    delete globalThis.Bot
    delete globalThis.logger
  })
  async function login () {
    const ready = client.connect(token)
    assert.equal(ready, client.connect(token))
    await tick()
    sockets[0].packet(1, { code: 0, session_id: 'session' })
    assert.equal(await ready, true)
    await tick()
    return Bot.ko_11
  }
  return { client, login, requests, sockets, events, warnings }
}

const group = {
  type: 9, channel_type: 'GROUP', author_id: '21', target_id: '42', msg_id: 'original',
  content: '(met)11(met) \\#hello', extra: {
    guild_id: '9', author: { id: '21', roles: [7] }, mention: ['11'],
    quote: { rong_id: 'prev', author: { id: '23' }, content: 'quoted' }
  }
}

test('real adapter: paged resources, ordered delivery, group replies, upload, recall and history', async t => {
  const { client, login, requests, sockets, events } = fixture(t)
  const bot = await login()
  assert.equal(client.config().bot[0].uin, 'ko_11')
  assert.deepEqual(await bot.getGroupList(), ['ko_42'])
  assert.equal((await bot.pickGroup('42').getMemberMap()).size, 2)
  const [ws] = sockets
  ws.packet(0, { ...group, msg_id: 'second' }, 2)
  ws.packet(0, group, 1)
  ws.packet(0, group, 1)
  ws.packet(0, { ...group, author_id: '11' }, 3)
  await tick()
  assert.deepEqual(events.map(([, e]) => e.message_id), ['original', 'second'])
  const e = events[0][1]
  assert.equal(e.atme, true)
  assert.equal(e.raw_message, '#hello')
  assert.equal(e.member.is_owner && e.member.is_admin, true)
  assert.equal(e.source.user_id, 'ko_23')
  const sent = await e.reply([{ type: 'at', qq: 'ko_21' }, 'ok', { type: 'image', file: Buffer.from('img') }], true)
  assert.equal(sent.message_id.length, 3)
  const creates = requests.filter(r => r.path === 'message/create')
  assert.deepEqual(creates.map(r => r.body.content), ['(met)21(met)', 'ok', 'https://cdn.invalid/file'])
  assert.ok(creates.every(r => r.body.quote === 'original' && r.body.target_id === '42' && !r.body.temp_target_id))
  assert.equal(await requests.find(r => r.path === 'asset/create').body.get('file').text(), 'img')
  assert.equal(bot.stat.send_img_cnt, 1)
  await e.recall()
  assert.deepEqual(requests.at(-1).body, { msg_id: 'original' })
  assert.equal((await e.group.getChatHistory('prev'))[0].raw_message, 'history')
  assert.ok(requests.every(r => r.opts.headers.Authorization === `Bot ${token}` && r.opts.redirect === 'error'))
  assert.equal(requests[1].url.searchParams.get('compress'), '0')
})

test('private cards, shared buttons, callback event, file, history, edits and notices', async t => {
  const { client, login, requests, sockets, events } = fixture(t)
  await login()
  client.update(cfg => { cfg.sendCard = cfg.sendButton = true })
  const [ws] = sockets
  const card = [{ modules: [{ type: 'container', elements: [{ type: 'image', src: 'pic' }] }, { type: 'file', src: 'doc' }] }]
  ws.packet(0, { ...group, channel_type: 'PERSON', type: 10, extra: {}, content: JSON.stringify(card) }, 1)
  await tick()
  const e = events[0][1]
  assert.deepEqual(e.message.map(i => i.type), ['image', 'file'])
  const result = await e.reply(['hello', { type: 'file', name: 'a.txt', file: Buffer.from('file') }, buttons([[{ text: 'go', input: '#go', send: true }]])], true)
  const req = requests.at(-1)
  assert.equal(req.path, 'direct-message/create')
  assert.equal(req.body.target_id, '21')
  const modules = JSON.parse(req.body.content)[0].modules
  assert.deepEqual(modules.map(m => m.type), ['section', 'file', 'action-group'])
  await e.friend.recallMsg(result)
  assert.equal(requests.at(-1).path, 'direct-message/delete')
  assert.equal((await e.friend.getChatHistory('prev'))[0].message_type, 'private')
  assert.equal(requests.at(-1).url.searchParams.get('chat_code'), 'abc')
  const system = (sn, type, body) => ws.packet(0, { type: 255, extra: { type, body } }, sn)
  system(2, 'message_btn_click', { user_id: '21', target_id: '42', channel_type: 'GROUP', msg_id: 'card', value: modules[2].elements[0].value })
  system(3, 'deleted_private_message', { author_id: '21', msg_id: 'm' })
  system(4, 'updated_message', { msg_id: 'prev' })
  await tick()
  assert.equal(events[1][1].raw_message, '#go')
  assert.equal(events[1][1].group_id, 'ko_42')
  assert.equal(events[2][0], 'notice')
  assert.equal(events[2][1].notice_type, 'friend')
  assert.equal(events[3][1].raw_message, 'history')
})

test('heartbeat, gap, pong timeout, resume ACK, server reset, stale frames and manual stop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { login, sockets, events, client, requests } = fixture(t)
  const bot = await login()
  const [ws] = sockets
  ws.packet(0, group, 1)
  ws.packet(0, group, 3)
  t.mock.timers.tick(100)
  assert.deepEqual(ws.sent, [{ s: 2, sn: 1 }])
  ws.packet(3)
  t.mock.timers.tick(100)
  assert.equal(ws.sent.length, 2)
  t.mock.timers.tick(20)
  assert.equal(client.status(token), '重连中')
  t.mock.timers.tick(10)
  await tick()
  const resume = sockets[1]
  assert.equal(resume.url.searchParams.get('sessionId'), 'session')
  assert.equal(resume.url.searchParams.get('sn'), '1')
  resume.packet(6, { session_id: 'new' })
  ws.packet(0, group, 2)
  resume.packet(0, group, 2)
  await tick()
  assert.equal(events.length, 2)
  resume.packet(5, {})
  t.mock.timers.tick(10)
  await tick()
  assert.equal(sockets[2].url.searchParams.has('resume'), false)
  sockets[2].packet(1, { code: 0, session_id: 'fresh' })
  sockets[2].emit('error', Error(token))
  await bot.stop()
  t.mock.timers.tick(100000)
  assert.equal(sockets.length, 3)
  assert.deepEqual(Bot.adapter, ['other'])
  assert.equal(requests.at(-1).path, 'user/offline')
  assert.equal(client.status(token), '离线')
})

test('two accounts are independent; rejected HELLO does not retry or leak credentials', async t => {
  const { client, sockets, warnings } = fixture(t)
  client.update(cfg => { cfg.bot = [{ token }, { token: 'second' }] })
  const ready = client.autoConnect()
  await tick()
  sockets[0].packet(1, { code: 40101, message: token })
  sockets[1].packet(1, { code: 0, session_id: 'ok' })
  assert.deepEqual(await ready, [false, true])
  assert.deepEqual(Bot.adapter, ['other', 'ko_22'])
  assert.equal(client.status(token), '离线')
  assert.equal(warnings.join().includes(token), false)
  await Bot.ko_22.stop()
  assert.equal(sockets[1].closed, true)
})

test('REST failures are sanitized, nonce is checked and pending login can be cancelled', async t => {
  for (const fetch of [async () => { throw Error(token) }, async () => new Response(token, { status: 401 }),
    async () => Response.json({ code: 40000, message: token }), async () => new Response(token),
    async () => ok({ msg_id: 'm', nonce: 'wrong' })]) {
    const api = createAPI(token, { fetch })
    await assert.rejects(api.message.create(9, '42', 'msg'), err => !err.stack.includes(token) && /KOOK/.test(err.message))
  }
  let finish
  const { client, sockets } = fixture(t, path => path === 'user/me' && new Promise(resolve => { finish = resolve }))
  const ready = client.connect(token)
  await client.stop(token)
  finish(ok({ id: '11' }))
  assert.equal(await ready, false)
  await tick()
  assert.equal(sockets.length, 0)
})

test('transient identity failure retries, offline endpoint failure cannot leave a live account', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let first = true
  const { client, sockets, warnings } = fixture(t, path => {
    if (path === 'user/me' && first) {
      first = false
      return new Response(token, { status: 503 })
    }
    if (path === 'user/offline') return new Response(token, { status: 500 })
  })
  assert.equal(await client.connect(token), false)
  assert.equal(client.status(token), '重连中')
  t.mock.timers.tick(30000)
  await tick()
  sockets[0].packet(1, { code: 0, session_id: 'ok' })
  assert.equal(await client.connect(token), true)
  await client.stop(token)
  assert.equal(sockets[0].closed, true)
  assert.equal(Bot.ko_11, undefined)
  assert.equal(warnings.join().includes(token), false)
})

test('management commands use config order, not online order, and never echo tokens', async t => {
  globalThis.plugin = class { constructor (options) { Object.assign(this, options) } }
  t.after(() => { delete globalThis.plugin })
  const { kookCfg } = await import('./apps/kook.js')
  const { kook } = await import('./adapter/Kook/index.js')
  const cfg = { autoConnect: true, bot: [{ token }, { token: 'second' }] }
  const called = []
  t.mock.method(kook, 'config', () => cfg)
  t.mock.method(kook, 'stop', id => called.push(id))
  t.mock.method(kook, 'connect', id => called.push(id))
  const app = new kookCfg()
  assert.equal(app.rule[0].log, false)
  const e = { isMaster: true, raw_message: '#KOOK2下线', reply: text => text }
  assert.equal((await app.kookOffline(e)).includes('second'), false)
  assert.deepEqual(called, ['second'])
  e.raw_message = '#kook上线'
  await app.kookOnline(e)
  assert.deepEqual(called, ['second', token, 'second'])
  assert.equal(await app.kookOnline({ ...e, isMaster: false }), false)
  assert.equal((await app.kookCfg({ ...e, group_id: '42', raw_message: `#kook设置${token}` })).includes(token), false)
})

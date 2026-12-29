import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { WebSocketServer } from 'ws'
import { Client } from 'discord.js'
import { AccountStore } from './lib/config/accounts.js'
import { routes, transport } from './adapter/Discord/proxy.js'

test('Discord direct, REST proxy, CDN and signed attachments are isolated per client', async t => {
  assert.deepEqual(transport({}).options, {})
  assert.equal(routes({ reverseProxy: 'dc.example.org' }).api, 'https://dc.example.org/api')
  for (const proxy of ['socks5://localhost', 'https://example.org/path', 'http://user:secret@']) {
    assert.throws(() => routes({ proxy }), e => !e.message.includes('secret'))
  }
  const net = transport({ proxy: 'http://127.0.0.1:8800', reverseProxy: {
    api: 'https://dc.example.org/api/', cdn: 'https://dc.example.org/cdn', media: 'https://dc.example.org/media'
  } })
  const client = new Client({ intents: [], ...net.options })
  t.after(async () => { await client.destroy(); await net.close() })
  assert.equal(client.rest.options.api, 'https://dc.example.org/api')
  assert.equal(client.rest.agent.constructor.name, 'ProxyAgent')
  assert.equal(typeof client.options.ws.buildStrategy, 'function')
  assert.match(client.rest.cdn.avatar('123', 'hash'), /^https:\/\/dc.example.org\/cdn\/avatars\//)
  assert.equal(net.attachment('https://cdn.discordapp.com/a?signature=a%20b'), 'https://dc.example.org/cdn/a?signature=a%20b')
  assert.equal(net.attachment('https://media.discordapp.net/a'), 'https://dc.example.org/media/a')
  assert.equal(net.attachment('https://cdn.discordapp.com.other.invalid/a'), 'https://cdn.discordapp.com.other.invalid/a')
})

test('Discord SDK shard uses local reverse gateway for both initial and resume URL', { timeout: 5000 }, async t => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => { for (const ws of server.clients) ws.terminate(); server.close() })
  await once(server, 'listening')
  const gateway = `ws://127.0.0.1:${server.address().port}/gateway`
  const net = transport({ reverseProxy: { gateway } })
  for (const session of [null, { resumeURL: 'wss://resume.invalid' }]) {
    const strategy = net.options.ws.buildStrategy({
      options: { version: 10, encoding: 'json', retrieveSessionInfo: () => session },
      fetchGatewayInformation: async () => ({ url: 'wss://gateway.invalid' }), getShardCount: () => 1, emit () {}
    })
    await strategy.spawn([0])
    const shard = strategy.shards.get(0)
    const incoming = once(server, 'connection')
    shard.waitForEvent = async () => ({ ok: false })
    await shard.internalConnect()
    const [, req] = await incoming
    assert.equal(req.url, '/gateway?v=10&encoding=json')
    await once(shard.connection, 'open')
    shard.connection.onclose = null
    shard.connection.terminate()
  }
})

test('Discord proxy commands require private master and never echo credentials', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dc-proxy-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const accounts = new AccountStore(join(dir, 'Account.yaml'))
  accounts.init()
  const source = readFileSync(new URL('./apps/discord.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace('export class', 'class')
  const actions = []
  const Bot = { dc_1: { adapter: 'Discord', stop: async () => { actions.push('stop'); return true } } }
  class Discord {
    constructor (auto) { assert.equal(auto, false) }
    async connect (token) { actions.push(token); return true }
  }
  const app = runInNewContext(`${source}\nnew discordCfg()`, { accounts, routes, Discord, Bot, plugin: class { constructor ({ rule }) { this.rule = rule } } })
  const replies = []
  const run = (msg, extra = {}) => {
    const rule = app.rule.find(r => r.reg.test(msg))
    assert.equal(rule.log, false)
    return app[rule.fnc]({ isMaster: true, isPrivate: true, msg, reply: v => replies.push(v), ...extra })
  }
  const cmd = '#DC代理 http://user:hidden-secret@localhost:7890'
  await run(cmd, { isMaster: false })
  await run(cmd, { group_id: '123' })
  assert.equal(accounts.read('Discord').proxy, '')
  await run(cmd)
  await run('#DC反代 test.invalid')
  await run('#DC代理状态')
  assert.equal(accounts.read('Discord').reverseProxy, 'test.invalid')
  assert.match(accounts.read('Discord').proxy, /localhost/)
  assert.doesNotMatch(replies.join(''), /hidden-secret|localhost|test.invalid/)
  await run('#DC代理')
  await run('#DC反代')
  assert.equal(accounts.read('Discord').proxy, '')
  assert.equal(accounts.read('Discord').reverseProxy, '')
  assert.equal(accounts.read('Kook').proxy, undefined)
  accounts.update('Discord', cfg => { cfg.bot = [{ uin: 'dc_1', token: 'one' }, { token: 'two' }] })
  await run('#DC重连')
  assert.deepEqual(actions, ['stop', 'one', 'two'])
})

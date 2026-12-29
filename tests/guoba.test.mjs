import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import YAML from 'yaml'
import { supportGuoba } from '../guoba.support.js'
import { createConfigInfo } from '../lib/config/guoba.js'

const Result = { ok: () => true, error: message => ({ message }) }
function fixture (t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'lain-guoba-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = name => join(dir, `${name}.yaml`)
  const read = name => YAML.parse(fs.readFileSync(file(name), 'utf8'))
  for (const name of ['Config-Server', 'Config-Adapter', 'Config-other', 'token', 'Account']) {
    fs.copyFileSync(new URL(`../config/defSet/${name}.yaml`, import.meta.url), file(name))
  }
  fs.appendFileSync(file('token'), `  123456789:
    appid: '123456789'
    mode: webhook
    secret: hidden-secret
    smallbtn: false
    markdown: { mode: auto, type: 2, extra: kept }
    permissions: [hidden-role]
  '234567890': { appid: '234567890', token: hidden-token }
`)
  fs.writeFileSync(file('Account'), `Kook:
  bot: [{token: hidden-kook, uin: 12345678901234567890}]
  autoConnect: true
Discord:
  bot: [{token: hidden-dc, name: hidden-name}]
  proxy: http://user:hidden-pass@localhost:1234
  reverseProxy: dc.example.org
extension: retained
`)
  fs.writeFileSync(file('Config-Server'), `host: localhost
url: https://example.org
file_to_url_time: 42
Client: {qq: 123456, ws: 'wss://localhost/?access_token=hidden-ws', token: hidden-client}
`)
  const info = createConfigInfo(dir)
  const snapshot = () => fs.readdirSync(dir).map(f => [f, fs.statSync(join(dir, f)).ino, fs.readFileSync(join(dir, f), 'utf8')])
  return { file, read, snapshot, get: info.getConfigData, set: data => info.setConfigData(data, { Result }), schemas: info.schemas }
}

// 本机有锅巴时直接运行控制器中的两个纯函数，不加载服务、数据库或机器人。
const controller = new URL('../../Guoba-Plugin/server/controller/biz/PluginController.js', import.meta.url)
test('Guoba controller flattens the actual nested form, preserving subform rows', { skip: !fs.existsSync(controller) }, t => {
  const source = fs.readFileSync(controller, 'utf8')
  const helpers = source.slice(source.indexOf('function getFieldPath('), source.indexOf('export default class'))
  const flatten = Function(`${helpers}\nreturn flattenConfigData`)()
  const { schemas, get, set, snapshot, read } = fixture(t)
  assert.deepEqual(schemas, supportGuoba().configInfo.schemas)
  const data = get()
  assert.doesNotMatch(JSON.stringify([schemas, data]), /hidden-|12345678901234567890/)
  assert.equal(data.Server.baseUrl, 'https://example.org')
  assert.equal(data.Server.InvalidTime, 42)
  assert.equal(data.Server.Client.qq, '123456')
  assert.equal(data.QQBot.accounts[0].smallbtn, 'off')
  assert.equal(data.QQBot.accounts[1].smallbtn, 'inherit')
  const before = snapshot()
  const flat = flatten(data, schemas)
  assert.equal(flat['QQBot.accounts'][0].markdown.mode, 'auto')
  assert.equal(Object.keys(flat).length, schemas.filter(s => s.field).length)
  assert.deepEqual(flatten(flat, schemas), flat)
  assert.equal(set(flat), true)
  assert.deepEqual(snapshot(), before)
  data.Adapter.Stdin.state = false
  data.other.DelFileCron = '5 3 * * *'
  data.Server.port = 3955
  data.QQBot.accounts[0].markdown.inlineButtons = true
  assert.equal(set(flatten(data, schemas)), true)
  assert.deepEqual(get(), data)
  assert.equal(read('Config-Adapter').Stdin.state, false)
  assert.equal(read('Config-Server').Client.token, 'hidden-client')
})

test('partial QQBot edits preserve unknowns, permission data and unedited accounts', t => {
  const { get, set, file, read } = fixture(t)
  const before = read('token').token
  assert.equal(set({ QQBot: { smallbtn: true, accounts: [{ appid: '123456789', smallbtn: 'inherit', secret: 'bad', permissions: [], markdown: { mode: 'numeric', type: 4, mediaLimit: 80, guild: true } }] } }), true)
  const after = read('token').token
  assert.deepEqual(after['234567890'], before['234567890'])
  assert.deepEqual(after['123456789'], { appid: '123456789', mode: 'webhook', secret: 'hidden-secret', permissions: ['hidden-role'], markdown: { type: 4, extra: 'kept', mediaLimit: 80, guild: true } })
  assert.equal(get().QQBot.smallbtn, true)
  assert.equal(set({ 'QQBot.accounts': [{ appid: '234567890', smallbtn: 'on', 'markdown.mode': 'raw' }] }), true)
  assert.equal(read('token').token['234567890'].smallbtn, true)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file('token')).mode & 0o077, 0)
})

test('merged flags and reverse proxy string/object roundtrip without replacing bot lists', t => {
  const { get, set, file, read } = fixture(t)
  assert.equal(set({ 'Kook.sendCard': true, 'Discord.sendButton': true, 'Discord.proxy': '', 'Discord.reverseProxy.api': 'new.example.org', 'Discord.bot': [] }), true)
  const first = read('Account')
  assert.equal(first.Discord.reverseProxy, 'new.example.org')
  assert.equal(first.Discord.sendButton, true)
  assert.equal(first.Kook.sendCard, true)
  assert.equal(first.extension, 'retained')
  assert.equal(first.Discord.bot[0].token, 'hidden-dc')
  assert.equal(first.Discord.proxy, 'http://user:hidden-pass@localhost:1234')
  assert.equal(set({ Discord: { reverseProxy: { gateway: 'wss://gw.example.org', cdn: 'cdn.example.org' } } }), true)
  assert.equal(set({ 'Discord.reverseProxy.media': 'media.example.org', 'Discord.reverseProxy.api': 'rest.example.org' }), true)
  assert.deepEqual(get().Discord.reverseProxy, { api: 'rest.example.org', gateway: 'wss://gw.example.org', cdn: 'cdn.example.org', media: 'media.example.org' })
  const raw = fs.readFileSync(file('Account'), 'utf8')
  assert.match(raw, /12345678901234567890/)
  fs.writeFileSync(file('Account'), raw.replace('user:hidden-pass@', ''))
  assert.equal(set({ 'Discord.proxy': 'https://proxy.example.org:123' }), true)
  assert.equal(get().Discord.proxy, 'https://proxy.example.org:123')
  if (process.platform !== 'win32') assert.equal(fs.statSync(file('Account')).mode & 0o077, 0)
})

test('validation rejects the entire submission before writing and errors never echo credentials', t => {
  const { snapshot, set, file, get } = fixture(t)
  const before = snapshot()
  for (const invalid of [
    { 'Server.port': 65536 }, { 'Server.host': 'bad host' }, { 'Server.InvalidTime': 0 }, { 'Server.Client.ws': 'http://bad' },
    { 'other.ImgQuality': 1 }, { 'other.DelFileCron': '99 99 * * *' }, { 'other.WhiteLink': ['javascript:bad'] },
    { 'Kook.autoConnect': 'false' }, { 'Discord.proxy': 'https://user:hidden-pass@localhost' }, { 'Discord.proxy': 'http://localhost' },
    { 'Discord.reverseProxy.gateway': 'file:///bad' }, { 'Discord.reverseProxy.cdn': 'wss://bad' },
    ...[{ appid: '999' }, { smallbtn: 'bad' }, { 'markdown.mode': 'bad' }, { 'markdown.id': 'bad' }, { 'markdown.ackTimeout': 2501 }, { 'markdown.mediaLimit': 101 }].map(row => ({ 'QQBot.accounts': [{ appid: '123456789', ...row }] }))
  ]) {
    const result = set({ 'Adapter.Stdin.name': '新昵称', ...invalid })
    assert.ok(result.message)
    assert.doesNotMatch(result.message, /hidden-/)
  }
  assert.equal(set({ 'Server.Client.token': 'bad', 'Kook.bot': [], 'Server.port': null, 'other.WhiteLink': [], 'Discord.proxy': ' ', 'QQBot.accounts': [], '../bad': true }), true)
  assert.deepEqual(snapshot(), before)
  fs.writeFileSync(file('token'), 'secret: [hidden-broken')
  assert.throws(get, err => !err.message.includes('hidden-'))
  assert.doesNotMatch(set({ 'Server.port': 1234 }).message, /hidden-/)
})

test('legacy adapter settings preserve local Shamrock credentials', t => {
  const { file, read, get, set } = fixture(t)
  const cfg = read('Config-Adapter')
  cfg.Shamrock = { token: 'hidden-local', githubKey: 'hidden-key' }
  fs.writeFileSync(file('Config-Adapter'), YAML.stringify(cfg))
  assert.doesNotMatch(JSON.stringify(get()), /hidden-/)
  assert.equal(set({ 'Adapter.ComWeChat.autoFriend': 0, 'Adapter.WeXin.autoFriend': 0, 'Adapter.Shamrock.baseUrl': 'http://localhost:5700', 'Adapter.Shamrock.token': 'ignored' }), true)
  const saved = read('Config-Adapter')
  assert.equal(saved.ComWeChat.autoFriend, 0)
  assert.equal(saved.WeXin.autoFriend, 0)
  assert.deepEqual(saved.Shamrock, { ...cfg.Shamrock, baseUrl: 'http://localhost:5700' })
})

test('nested edits retain defaults on disk and respect the shared Account lock', t => {
  const { file, get, set, read, snapshot } = fixture(t)
  const data = get()
  const initial = snapshot()
  assert.equal(set(data), true)
  assert.deepEqual(snapshot(), initial)
  assert.equal(set({ other: { WhiteLink: ['https://safe.example'], ImgQuality: 125 }, Server: { Client: { qq: '7654321' }, port: 8888 }, QQBot: { accounts: [{ appid: '234567890', markdown: { id: '123456789_1234567890', mode: 'template' } }] } }), true)
  assert.equal(read('Config-Server').Client.ws, 'wss://localhost/?access_token=hidden-ws')
  assert.equal(read('Config-Server').baseUrl, undefined)
  assert.deepEqual(read('token').token['234567890'].markdown, { id: '123456789_1234567890', mode: 'template' })
  assert.equal(get().other.ImgQuality, 125)
  const lock = file('Account') + '.lock'
  fs.mkdirSync(lock)
  assert.ok(set({ 'Kook.autoConnect': false }).message)
  assert.equal(read('Account').Kook.autoConnect, true)
  fs.rmdirSync(lock)
})

test('QQBot 按钮优先级按账号回显、校验并保存，不改其他账号和密钥', t => {
  const { get, set, read } = fixture(t)
  const before = read('token').token
  assert.equal(get().QQBot.accounts[0].button.priority, 'custom')
  for (const priority of ['native', 'merge', 'customOnly', 'nativeOnly', 'off', 'custom']) {
    assert.equal(set({ 'QQBot.accounts': [{ appid: '123456789', 'button.priority': priority }] }), true)
    assert.equal(get().QQBot.accounts[0].button.priority, priority)
    assert.deepEqual(read('token').token, { ...before, 123456789: { ...before['123456789'], button: { priority } } })
  }
  assert.notEqual(set({ QQBot: { accounts: [{ appid: '123456789', button: { priority: 'bad' } }] } }), true)
  assert.equal(read('token').token['123456789'].button.priority, 'custom')
})

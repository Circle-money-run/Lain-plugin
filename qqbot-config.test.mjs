import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import YAML from './model/YamlHandler.js'
import { modeFor } from './adapter/QQBot/markdown.js'

// Load the real plugin rules without starting the host or its config watchers.
const configUrl = new URL('./apps/config.js', import.meta.url)
const configSource = readFileSync(configUrl, 'utf8')
const [, commonPath] = configSource.match(/^import common from '([^']+)'/m)
const { default: common } = await import(new URL(commonPath, configUrl))
const source = configSource
  .replace(/^import .*$/gm, '').replace('export class adapter', 'class adapter')
const first = '123456789'
const second = '1234567890'
const id = '123456789_1234567890'

function fixture (t) {
  const dir = mkdtempSync(join(tmpdir(), 'lain-md-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'token.yaml')
  const initial = {
    [first]: { appid: first, mode: 'webhook', secret: 'hidden-key', token: 'hidden-token', markdown: { type: 0, id: 'old', media: true } },
    [second]: { appid: second, mode: 'websocket', markdown: { type: 3, text: 'body' } }
  }
  writeFileSync(path, JSON.stringify({ token: initial }))
  const getToken = () => new YAML(path).get('token')
  const replies = []
  const bot = runInNewContext(`${source}\nnew adapter()`, {
    YAML, modeFor, lain: { _pathCfg: dir }, Cfg: { getToken },
    common,
    plugin: class {
      constructor ({ rule }) { this.rule = rule }
      reply (text) { replies.push(text); return text }
    }
  })
  function send (msg, adapter = 'QQBot', self_id = Number(first), event = {}) {
    bot.e = { msg, adapter, self_id, isPrivate: true, user_id: 45678, ...event }
    const route = bot.rule.find(r => r.reg.test(msg))
    if (!route) return undefined
    assert.equal(route.permission, 'master')
    return bot[route.fnc]()
  }
  return { send, getToken, initial, path, replies }
}

test('current bot: string modes preserve type, template and connection; numeric modes remove mode', async t => {
  const { send, getToken, initial } = fixture(t)
  for (const mode of ['auto', 'raw', 'template', 'legacy']) {
    assert.match(await send(`#qqBOTmD ${mode.toUpperCase()}`), new RegExp(`当前模式: ${mode}`))
    const expected = structuredClone(initial)
    expected[first].markdown.mode = mode
    assert.deepEqual(getToken(), expected)
  }
  for (let type = 0; type <= 4; type++) {
    await send('#QQ群markdownAuto')
    assert.match(await send(`#QQBotMD${type}`), new RegExp(`当前模式: type ${type}`))
    const expected = structuredClone(initial)
    expected[first].markdown.type = type
    assert.deepEqual(getToken(), expected)
  }
})

test('explicit target, both colons, template feedback and private account list', async t => {
  const { send, getToken, initial, replies } = fixture(t)
  assert.match(await send(`#QQ频道MarkDown ${second}：RAW`, 'Other'), /当前模式: raw/)
  assert.match(await send(`#QQ群设置MD ${second}:${id}`), /当前模式: raw/)
  const expected = structuredClone(initial)
  Object.assign(expected[second].markdown, { mode: 'raw', id })
  assert.deepEqual(getToken(), expected)
  await send('#QQBot账号')
  const list = replies.at(-1)
  assert.match(list, /Webhook.*Markdown 模式: type 0/)
  assert.match(list, /Websocket.*Markdown 模式: raw/)
  assert.doesNotMatch(list, /hidden-key|hidden-token/)
  assert.match(await send(`#QQBotMD ${second}:4`, 'Other'), /当前模式: type 4/)
  assert.deepEqual(getToken()[second].markdown, { type: 4, text: 'body', id })
})

test('template ID keeps explicit mode and only promotes old numeric zero', async t => {
  const { send, getToken } = fixture(t)
  await send('#QQBotMD legacy')
  assert.match(await send(`#QQBot设置markdown ${id}`), /当前模式: legacy/)
  assert.deepEqual(getToken()[first].markdown, { type: 0, id, media: true, mode: 'legacy' })
  await send('#QQBotMD 0')
  assert.match(await send(`#QQBot设置MD ${first}：${id}`), /当前模式: type 1/)
  assert.equal(getToken()[first].markdown.type, 1)
})

test('invalid values, missing or unknown accounts never write', async t => {
  const { send, path } = fixture(t)
  const before = readFileSync(path, 'utf8')
  for (const arg of ['', '5', '-1', '01', '1.5', 'true', 'rawx', ':auto', 'constructor:raw', `${first}:`, `${first}:2:3`]) {
    await send(`#QQBotMD ${arg}`)
  }
  assert.match(await send('#QQBotMD raw', 'Other'), /指定 AppID/)
  assert.match(await send('#QQBotMD 999：auto'), /不存在/)
  assert.match(await send('#QQBotMD 2', 'QQBot', '999'), /不存在/)
  await send(`#QQBot设置MD __proto__:${id}`)
  await send(`#QQBot设置MD ${id}bad`)
  assert.equal(readFileSync(path, 'utf8'), before)
})

test('master small buttons: current and explicit accounts, false and reset to global', async t => {
  const { send, path, getToken, initial } = fixture(t)
  new YAML(path).set('smallbtn', true)
  assert.match(await send('#QQBot小按钮 关'), /123456789 .*当前: 关/)
  assert.equal(getToken()[first].smallbtn, false)
  assert.match(await send(`#qqbot小按钮 ${second}:开`, 'Other'), /当前: 开/)
  assert.equal(getToken()[second].smallbtn, true)
  assert.match(await send('#QQ群小按钮 默认'), /跟随全局.*当前: 开/)
  assert.match(await send(`#QQ频道小按钮 ${second}：默认`), /跟随全局/)
  assert.deepEqual(getToken(), initial)
  assert.equal(new YAML(path).get('smallbtn'), true)
  const before = readFileSync(path, 'utf8')
  assert.match(await send('#QQBot小按钮 开', 'Other'), /指定 AppID/)
  assert.match(await send('#QQBot小按钮 999:关'), /不存在/)
  for (const arg of ['false', '开关', ':开', 'constructor:开', '']) await send(`#QQBot小按钮 ${arg}`)
  assert.equal(readFileSync(path, 'utf8'), before)
})


test('group account list uses the imported host helper and only the requesting friend on this bot', async t => {
  assert.equal(typeof common.relpyPrivate, 'function')
  const { send, replies } = fixture(t)
  const delivered = []
  const user_id = 45678
  const self = 98765
  const group = { isPrivate: false, isGroup: true, user_id }
  const fl = new Map([[user_id, { nickname: 'owner' }]])
  globalThis.logger = { mark () {} }
  globalThis.Bot = { fl, [self]: { pickUser: uid => ({
    async sendMsg (text) { delivered.push({ uid, text }); return { message_id: 1 } }
  }) } }
  t.after(() => { delete globalThis.Bot; delete globalThis.logger })
  await send('#QQBot账号', 'Other', self, group)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].uid, user_id)
  assert.match(delivered[0].text, /共 2 个账号/)
  assert.doesNotMatch(delivered[0].text, /hidden-key|hidden-token/)
  assert.deepEqual(replies, [])

  Bot[self].pickUser = () => ({ async sendMsg () { throw Error('hidden-key') } })
  await send('#QQ群账号', 'Other', self, group)
  fl.clear()
  await send('#QQ频道账号', 'Other', self, group)
  assert.deepEqual(replies, Array(2).fill('私聊发送失败，请直接私聊机器人查看。'))
})

test('private session uses original reply and does not forward failed payloads', async t => {
  const { send, replies } = fixture(t)
  let payload
  await send('#QQBot账号', 'QQBot', first, { user_id: 'openid', async replyNew (text) { payload = text } })
  assert.match(payload, /共 2 个账号/)
  assert.deepEqual(replies, [])
  await send('#QQBot账号', 'QQBot', first, { async replyNew () { throw Error('hidden-token') } })
  assert.deepEqual(replies, ['私聊发送失败，请直接私聊机器人查看。'])
})

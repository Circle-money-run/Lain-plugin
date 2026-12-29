import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import YAML from './model/YamlHandler.js'
import { modeFor } from './adapter/QQBot/markdown.js'

// Load the real plugin rules without starting the host or its config watchers.
const source = readFileSync(new URL('./apps/config.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace('export class adapter', 'class adapter')
const first = '123456789'
const second = '1234567890'
const id = '123456789_1234567890'

function fixture (t) {
  const dir = mkdtempSync(join(tmpdir(), 'lain-md-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'token.yaml')
  const initial = {
    [first]: { appid: first, mode: 'webhook', secret: 'hidden-key', markdown: { type: 0, id: 'old', media: true } },
    [second]: { appid: second, mode: 'websocket', markdown: { type: 3, text: 'body' } }
  }
  writeFileSync(path, JSON.stringify({ token: initial }))
  const getToken = () => new YAML(path).get('token')
  const bot = runInNewContext(`${source}\nnew adapter()`, {
    YAML, modeFor, lain: { _pathCfg: dir }, Cfg: { getToken },
    common: { relpyPrivate: (_, text) => text },
    plugin: class {
      constructor ({ rule }) { this.rule = rule }
      reply (text) { return text }
    }
  })
  function send (msg, adapter = 'QQBot', self_id = Number(first)) {
    bot.e = { msg, adapter, self_id }
    const route = bot.rule.find(r => r.reg.test(msg))
    if (!route) return undefined
    assert.equal(route.permission, 'master')
    return bot[route.fnc]()
  }
  return { send, getToken, initial, path }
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
  const { send, getToken, initial } = fixture(t)
  assert.match(await send(`#QQ频道MarkDown ${second}：RAW`, 'Other'), /当前模式: raw/)
  assert.match(await send(`#QQ群设置MD ${second}:${id}`), /当前模式: raw/)
  const expected = structuredClone(initial)
  Object.assign(expected[second].markdown, { mode: 'raw', id })
  assert.deepEqual(getToken(), expected)
  const list = await send('#QQBot账号')
  assert.match(list, /Webhook.*Markdown 模式: type 0/)
  assert.match(list, /Websocket.*Markdown 模式: raw/)
  assert.doesNotMatch(list, /hidden-key/)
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

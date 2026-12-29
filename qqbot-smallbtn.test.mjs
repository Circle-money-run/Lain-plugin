import * as buttonPolicy from './adapter/QQBot/buttons.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import '@windtrace/qq-group-bot'
import api from '@windtrace/qq-group-bot/lib/api/message.js'
import { buttons } from './adapter/QQBot/buttons.js'
import * as markdown from './adapter/QQBot/markdown.js'

// Use real adapter methods and SDK Sender, without booting Yunzai or opening a socket.
const load = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^import .*$/gm, '')
const adapter = load('./adapter/QQBot/index.js').replace('export default class', 'class')
const cfg = load('./lib/config/config.js').replace('export default new Cfg()', 'Object.create(Cfg.prototype)')
const message = [{ type: 'text', text: 'hi' }, ...buttons([{ text: 'ok', style: 3 }])]
function fixture (mode = 'raw') {
  const config = { appid: '123', markdown: { mode, id: 'md-id' } }
  const global = { token: { 123: structuredClone(config) } }
  const Bot = { 123: { config, adapter: 'QQBot' }, getUrls: () => [], HandleURL: text => [{ type: 'text', text }] }
  const Cfg = runInNewContext(cfg, { Bot })
  Cfg.getConfig = name => { assert.equal(name, 'token'); return global }
  const common = { info: () => {}, array: data => [data].flat(), MsgTotal: async () => {} }
  const Adapter = runInNewContext(`${adapter}\nadapterQQBot`, { Bot, Cfg, common, lain: {}, Button: [], ...buttonPolicy, ...markdown })
  const sent = []
  const sdk = { ...api, config, request: { post (url, body) {
    sent.push({ url, ...JSON.parse(JSON.stringify(body)) })
    return { data: { id: 'sent' } }
  } } }
  const client = new Adapter(sdk)
  client.send_count = () => {}
  const e = { bot: Bot[123], message_type: 'group', group_id: 'group', user_id: 'user', message_id: 'msg' }
  return { client, config, global, sent, e, Cfg, sdk }
}

for (const mode of ['raw', 'template']) {
  test(`${mode}: active and passive group/private SDK POST bodies preserve colors and references`, async () => {
    const { global, client, e, sent } = fixture(mode)
    global.smallbtn = true
    await client.sendGroupMsg('group', message)
    await client.sendFriendMsg('user', message, { event_id: 'event' })
    await client.sendReplyMsg(e, message)
    await client.sendReplyMsg({ ...e, message_type: 'private', group_id: undefined }, message)
    assert.deepEqual(sent.map(p => p.url), ['groups/group', 'users/user', 'groups/group', 'users/user'].map(v => `/v2/${v}/messages`))
    assert.equal(sent[1].event_id, 'event')
    for (const [i, body] of sent.entries()) {
      assert.equal(body.msg_id, i >= 2 ? 'msg' : undefined)
      assert.equal(body.msg_type, 2)
      assert.equal(body.keyboard.bot_appid, '123')
      assert.deepEqual(body.keyboard.content.style, { font_size: 'small' })
      assert.equal(body.keyboard.content.rows[0].buttons[0].render_data.style, 3)
      assert.equal(body.smallbtn, undefined)
      if (mode === 'template') assert.equal(body.markdown.custom_template_id, 'md-id')
      else assert.equal(body.markdown.content, 'hi')
    }
  })
}

test('one-shot boolean > account > global > off, including reload and split replies', async () => {
  const { global, client, e, sent, Cfg } = fixture()
  const reply = () => client.sendReplyMsg(e, message)
  await reply()
  global.smallbtn = true
  global.token[123].smallbtn = false
  Cfg.change_token()
  await reply()
  e.smallbtn = true
  await client.sendReplyMsg(e, [...message, ...message])
  await reply()
  delete global.token[123].smallbtn
  Cfg.change_token()
  await reply()
  global.token[123].smallbtn = true
  Cfg.change_token()
  e.smallbtn = false
  await reply()
  await reply()
  assert.deepEqual(sent.map(p => !!p.keyboard.content.style), [false, false, true, true, false, true, false, true])
})

test('manual keyboards, keyboard IDs and plain text are untouched', async () => {
  const { config, client, sent } = fixture('legacy')
  config.smallbtn = true
  const content = { rows: [], style: { font_size: 'large', color: 'red' } }
  for (const keyboard of [{ content }, { id: 'keyboard-id' }]) {
    await client.sendFriendMsg('user', [{ type: 'markdown', content: 'hi' }, { type: 'keyboard', ...keyboard }])
    assert.deepEqual(sent.at(-1).keyboard, keyboard)
  }
  await client.sendGroupMsg('group', [message[0]])
  assert.equal(sent.at(-1).keyboard, undefined)
  assert.equal(sent.at(-1).content, 'hi')
})

test('auto retries a rejected raw message with the same one-shot size and template ID', async () => {
  const { client, e, sent, sdk } = fixture('auto')
  const post = sdk.request.post
  sdk.request.post = (...args) => {
    const result = post(...args)
    if (sent.length === 1) throw { detail: { status: 400, message: 'invalid markdown' } }
    return result
  }
  e.smallbtn = true
  await client.sendReplyMsg(e, message)
  await client.sendReplyMsg(e, message)
  assert.equal(sent[1].markdown.custom_template_id, 'md-id')
  assert.deepEqual(sent.map(p => p.keyboard.content.style?.font_size), ['small', 'small', undefined])
})

test('账号按钮热更新：关闭后保留正文，删除配置恢复规则优先', async () => {
  const { global, client, e, sent, Cfg } = fixture()
  client.button = async () => buttons([{ text: 'rule' }])
  global.token[123].button = { priority: 'off' }
  Cfg.change_token()
  await client.sendReplyMsg(e, message)
  assert.equal(sent[0].markdown.content, 'hi')
  assert.equal(sent[0].keyboard, undefined)
  delete global.token[123].button
  Cfg.change_token()
  await client.sendReplyMsg(e, message)
  assert.equal(sent[1].keyboard.content.rows[0].buttons[0].action.data, 'rule')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import '@windtrace/qq-group-bot'
import api from '@windtrace/qq-group-bot/lib/api/message.js'
import { existsSync } from 'node:fs'
import { buttons, compareRules, installButton, withQQButtons } from './adapter/QQBot/buttons.js'

// Load the actual adapter and common.array without starting the host or reading accounts.
const text = text => ({ type: 'text', text })
const raw = data => ({ type: 'raw', data })
const file = Buffer.from('private-image-bytes')
const image = { type: 'image', file }
globalThis.Bot = { HandleURL: s => [text(s)], getUrls: () => [] }
globalThis.logger = { info () {}, error () {}, debug () {} }
const modules = []
globalThis.testMenus = modules
globalThis.lain = {}
const hooks = registerHooks({
  resolve (name, context, next) {
    if (name === './plugins.js') return { shortCircuit: true, url: 'data:text/javascript,export default globalThis.testMenus' }
    if (name === '../../lib/config/config.js') return { shortCircuit: true, url: 'data:text/javascript,export default {Other:{},getConfig:()=>({})}' }
    if (['../../../../lib/config/config.js', '../../../../lib/puppeteer/puppeteer.js'].includes(name)) {
      return { shortCircuit: true, url: 'data:text/javascript,export default []' }
    }
    return next(name, context)
  }
})
const { default: Adapter } = await import('./adapter/QQBot/index.js')
globalThis.segment = { button: () => "" }
await import('./adapter/Bot/bot.js')
hooks.deregister()
delete globalThis.testMenus

function fixture (mode) {
  const posts = [], uploads = []
  const config = { appid: '123', markdown: { id: 'tpl', ...(typeof mode === 'number' ? { type: mode } : { mode }) } }
  const sdk = {
    ...api, config,
    async uploadMedia (...args) {
      uploads.push(args)
      return { file_info: `media-${uploads.length}` }
    },
    request: { post (url, body) {
      posts.push({ url, ...body })
      return { data: { id: `sent-${posts.length}` } }
    } }
  }
  const client = new Adapter(sdk)
  client.send_count = () => {}
  Bot[123] = { config, sdk }
  const e = { bot: Bot[123], message_type: 'group', group_id: '123-g', user_id: '123-u', message_id: 'source' }
  return { client, sdk, e, posts, uploads }
}

test('Sender alone ignores the wrapper; adapter routes the same Buffer through native upload in every mode', async () => {
  const msg = raw([image])
  const before = fixture('auto')
  await before.sdk.sendGroupMessage('g', msg)
  assert.equal(before.posts[0].msg_type, 0)
  assert.equal(before.posts[0].content, '')
  assert.equal(before.uploads.length, 0)
  for (const mode of [undefined, 0, 1, 2, 3, 4, 'legacy', 'auto', 'raw', 'template']) {
    const { client, e, posts, uploads } = fixture(mode)
    const result = await client.sendReplyMsg(e, msg, true)
    assert.equal(result.message_id, 'sent-1')
    assert.equal(posts.length, 1)
    assert.equal(uploads.length, 1)
    assert.equal(uploads[0][2], file)
    assert.deepEqual(uploads[0], ['g', 'group', file, 1, false, ''])
    assert.equal(posts[0].msg_type, 7)
    assert.equal(posts[0].media.file_info, 'media-1')
    assert.equal(posts[0].markdown, undefined)
    assert.equal(posts[0].msg_id, 'source')
    assert.equal(posts[0].message_reference.message_id, 'source')
    assert.ok(posts[0].msg_seq > 0)
  }
})

test('active and passive targets, object raw, native reply and button context', async () => {
  const { client, e, posts, uploads } = fixture('template')
  await client.sendGroupMsg('123-g', raw(image), { event_id: 'evt' })
  await client.sendFriendMsg('123-u', raw([{ type: 'reply', id: 'ref' }, image]))
  await client.sendReplyMsg({ ...e, group_id: undefined, message_type: 'private' }, raw(image))
  e.smallbtn = true
  await client.sendReplyMsg(e, [raw([text('caption'), image]), ...buttons([{ text: 'go', send: true }])])
  assert.deepEqual(posts.map(p => p.url), ['groups/g', 'users/u', 'users/u', 'groups/g'].map(path => `/v2/${path}/messages`))
  assert.deepEqual(uploads.map(a => a[1]), ['group', 'user', 'user', 'group'])
  assert.ok(posts.every(p => p.msg_type === 7))
  assert.equal(posts[0].event_id, 'evt')
  assert.equal(posts[1].message_reference.message_id, 'ref')
  assert.equal(posts[2].msg_id, 'source')
  assert.equal(posts[3].content, 'caption')
  assert.equal(posts[3].keyboard.content.style.font_size, 'small')
  assert.equal(posts[3].keyboard.content.rows[0].buttons[0].action.enter, false)
})

test('mixed order and sparse auto/template/plain fallback only retry the rejected suffix', async () => {
  const { client, sdk, e, posts } = fixture('auto')
  const post = sdk.request.post
  sdk.request.post = (...args) => {
    const result = post(...args)
    if ([5, 6].includes(posts.length)) throw { detail: { status: 400, message: 'invalid markdown' } }
    return result
  }
  await client.sendReplyMsg(e, [text('first'), raw([image, image, text('after')]), text('last'), { type: 'reply', event_id: 'event' }])
  assert.deepEqual(posts.map(p => p.msg_type), [2, 7, 7, 0, 2, 2, 0])
  assert.equal(posts[0].markdown.content, 'first')
  assert.equal(posts[3].content, 'after')
  assert.equal(posts[5].markdown.custom_template_id, 'tpl')
  assert.equal(posts[6].content, 'last')
  assert.ok(posts.every(p => p.event_id === 'event'))
})

test('empty or unsupported payloads never POST or expose bytes; unknown neighbors are ignored', async () => {
  const { client, e, posts, uploads } = fixture('legacy')
  const unknown = { type: 'unknown', file }
  for (const msg of [null, [], unknown, raw(null), raw([]), raw([null, unknown, text('')]), raw({ type: 'image', file: Buffer.alloc(0) }), raw({ type: 'reply', id: 'id' })]) {
    await assert.rejects(client.sendReplyMsg(e, msg), /^Error: QQBot 消息为空或没有支持的消息段$/)
  }
  assert.equal(posts.length, 0)
  assert.equal(uploads.length, 0)
  await client.sendGroupMsg('g', [unknown, text('before'), raw([unknown, image]), text('after')])
  assert.deepEqual(posts.map(p => p.content), ['before', '', 'after'])
})

test('a rejected native upload is not a Markdown fallback', async () => {
  const { client, sdk, e, posts, uploads } = fixture('auto')
  const upload = sdk.uploadMedia
  sdk.uploadMedia = async (...args) => {
    await upload(...args)
    throw { detail: { status: 400, message: 'invalid markdown' } }
  }
  await assert.rejects(client.sendReplyMsg(e, [text('first'), raw(image), text('last')]))
  assert.equal(posts.length, 1)
  assert.equal(uploads.length, 1)
})

const model = new URL('../miao-plugin/models/Button.js', import.meta.url)
const Button = existsSync(model) && (await import(model)).default

test('install only missing or empty button stubs; preserve real functions without probing', () => {
  let calls = 0
  const real = () => { calls++; return 'real' }
  for (const target of [{}, { button: () => '' }, { button: function () { return '' } }]) {
    installButton(target)
    assert.equal(target.button, segment.button)
  }
  const thirdParty = { button: real }
  installButton(thirdParty)
  assert.equal(thirdParty.button, real)
  assert.equal(calls, 0)
  const row = Array.from({ length: 4 }, (_, i) => ({ text: String(i) }))
  withQQButtons(() => {
    assert.deepEqual(segment.button(row), buttons([row]))
    assert.deepEqual(segment.button([[], row, [], row]), segment.button(row, row, []))
    assert.deepEqual(segment.button(row, 2), Bot.Button(row, 2))
    assert.deepEqual(Bot.Button(row).map(r => r.buttons.length), [3, 1])
    assert.deepEqual(segment.button([], []), [])
  })
})

test('real miao commands and concurrent non-QQ replies', { skip: !Button }, async () => {
  const pending = withQQButtons(async () => {
    await new Promise(resolve => setImmediate(resolve))
    for (const isSr of [true, false]) {
      const prefix = isSr ? '*' : '#'
      const b = new Button({ isSr })
      const bind = b.bindUid()[0].buttons[0].action
      assert.equal(bind.data, prefix + '绑定uid')
      assert.equal(bind.enter, false)
      assert.deepEqual(b.gacha().map(r => r.buttons.length), [2, 2, 2, 1])
      assert.equal(b.gacha().at(-1).buttons[0].action.data, prefix + '抽卡帮助')
      const chars = ['甲', '乙', '丙', '丁'].map(name => ({ name, abbr: name }))
      const list = b.profileList('123', chars)
      assert.deepEqual(list.map(r => r.buttons.length), [2, 2])
      assert.equal(list[1].buttons[1].action.data, prefix + '丁面板123')
      assert.equal(b.profileList('123')[0].buttons[0].action.data, prefix + '更新面板123')
    }
  })
  const empty = new Button().profile({ name: '甲' })
  assert.equal(empty, '')
  const { Converter } = await import('icqq/lib/message/converter.js')
  assert.equal(new Converter(['原消息', empty]).brief, '原消息')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const converted = new Converter([{ type: 'image', file: png }, empty])
  assert.equal(converted.imgs.length, 1)
  await converted.imgs[0].task
  await pending
})

test('real SDK event → miao profile → nested image reply → final keyboard', { skip: !Button }, async () => {
  globalThis.redis = { get () {}, keys: () => [], incr () {}, set () {} }
  Object.assign(lain, { info () {}, warn () {} })
  Bot.lain = { adapter: { QQBot: {} } }
  Bot.adapter = []
  for (const mode of [0, 1, 2, 3, 4, 'legacy', 'raw', 'auto', 'template']) {
    const { client, sdk, posts } = fixture(mode)
    const handlers = new Map()
    sdk.on = (name, fn) => handlers.set(name, fn)
    sdk.logger = { error: msg => assert.fail(msg) }
    client.getImage = async () => ({ type: 'image', file: 'https://example.org/img.png', width: 10, height: 10 })
    sdk.config.button = { priority: 'native' }
    client.button = async () => assert.fail('native 不应执行规则')
    await client.StartBot({ id: '123', username: 'test' })
    for (const group of [true, false]) {
      Bot.emit = async (name, e) => {
        assert.equal(name, 'message')
        await Promise.resolve()
        e.isSr = !group
        e.smallbtn = true
        return e.reply([image, new Button(e).profile({ name: '甲' }, '123')])
      }
      await handlers.get(group ? 'message.group' : 'message.private.friend')({
        message_type: group ? 'group' : 'private', group_id: group ? 'g' : undefined,
        user_id: 'u', message_id: 'source', message: [text('面板')]
      })
      assert.equal(posts.length, 1, String(mode))
      const post = posts.pop()
      assert.ok(post.media || post.markdown)
      const { rows, style } = post.keyboard.content
      assert.equal(style.font_size, 'small')
      assert.deepEqual(rows.map(r => r.buttons.length), [2, 2, 2, 2])
      const all = rows.flatMap(r => r.buttons)
      assert.deepEqual(all.map(b => b.id), Array.from('01234567'))
      assert.deepEqual(all.map(b => b.action.data), ['卡片123', '面板123', '排行', '圣遗物123', '图鉴', '攻略', '命座', '天赋'].map(s => (group ? '#甲' : '*甲') + s))
      assert.ok(all.every(b => b.action.enter === !group))
    }
  }
})

function conflict (t) {
  const calls = []
  const rule = (name, priority, path) => ({
    plugin: { _path: path, priority, rule: [{ reg: '^#test$', fnc: 'menu' }] },
    menu () { calls.push(name); return buttons([{ text: name }]) }
  })
  const local = rule('custom', 100, './plugins/Lain-plugin/plugins/button/local.js')
  modules.push(rule('built-in', 99, './plugins/Lain-plugin/lain.support.js'), local)
  modules.sort(compareRules)
  t.after(() => { modules.length = 0 })
  return { calls, local }
}
const commands = post => post.keyboard?.content?.rows.flatMap(row => row.buttons.map(b => b.action.data)) ?? []
const native = buttons([{ text: 'native' }])

test('六种优先级：用户目录覆盖内置、无匹配回退、保留正文、只执行一次', async t => {
  const { calls } = conflict(t)
  for (const [priority, expected] of Object.entries({ custom: ['custom'], native: ['native'], merge: ['custom', 'native'], customOnly: ['custom'], nativeOnly: ['native'], off: [] })) {
    for (const mode of ['raw', 'template', 'auto', 'legacy', 0, 1, 2, 3, 4]) {
      const { client, e, posts } = fixture(mode)
      e.bot.config.button = { priority }
      e.msg = '#test'
      calls.length = 0
      await client.sendReplyMsg(e, [text('body'), ...native])
      const context = `${mode} ${priority}`
      assert.deepEqual(posts.flatMap(commands), expected, context)
      assert.equal(posts.filter(p => p.content === 'body' || p.markdown?.content === 'body' || p.markdown?.params?.[0].values[0] === 'body').length, 1, context)
      assert.deepEqual(calls, expected.includes('custom') ? ['custom'] : [], context)
      e.msg = '#nothing'
      posts.length = 0
      await client.sendReplyMsg(e, [text('body'), ...native])
      assert.deepEqual(posts.flatMap(commands), ['off', 'customOnly'].includes(priority) ? [] : ['native'], context)
    }
  }
})

test('空行、坏正则、异常和非按钮不阻断后续；原生优先无原生时仍用规则', async t => {
  const { local, calls } = conflict(t)
  const { client, e, posts } = fixture('auto')
  e.msg = '#test'
  local.plugin.rule.unshift({ reg: '[', fnc: 'menu' }, { reg: '.', fnc: 'bad' }, { reg: '.', fnc: 'empty' })
  local.bad = async () => { throw new Error('bad rule') }
  local.empty = () => [text('wrong'), { type: 'button', buttons: [] }, { type: 'keyboard', content: { rows: [] } }]
  await client.sendReplyMsg(e, [text('a'), ...native, text('b'), ...native])
  assert.deepEqual(calls, ['custom'])
  assert.deepEqual(posts.map(commands), [['custom'], ['custom']])
  e.bot.config.button = { priority: 'native' }
  local.menu = () => []
  await client.sendReplyMsg(e, text('body'))
  assert.deepEqual(commands(posts.at(-1)), ['built-in'])
})

test('合并按群聊实际动作、权限去重，重排超过五行，保留手工样式并消除 ID 冲突', async t => {
  const { local } = conflict(t)
  const { client, e, posts } = fixture('raw')
  e.msg = '#test'
  e.bot.config.button = { priority: 'merge' }
  e.smallbtn = true
  local.menu = () => buttons([{ text: 'first', input: 'go', send: true }, { text: 'admin', input: 'go', admin: true }], 1)
  const rows = buttons([{ text: 'second', input: 'go' }, { text: 'admin', input: 'go', list: ['123-u'] }, { text: 'callback', data: 'go', type: 1 }, ...Array.from({ length: 30 }, (_, i) => ({ text: String(i) }))], 1).map(({ buttons }) => ({ buttons }))
  const content = { rows, style: { font_size: 'large' } }
  const before = structuredClone(content)
  await client.sendReplyMsg(e, [{ type: 'markdown', content: 'body' }, { type: 'keyboard', content }])
  assert.deepEqual(content, before)
  const result = posts[0].keyboard.content
  assert.deepEqual(result.style, content.style)
  assert.deepEqual(result.rows.map(r => r.buttons.length), [5, 5, 5, 5, 5])
  const all = result.rows.flatMap(r => r.buttons)
  assert.equal(new Set(all.map(b => b.id)).size, 25)
  assert.deepEqual(all.slice(0, 5).map(b => b.render_data.label), ['first', 'admin', 'admin', 'callback', '0'])
  assert.deepEqual(all[2].action.permission, { type: 0, specify_user_ids: ['u'] })
})

test('原始图片不触发规则；模板 ID 无法展开；先选按钮再做公开蓝字转换', async t => {
  const { calls } = conflict(t)
  const { client, e, posts } = fixture('raw')
  e.msg = '#test'
  await client.sendReplyMsg(e, raw(image))
  assert.deepEqual(calls, [])
  assert.equal(posts[0].msg_type, 7)
  const msg = [{ type: 'markdown', content: 'body' }, { type: 'keyboard', id: 'opaque' }]
  for (const priority of ['native', 'merge', 'off']) {
    e.bot.config.button = { priority }
    await client.sendReplyMsg(e, msg)
    assert.equal(posts.at(-1).markdown.content, 'body')
  }
  assert.equal(posts[1].keyboard.id, 'opaque')
  assert.deepEqual(commands(posts[2]), ['custom'])
  assert.equal(posts[3].keyboard, undefined)
  e.bot.config.button.priority = 'merge'
  e.bot.config.markdown.inlineButtons = true
  await client.sendReplyMsg(e, [text('body'), ...buttons([{ text: 'private', admin: true }])])
  assert.match(posts.at(-1).markdown.content, /^body<qqbot-cmd-input text="custom"/)
  assert.deepEqual(commands(posts.at(-1)), ['private'])
})

test('数字 4 两个示例转换器只使用已选择的菜单，正文和按钮不重复', async t => {
  const { calls } = conflict(t)
  t.after(() => { delete Bot.Markdown; delete Bot.ContentToMarkdown })
  for (const name of ['纯文模板', '纯文模板-优化混排']) {
    await import(`./plugins/${name}.js`)
    const { client, e, posts } = fixture(4)
    e.msg = '#test'
    calls.length = 0
    await client.sendReplyMsg(e, [text('body'), ...native])
    assert.deepEqual(calls, ['custom'])
    assert.deepEqual(posts.flatMap(commands), ['custom'])
    assert.equal(posts[0].markdown.params[0].values[0], 'body')
  }
})

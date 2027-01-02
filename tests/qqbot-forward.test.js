import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { makeQQForward, planQQForward } from '../adapter/QQBot/forward.js'
import { deliver } from '../adapter/QQBot/markdown.js'
import { forwardPage, renderForward } from '../adapter/QQBot/forwardImage.js'

const stub = source => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true })
const hooks = registerHooks({
  resolve (name, context, next) {
    if (name.endsWith('/renderer/loader.js')) {
      return stub('export default { getRenderer: () => ({ browserInit: () => globalThis.forwardBrowser }) }')
    }
    if (name === '../../../../lib/puppeteer/puppeteer.js') return stub('export default {}')
    if (name === '../../lib/config/config.js') return stub('export default { get Server () { return globalThis.forwardServer }, getConfig: () => ({}) }')
    if (name.endsWith('/lib/config/config.js')) return stub('export default { getConfig: () => ({}), bot: {} }')
    if (name === './webhook.js') return stub('export function listenWebhook () {}')
    if (name === './events.js') return stub('export const cacheContact = () => {}; export const listen = () => {}; export const makeEvent = () => ({}); export const noticeTime = () => 0; export const sdkApi = () => ({})')
    if (name === './plugins.js') return stub('export default []')
    if (name === '../../model/dau.js') return stub('export const readDAU = async () => {}; export const recordDAU = async () => {}')
    if (name === 'silk-wasm') return stub('export const encode = async () => ({})')
    return next(name, context)
  }
})
const text = value => ({ type: 'text', text: value })
const format = async value => value
const appid = '100000001'
const avatar = 'https://cdn.example.test/bot.png'
const config = { appid, markdown: {}, other: { forwardMethod: 'split' } }
globalThis.Bot = {
  adapter: [],
  [appid]: { config, avatar },
  FormatFile: format,
  HandleURL: async value => [text(value)]
}
globalThis.logger = { info () {} }
const { default: common } = await import('../lib/common/common.js')
const { default: QQBot } = await import('../adapter/QQBot/index.js')
const { default: QQGuild } = await import('../adapter/QQBot/QQGuild.js')
let puppeteer
if (process.env.LAIN_TEST_CHROMIUM) ({ default: puppeteer } = await import('puppeteer'))
test.after(() => hooks.deregister())

const node = (message, nickname = '作者') => ({ nickname, time: 1700000000, message })
const pack = records => makeQQForward(records, common.makeForwardMsg)
const body = payload => [payload].flat().filter(item => item.type === 'text').map(item => item.text).join('')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIxoAAAAASUVORK5CYII=', 'base64')

test('兼容平铺和摘要，结构化转发保留重复节点、嵌套顺序和 Buffer', async () => {
  const records = [node(' 同一条 '), node(' 同一条 ')]
  const forward = await pack(records)
  assert.deepEqual(forward.msg, (await common.makeForwardMsg(records)).msg)
  assert.equal(forward.data.meta.detail.news[0].text, '1')
  forward.data.meta.detail.news = [{ text: '改过的摘要' }]
  const image = { type: 'image', file: png }
  const nested = [node([text('前'), forward, image, text('后')])]
  const envelope = await pack(nested)
  assert.equal(nested[0].message[1], forward)
  const build = async items => ({ Pieces: [items] })
  const split = await planQQForward(envelope, 'split', build)
  assert.deepEqual(split.Pieces.map(body), ['前', ' 同一条 ', ' 同一条 ', '', '后'])
  assert.equal(split.Pieces[3][0].file, png)
  const compat = await planQQForward(forward, undefined, build)
  assert.deepEqual([...compat.Pieces[0]], forward.msg)
  for (const wrapped of [{ type: 'xml', msg: [text('旧消息')] }, { test: true, data: { type: 'test' }, message: [text('旧消息')] }]) {
    const envelope = await pack([node(wrapped)])
    assert.deepEqual(envelope.msg, [text('旧消息')])
    assert.equal(body((await planQQForward(envelope, 'split', build)).Pieces[0]), '旧消息')
  }
})

test('深嵌套普通消息不受转发限制，循环结构和超限转发会拒绝编排', async () => {
  const build = async items => ({ Pieces: [items] })
  let plain = text('普通消息')
  for (let i = 0; i < 30; i++) plain = [plain]
  assert.equal(await planQQForward(plain, 'split', build), undefined)
  const cyclic = { type: 'node' }
  cyclic.data = [cyclic]
  await assert.rejects(planQQForward(cyclic, 'split', build), /嵌套过深/)
  await assert.rejects(pack(Array.from({ length: 201 }, () => node('内容'))), /节点过多/)
  const many = { type: 'node', data: Array.from({ length: 6 }, (_, i) => node(`节点${i}`)) }
  const merged = await planQQForward(many, 'split', build)
  assert.equal(merged.Pieces.length, 1)
  assert.equal(body(merged.Pieces[0]), Array.from({ length: 6 }, (_, i) => `节点${i}`).join('\n\n────────\n\n'))
})

test('合并转发主动发送和引用回复走原四种场景 SDK 入口', async () => {
  const calls = []
  const sdk = { config }
  for (const method of ['sendGroupMessage', 'sendPrivateMessage', 'sendGuildMessage', 'sendDirectMessage']) {
    sdk[method] = async (target, payload, source) => {
      calls.push({ method, target, payload, source })
      return { id: 'sent' }
    }
  }
  const qq = new QQBot(sdk)
  const guild = new QQGuild(sdk)
  const records = [node([text('第一条'), { type: 'reply', id: 'history' }]), node(text('第二条'))]
  const data = [text('开头'), await pack(records), text('结尾')]
  const modes = [
    ['sendGroupMessage', 'group', () => qq.sendGroupMsg(`${appid}-group`, data), () => qq.sendReplyMsg({ bot: { config }, message_id: 'current', message_type: 'group', group_id: `${appid}-group` }, data, true)],
    ['sendPrivateMessage', 'user', () => qq.sendFriendMsg(`${appid}-user`, data), () => qq.sendReplyMsg({ bot: { config }, message_id: 'current', message_type: 'private', user_id: `${appid}-user` }, data, true)],
    ['sendGuildMessage', 'channel', () => guild.sendGroupMsg('qg_guild-channel', data), () => guild.sendReplyMsg({ message_id: 'current', message_type: 'group', group_id: 'qg_guild-channel' }, data, true)],
    ['sendDirectMessage', 'session', () => guild.sendDirect('session', data), () => guild.sendReplyMsg({ message_id: 'current', message_type: 'private', data: { guild_id: 'session' } }, data, true)]
  ]
  for (const [method, target, active, reply] of modes) {
    for (const [send, expected] of [[active, undefined], [reply, 'current']]) {
      calls.length = 0
      assert.equal((await send()).message_id, 'sent')
      assert.deepEqual(calls.map(call => body(call.payload)), ['开头', '第一条', '第二条', '结尾'])
      for (const call of calls) {
        assert.equal(call.method, method)
        assert.equal(call.target, target)
        assert.equal(call.source.id, expected)
        assert.equal([call.payload].flat().find(item => item.type === 'reply')?.id, expected)
      }
    }
  }
  calls.length = 0
  await qq.sendGroupMsg(`${appid}-group`, [text('说明'), { type: 'node', data: records }, { type: 'reply', id: 'explicit' }])
  assert.deepEqual(calls.map(call => call.source.id), ['explicit', 'explicit', 'explicit'])
})

test('转发保留 Markdown 覆盖，菜单不重复，发送超时不重放', async () => {
  const attempts = []
  const qq = new QQBot({
    config,
    async sendGroupMessage (_, payload) {
      attempts.push(payload)
      if (attempts.length === 2) throw new Error('timeout')
      return { id: 'sent' }
    }
  })
  let menuCalls = 0
  qq.button = async () => { menuCalls++; return [] }
  const forward = await pack([node('甲'), node('乙'), node('丙')])
  const data = Object.assign([forward], { markdownMode: 'raw' })
  await assert.rejects(qq.sendGroupMsg(`${appid}-group`, data), /timeout/)
  assert.deepEqual(attempts.map(piece => piece[0].content), ['甲', '乙'])
  assert.equal(menuCalls, 1)
  const plain = await qq.getQQBot(Object.assign([forward], { markdownMode: 0 }), { bot: { config } })
  assert.deepEqual(plain.Pieces.map(body), ['甲', '乙', '丙'])
})

test('明确拒绝时只回退对应转发片，并继续发送后续节点', async () => {
  const attempts = []
  const qq = new QQBot({
    config,
    async sendGroupMessage (_, payload) {
      const piece = [payload].flat()[0]
      attempts.push([piece.type, piece.content ?? piece.text])
      if (attempts.length === 2) throw Object.assign(new Error('Markdown rejected'), { detail: { status: 400, code: 40035008 } })
      return { id: 'sent' }
    }
  })
  qq.button = async () => []
  const forward = await pack([node('甲'), node('乙'), node('丙')])
  await qq.sendGroupMsg(`${appid}-group`, Object.assign([forward], { markdownMode: 'raw' }))
  assert.deepEqual(attempts, [['markdown', '甲'], ['markdown', '乙'], ['text', '乙'], ['markdown', '丙']])
})

test('网页链接和卡片模式创建记录，频道走链接路径', async () => {
  globalThis.forwardServer = { baseUrl: 'https://public.example.test', forward: { enabled: true } }
  const records = []
  globalThis.redis = { async setEx (key, seconds, value) { records.push({ key, value }) } }
  const calls = []
  const sdk = { config }
  for (const method of ['sendGroupMessage', 'sendPrivateMessage', 'sendGuildMessage', 'sendDirectMessage']) {
    sdk[method] = async (target, payload, source) => { calls.push({ method, target, payload, source }); return { id: 'sent' } }
  }
  const qq = new QQBot(sdk)
  const guild = new QQGuild(sdk)
  const forward = await pack([node('secret body')])
  const data = [forward]
  const current = { bot: { config }, message_id: 'current' }
  const scenes = [
    ['sendGroupMessage', 'group', () => qq.sendGroupMsg(`${appid}-group`, data), () => qq.sendReplyMsg({ ...current, message_type: 'group', group_id: `${appid}-group` }, data, true)],
    ['sendPrivateMessage', 'user', () => qq.sendFriendMsg(`${appid}-user`, data, { stream: true }), () => qq.sendReplyMsg({ ...current, message_type: 'private', user_id: `${appid}-user` }, data, true)],
    ['sendGuildMessage', 'channel', () => guild.sendGroupMsg('qg_guild-channel', data), () => guild.sendReplyMsg({ ...current, message_type: 'group', group_id: 'qg_guild-channel' }, data, true)],
    ['sendDirectMessage', 'session', () => guild.sendDirect('session', data), () => guild.sendReplyMsg({ ...current, message_type: 'private', data: { guild_id: 'session' } }, data, true)]
  ]
  for (const method of ['url', 'card']) {
    config.other.forwardMethod = method
    for (const [sdkMethod, target, active, reply] of scenes) {
      for (const [send, quoted] of [[active, false], [reply, true]]) {
        calls.length = 0
        await send()
        assert.equal(calls.length, 1)
        const call = calls[0]
        assert.equal(call.method, sdkMethod)
        assert.equal(call.target, target)
        assert.equal(call.source.id, quoted ? 'current' : undefined)
        assert.equal(call.source.stream, undefined)
        const item = call.payload.at(-1)
        const url = item.type === 'card' ? item.data.content.url : item.text
        assert.match(url, /^https:\/\/public\.example\.test\/forward\/[A-Za-z0-9_-]{43}$/)
        assert.doesNotMatch(JSON.stringify(call.payload), /secret body/)
        assert.equal(item.type === 'card', method === 'card' && ['group', 'user'].includes(target))
        if (item.type === 'card') {
          assert.deepEqual(item.data, {
            type: 'tuwen',
            content: { title: '聊天记录', description: '1 条消息 · 24 小时内有效', pic_url: avatar, url }
          })
        }
        if (quoted) assert.equal(call.payload[0].id, 'current')
      }
    }
  }
  assert.equal(records.length, 16)
})

test('没有可用的机器人头像时仅发送记录链接', async context => {
  globalThis.forwardServer = { baseUrl: 'https://public.example.test', forward: { enabled: true } }
  globalThis.redis = { async setEx () {} }
  const previous = Bot[appid].avatar
  context.after(() => { Bot[appid].avatar = previous })
  const qq = new QQBot({ config })
  const forward = await pack([node('正文')])
  config.other.forwardMethod = 'card'
  for (const value of [undefined, 'file:///avatar.png', 'http://127.0.0.1/avatar']) {
    Bot[appid].avatar = value
    const plan = await qq.getQQBot(forward, { bot: Bot[appid] })
    assert.equal(plan.Pieces.length, 1)
    assert.equal(plan.Pieces[0][0].type, 'text')
    assert.match(plan.Pieces[0][0].text, /^https:\/\/public\.example\.test\/forward\//)
  }
})

test('卡片明确拒绝时回退同一链接，超时不重发，记录失败回退长图', async () => {
  globalThis.forwardServer = { baseUrl: 'https://public.example.test', forward: { enabled: true } }
  globalThis.redis = { async setEx () {} }
  config.other.forwardMethod = 'card'
  const forward = await pack([node('正文')])
  const attempts = []
  const rejectCard = new QQBot({ config, async sendGroupMessage (_, payload) { attempts.push(payload[0]); if (payload[0].type === 'card') throw Object.assign(new Error('rejected'), { detail: { status: 400 } }); return { id: 'sent' } } })
  await rejectCard.sendGroupMsg(`${appid}-group`, [forward])
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].type, 'card')
  assert.equal(attempts[0].data.content.url, attempts[1].text)
  attempts.length = 0
  const timeout = new QQBot({ config, async sendGroupMessage (_, payload) { attempts.push(payload[0]); throw new Error('timeout') } })
  await assert.rejects(timeout.sendGroupMsg(`${appid}-group`, [forward]), /timeout/)
  assert.equal(attempts.length, 1)
  globalThis.redis = undefined
  const fallback = await planQQForward(forward, 'url', async items => ({ Pieces: [items] }), { render: async () => ({ file: png, extras: [] }) })
  assert.equal(fallback.Pieces[0][0].type, 'image')
  config.other.forwardMethod = 'split'
})

test('网页被明确拒绝时仅替换当前转发块，不重放前文或重复发送附件', async () => {
  const extra = { type: 'file', file: 'attachment' }
  const url = 'https://public.example.test/forward/example'
  const forward = await pack([node([text('转发正文'), extra])])
  for (const method of ['url', 'card']) {
    for (const renderFails of [false, true]) {
      const plan = await planQQForward([text('前'), forward, text('后')], method, async items => ({ Pieces: [items] }), {
        record: async () => ({ url, extras: [extra] }),
        card: () => ({ type: 'card' }),
        render: async () => {
          if (renderFails) throw new Error('no browser')
          return { file: png, extras: [extra] }
        }
      })
      const attempts = []
      await deliver(plan, async ([item]) => {
        attempts.push(item.text || item.type)
        if (item.type === 'card' || item.text === url) throw Object.assign(new Error('rejected'), { detail: { status: 400, code: 40035008 } })
      })
      assert.deepEqual(attempts, ['前', ...(method === 'card' ? ['card'] : []), url, renderFails ? '转发正文' : 'image', 'file', '后'])
    }
  }
  for (const status of [429, 500, undefined]) {
    const plan = await planQQForward([text('前'), forward, text('后')], 'url', async items => ({ Pieces: [items] }), {
      record: async () => ({ url, extras: [extra] }),
      render: async () => assert.fail('不确定错误不应触发长图')
    })
    const attempts = []
    const failure = Object.assign(new Error('uncertain'), { detail: { status } })
    await assert.rejects(deliver(plan, async ([item]) => {
      attempts.push(item.text || item.type)
      if (item.text === url) throw failure
    }), failure)
    assert.deepEqual(attempts, ['前', url])
  }
})

test('网页链接在 QQBot 和 QQGuild 的 Markdown 模式也经过 URL 白名单', async context => {
  const previous = Bot.HandleURL
  Bot[`qg_${appid}`] = { config }
  context.after(() => {
    delete Bot[`qg_${appid}`]
    delete Bot.getUrls
    Bot.HandleURL = previous
    config.other.forwardMethod = 'split'
    config.markdown = {}
    globalThis.redis = undefined
  })
  globalThis.forwardServer = { baseUrl: 'https://public.example.test', forward: { enabled: true } }
  globalThis.redis = { async setEx () {} }
  Bot.getUrls = value => value.includes('/forward/') ? [value] : []
  Bot.HandleURL = async value => value.includes('/forward/') ? [text('二维码占位'), { type: 'image', file: png }] : [text(value)]
  const mock = { config }
  const qq = new QQBot(mock)
  const guild = new QQGuild(mock)
  const forward = await pack([node('记录正文')])
  Bot.imageToUrl = async () => ({ url: 'https://public.example.test/qr.png', width: 1, height: 1 })
  qq.getImage = async file => ({ file: 'https://public.example.test/qr.png', width: 1, height: 1 })
  context.after(() => { delete Bot.imageToUrl })
  config.other.forwardMethod = 'card'
  for (const mode of ['legacy', 'auto', 'raw', 'template', 0, 1, 2, 3, 4]) {
    config.markdown = { guild: true }
    const data = Object.assign([forward], { markdownMode: mode })
    for (const plan of [await qq.getQQBot(data, { bot: { config } }), await guild.getQQGuild(data)]) {
      const payload = JSON.stringify(plan.Pieces)
      assert.match(payload, /二维码占位/, String(mode))
      assert.doesNotMatch(payload, /\/forward\/|"type":"card"/, String(mode))
    }
  }
})

test('长图 HTML 转义并且只内嵌校验过的图片，渲染异常或超限回退', async () => {
  const remote = { type: 'image', file: 'https://fixture.invalid/a.png' }
  const file = { type: 'file', file: 'archive.txt' }
  const records = [node([text('<script>'), { type: 'image', file: png }, remote, file], '<作者>')]
  const { html, extras } = forwardPage(records)
  assert.match(html, /&lt;作者&gt;.*2023-11-15 06:13/)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /src="data:image\/png;base64,/)
  assert.doesNotMatch(html, /fixture\.invalid|<script>/)
  assert.deepEqual(extras, [remote, file])
  assert.throws(() => forwardPage([node(['x'.repeat(30001)])]), /正文过长/)
  const warnings = []
  const build = async items => ({ Pieces: [items], legacy: items.legacy })
  const forward = await pack([node('甲'), node('乙')])
  const merged = await planQQForward(forward, 'image', build, {
    render: async () => { throw new Error('unavailable') }, warn: warning => warnings.push(warning)
  })
  assert.equal(body(merged.Pieces[0]), '甲\n\n────────\n\n乙')
  assert.equal(warnings.length, 1)
  const modes = []
  const pictured = await planQQForward(forward, 'image', items => {
    modes.push(items.legacy)
    return build(items)
  }, { render: async () => ({ file: png, extras }) })
  assert.deepEqual(pictured.Pieces.map(piece => piece[0].type), ['image', 'image', 'file'])
  assert.deepEqual(modes, [undefined, undefined, undefined])
})

test('用本机 Chromium 截图，检查输出和页面回收', { skip: !puppeteer }, async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.LAIN_TEST_CHROMIUM, args: ['--no-sandbox', '--disable-background-networking'] })
  globalThis.forwardBrowser = browser
  try {
    const before = (await browser.pages()).length
    const records = [node([text('聊天记录'), { type: 'image', file: png }])]
    const jobs = [renderForward(records), renderForward(records)]
    await assert.rejects(renderForward(records), /渲染繁忙/)
    for (const { file, extras } of await Promise.all(jobs)) {
      assert.ok(file.length > 1000)
      assert.equal(file.subarray(0, 2).toString('hex'), 'ffd8')
      assert.deepEqual(extras, [])
    }
    assert.equal((await browser.pages()).length, before)
  } finally {
    delete globalThis.forwardBrowser
    await browser.close()
  }
})

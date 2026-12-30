// 从喵崽根目录执行 node plugins/Lain-plugin/tests/qqbot-mention.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { segment } from 'icqq'
import { Message } from '@windtrace/qq-group-bot'
import { autoPromoted, buildMarkdown, deliver, mediaFirst, modeFor, numericModeFor } from '../adapter/QQBot/markdown.js'
import { hasPublicFileServer, isPublicImageUrl, normalizeImageHostResult } from '../adapter/QQBot/media.js'

// QQSDK.js 顶层依赖云崽配置与 webhook，这里只 stub 这两项以读取纯解析函数。
const stub = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
const hooks = registerHooks({
  resolve (name, context, next) {
    if (name.endsWith('/lib/config/config.js')) return stub('export default { bot: { log_level: "info" } }')
    if (name === './webhook.js' && context.parentURL?.endsWith('/adapter/QQBot/QQSDK.js')) {
      return stub('export function listenWebhook () {}')
    }
    return next(name, context)
  }
})
const { attachQuote, takeQuoteRef } = await import('../adapter/QQBot/QQSDK.js')
hooks.deregister()

const adapterHooks = registerHooks({
  resolve (name, context, next) {
    if (context.parentURL?.endsWith('/adapter/QQBot/index.js')) {
      if (name === './events.js') return stub('export const cacheContact = () => {}; export const listen = () => {}; export const makeEvent = () => ({}); export const noticeTime = () => 0; export const sdkApi = () => ({})')
      if (name === './tips.js') return stub('export const groupTipMessage = () => ""; export const groupTipSettings = () => ({})')
      if (name === './plugins.js') return stub('export default []')
      if (name === '../../model/dau.js') return stub('export const readDAU = async () => {}; export const recordDAU = async () => {}')
      if (name === '../../lib/common/common.js') return stub('export default { info () {}, mark () {}, MsgTotal: async () => {}, array: v => Array.isArray(v) ? v : [v] }')
      if (name === '../../lib/config/config.js') return stub('export default new Proxy({}, { get: (_, key) => globalThis.__LAIN_TEST_CFG__?.[key] })')
      if (name === '../../../../lib/config/config.js') return stub('export default { getGroup: () => ({ botAlias: [] }) }')
      if (name === 'silk-wasm') return stub('export const encode = async () => ({})')
      if (name === 'lodash') return stub('export default { trimStart: value => value }')
    }
    return next(name, context)
  }
})
const { default: Adapter } = await import('../adapter/QQBot/index.js')
adapterHooks.deregister()

const APPID = '100000001'
const OPENID = 'FIXTURE_OPENID_ABCDEF0123456789'
const LOCAL = `${APPID}-${OPENID}`
const GROUP = { group_id: `${APPID}-FIXTURE_GROUP_OPENID` }

const resolve = async id => {
  const value = String(id ?? '')
  return value.startsWith(`${APPID}-`) ? value.slice(APPID.length + 1) : value
}

const normalize = data => data.map(item => typeof item === 'string' ? { type: 'text', text: item } : item)

const build = (data, { mode = 'raw', scene = 'group', config = {}, image, mediaLayout = false } = {}) => buildMarkdown(normalize(data), {
  config, mode, scene, priority: 'custom', resolve, mediaLayout,
  format: async file => file,
  image: image || (async file => ({ file, width: 1, height: 1 })),
  other: async item => item
})

test('markdown 关闭时群聊含 at 自动提升为 raw，不改显式 legacy 和数字模式', () => {
  const at = { type: 'at', qq: 0, id: LOCAL }
  assert.equal(modeFor({ type: 0 }, [at, { type: 'text', text: 'hi' }], GROUP), 'raw')
  assert.equal(modeFor({}, [at], GROUP), 'raw')
  assert.equal(autoPromoted({ type: 0 }, [at], GROUP), true)
  assert.equal(modeFor({ type: 0 }, [at], {}), undefined)
  assert.equal(modeFor({ type: 0 }, [{ type: 'text', text: 'hi' }], GROUP), undefined)
  assert.equal(modeFor({ mode: 'legacy' }, [at], GROUP), 'legacy')
  assert.equal(modeFor({ type: 2 }, [at], GROUP), undefined)
  assert.equal(modeFor({ mode: 'raw' }, [at], GROUP), 'raw')
  assert.equal(autoPromoted({ mode: 'raw' }, [at], GROUP), false)
})

test('单条消息显式指定数字模式时不再自动提升', () => {
  const at = { type: 'at', qq: 0, id: LOCAL }
  const mode2 = Object.assign([at, { type: 'text', text: 'hi' }], { markdownMode: 2 })
  const mode0 = Object.assign([at], { markdownMode: 0 })
  const raw = Object.assign([at], { markdownMode: 'raw' })
  assert.equal(modeFor({ type: 0 }, mode2, GROUP), undefined)
  assert.equal(autoPromoted({ type: 0 }, mode2, GROUP), false)
  assert.equal(modeFor({ type: 0 }, mode0, GROUP), undefined)
  assert.equal(autoPromoted({ type: 0 }, mode0, GROUP), false)
  assert.equal(modeFor({ type: 0 }, raw, GROUP), 'raw')
  assert.equal(autoPromoted({ type: 0 }, raw, GROUP), false)
  assert.equal(modeFor({ type: 0 }, Object.assign([at], { legacy: true }), GROUP), 'legacy')
  assert.equal(numericModeFor(mode2, GROUP), 2)
  assert.equal(numericModeFor(mode0, GROUP), 0)
  assert.equal(numericModeFor(Object.assign([at], { markdownMode: '4' }), GROUP), 4)
  assert.equal(numericModeFor(raw, GROUP), undefined)
  assert.equal(numericModeFor(Object.assign([at], { legacy: true }), GROUP), undefined)
})

test('icqq 非数字 at 段用 id 解析为 openid，并输出官方 qqbot-at-user id 标签', async () => {
  const plan = await build([segment.at(LOCAL), ' 示例回复文本'])
  const md = plan.Pieces[0][0]
  assert.equal(md.type, 'markdown')
  assert.equal(md.content, `<qqbot-at-user id="${OPENID}" /> 示例回复文本`)
  assert.equal(md.content.includes('user_id='), false)
  assert.equal(plan.fallbacks[0][0][0].type, 'at')
  assert.equal(plan.fallbacks[0][0][0].user_id, OPENID)
  assert.equal(plan.fallbacks[0][0][1].text, ' 示例回复文本')
})

test('at all 与普通数字 qq 仍按原格式输出', async () => {
  const all = await build([{ type: 'at', qq: 'all' }, { type: 'text', text: ' hi' }])
  assert.equal(all.Pieces[0][0].content, '<qqbot-at-everyone /> hi')
  const numeric = await build([{ type: 'at', qq: 12345 }, { type: 'text', text: ' hi' }])
  assert.equal(numeric.Pieces[0][0].content, '<qqbot-at-user id="12345" /> hi')
})

test('无 id 的引用段不会成为回传 message_reference；真实 reply id 仍保留', async () => {
  const marker = await build([{ type: 'reply', ref_idx: 'REFIDX_x' }, { type: 'text', text: 'hi' }])
  assert.equal(marker.reply, undefined)
  assert.equal(marker.Pieces[0][0].content, 'hi')
  const real = await build([{ type: 'reply', id: 'real-msg-id' }, { type: 'text', text: 'hi' }])
  assert.equal(real.reply.id, 'real-msg-id')
})

test('图床返回 URL 字符串或对象都能规范化，且带 @ 的图文回复保持单条 markdown', async () => {
  assert.deepEqual(
    await normalizeImageHostResult('https://example.com/a.png', { width: 10, height: 20 }),
    { url: 'https://example.com/a.png', width: 10, height: 20 }
  )
  assert.deepEqual(
    await normalizeImageHostResult({ url: 'https://example.com/b.png', width: 3, height: 4 }),
    { url: 'https://example.com/b.png', width: 3, height: 4 }
  )
  await assert.rejects(() => normalizeImageHostResult(undefined, { width: 1, height: 1 }), /HTTP\/HTTPS URL/)
  await assert.rejects(() => normalizeImageHostResult('https://example.com/a.png', {}), /尺寸/)

  const plan = await build(
    [segment.at(LOCAL), ' 示例回复文本', '\n\n', { type: 'image', file: 'file:///tmp/a.png' }],
    {
      image: async () => {
        const image = await normalizeImageHostResult('https://example.com/a.png', { width: 10, height: 20 })
        return { file: image.url, width: image.width, height: image.height }
      }
    }
  )
  assert.equal(plan.Pieces.length, 1)
  assert.equal(plan.Pieces[0][0].type, 'markdown')
  assert.equal(
    plan.Pieces[0][0].content,
    `<qqbot-at-user id="${OPENID}" /> 示例回复文本\n\n![text #10px #20px](https://example.com/a.png)`
  )
})

test('图床结果已有有效宽高时不再读取/下载本地原图', async () => {
  let reads = 0
  const local = async () => { reads++; return { width: 10, height: 20 } }
  const complete = await normalizeImageHostResult({ url: 'https://example.com/a.png', width: 30, height: 40 }, local)
  assert.deepEqual(complete, { url: 'https://example.com/a.png', width: 30, height: 40 })
  assert.equal(reads, 0)
  const partial = await normalizeImageHostResult({ url: 'https://example.com/a.png', width: 30 }, local)
  assert.deepEqual(partial, { url: 'https://example.com/a.png', width: 30, height: 20 })
  assert.equal(reads, 1)
  const missing = await normalizeImageHostResult('https://example.com/b.png', local)
  assert.deepEqual(missing, { url: 'https://example.com/b.png', width: 10, height: 20 })
  assert.equal(reads, 2)
})

test('公网图床地址判定：私网、回环、保留地址和无效写法不可用', () => {
  assert.equal(hasPublicFileServer({ baseIP: '0.0.0.0', baseUrl: '' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '127.0.0.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: 'localhost' }), false)
  assert.equal(hasPublicFileServer({ baseIP: 'localhost.' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '[::1]' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '::' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '10.0.0.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '172.16.0.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '172.31.255.255' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '172.32.0.1' }), true)
  assert.equal(hasPublicFileServer({ baseIP: '192.168.1.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '169.254.1.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '100.64.0.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '224.0.0.1' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '203.0.113.10' }), false)
  assert.equal(hasPublicFileServer({ baseIP: '8.8.8.8' }), true)
  assert.equal(hasPublicFileServer({ baseUrl: 'bot.example.com' }), false)
  assert.equal(hasPublicFileServer({ baseUrl: 'ftp://bot.example.com' }), false)
  assert.equal(hasPublicFileServer({ baseUrl: 'https://bot.example.com' }), true)
  assert.equal(hasPublicFileServer({ baseUrl: 'https://app.local' }), false)
  for (const url of [
    'http://0.0.0.0:2955/api/File/a.png', 'http://127.0.0.1:2955/api/File/a.png',
    'http://10.1.2.3/a.png', 'http://172.20.1.1/a.png', 'http://192.168.1.20/a.png',
    'http://[fc00::1]/a.png', 'http://[fd12:3456::1]/a.png', 'http://[fe80::1]/a.png',
    'http://[::ffff:10.0.0.1]/a.png', 'http://[2001:db8::1]/a.png'
  ]) assert.equal(isPublicImageUrl(url), false, url)
  for (const url of [
    'https://bot.example.com/api/File/a.png', 'https://8.8.8.8/a.png',
    'http://[2001:4860:4860::8888]/a.png', 'http://[::ffff:8.8.8.8]/a.png'
  ]) assert.equal(isPublicImageUrl(url), true, url)
})

test('自动提升为 Markdown 时保持旧版“图在上、@与文字在下”的展示顺序', async () => {
  const items = [
    { type: 'reply', id: 'real-msg-id' },
    segment.at(LOCAL),
    { type: 'text', text: ' 示例回复文本' },
    { type: 'text', text: '\n\n' },
    { type: 'image', file: 'file:///tmp/a.png' }
  ]
  const ordered = mediaFirst(items)
  assert.deepEqual(ordered.map(item => item.type), ['reply', 'image', 'at', 'text', 'text'])
  const plan = await build(
    ordered,
    {
      mediaLayout: true,
      image: async () => {
        const image = await normalizeImageHostResult('https://example.com/a.png', { width: 10, height: 20 })
        return { file: image.url, width: image.width, height: image.height }
      }
    }
  )
  assert.equal(plan.Pieces.length, 1)
  assert.equal(
    plan.Pieces[0][0].content,
    `![text #10px #20px](https://example.com/a.png)\n\n<qqbot-at-user id="${OPENID}" /> 示例回复文本\n\n`
  )

  const already = mediaFirst([{ type: 'image', file: 'a' }, { type: 'text', text: '\n\n' }, { type: 'text', text: 'hi' }])
  assert.deepEqual(already.map(item => item.type), ['image', 'text', 'text'])
  assert.equal(already[1].text, '\n\n')
})

test('mediaFirst 只移动末尾整组图片，图文穿插与多图对应顺序保持不变', async () => {
  const mixed = [
    { type: 'text', text: '文字1' },
    { type: 'image', file: 'a' },
    { type: 'text', text: '文字2' },
    { type: 'image', file: 'b' },
    { type: 'at', qq: 0, id: LOCAL }
  ]
  assert.equal(mediaFirst(mixed), mixed)
  assert.deepEqual(mediaFirst(mixed), mixed)

  const mixedTail = [
    { type: 'at', qq: 0, id: LOCAL },
    { type: 'image', file: 'a' },
    { type: 'text', text: '说明' }
  ]
  assert.equal(mediaFirst(mixedTail), mixedTail)

  const multi = mediaFirst([
    { type: 'reply', id: 'real-msg-id' },
    { type: 'at', qq: 0, id: LOCAL },
    { type: 'text', text: ' 两图' },
    { type: 'image', file: 'a' },
    { type: 'image', file: 'b' }
  ])
  assert.deepEqual(multi.map(item => item.type), ['reply', 'image', 'image', 'at', 'text'])
  assert.equal(multi[1].file, 'a')
  assert.equal(multi[2].file, 'b')

  const plan = await build(multi, {
    mediaLayout: true,
    image: async file => ({ file: `https://example.com/${file}`, width: 2, height: 3 })
  })
  assert.equal(plan.Pieces.length, 1)
  assert.equal(
    plan.Pieces[0][0].content,
    `![text #2px #3px](https://example.com/a)\n![text #2px #3px](https://example.com/b)\n\n<qqbot-at-user id="${OPENID}" /> 两图`
  )

  const failed = await build(multi, {
    mediaLayout: true,
    image: async () => { throw new Error('图床不可用') }
  })
  assert.deepEqual(failed.Pieces.map(piece => piece[0].type), ['image', 'image', 'markdown'])
  assert.equal(failed.Pieces[2][0].content, `<qqbot-at-user id="${OPENID}" /> 两图`)
  assert.deepEqual(failed.fallbacks[2][0].map(item => item.type), ['at', 'text'])
})

test('自动提升的消息被平台明确拒绝时放宽回退；限流/网络/5xx 不回退', async () => {
  const plan = await build(
    mediaFirst([segment.at(LOCAL), ' hi', { type: 'image', file: 'file:///tmp/a.png' }]),
    { mediaLayout: true }
  )
  const sent = []
  const rejected = { detail: { status: 403, message: 'permission denied' } }
  const send = async piece => {
    if ([piece].flat().some(item => item.type === 'markdown')) throw rejected
    sent.push(piece)
  }
  await deliver({ ...plan, relaxed: true }, send)
  assert.equal(sent.length, 2)
  assert.equal(sent[0][0].type, 'image')
  assert.deepEqual(sent[1].map(item => item.type), ['at', 'text'])

  await assert.rejects(() => deliver(plan, send), error => error === rejected)

  for (const error of [
    { detail: { status: 500, message: 'server error' } },
    { detail: { status: 429, message: 'rate limit' } },
    { detail: { status: 404, message: 'not found' } },
    new Error('socket hang up')
  ]) {
    const retry = []
    await assert.rejects(() => deliver({ ...plan, relaxed: true }, async piece => {
      if ([piece].flat().some(item => item.type === 'markdown')) throw error
      retry.push(piece)
    }), err => err === error)
    assert.equal(retry.length, 0)
  }
})

test('getImage 在宿主返回完整宽高时不调用 Bot.Buffer', async () => {
  const previous = { Bot: globalThis.Bot, logger: globalThis.logger, cfg: globalThis.__LAIN_TEST_CFG__ }
  globalThis.logger = { error () {} }
  globalThis.__LAIN_TEST_CFG__ = { Server: { baseUrl: '', baseIP: '0.0.0.0' }, Other: {}, bot: {} }
  let reads = 0
  try {
    const adapter = new Adapter({ config: { appid: APPID, markdown: {}, other: {} } })
    globalThis.Bot = {
      FormatFile: async file => file,
      imageToUrl: async () => ({ url: 'https://example.com/hosted.png', width: 12, height: 34 }),
      Buffer: async () => { reads++; throw new Error('不应读取原图') }
    }
    const complete = await adapter.getImage('file:///tmp/a.png', {})
    assert.deepEqual(complete, { type: 'image', file: 'https://example.com/hosted.png', width: 12, height: 34 })
    assert.equal(reads, 0)
  } finally {
    globalThis.Bot = previous.Bot
    globalThis.logger = previous.logger
    globalThis.__LAIN_TEST_CFG__ = previous.cfg
  }
})

test('getQQBot 自动提升遇到图片但无公网图床时退回普通消息，有公网图床时保持 Markdown', async () => {
  const previous = { Bot: globalThis.Bot, logger: globalThis.logger, cfg: globalThis.__LAIN_TEST_CFG__ }
  globalThis.logger = { error () {} }
  globalThis.__LAIN_TEST_CFG__ = { Server: { baseUrl: '', baseIP: '0.0.0.0' }, Other: {}, bot: {} }
  try {
    const adapter = new Adapter({ config: { appid: APPID, markdown: { type: 0 }, other: {} } })
    const event = {
      bot: { config: { markdown: { type: 0 }, other: {}, button: {} } },
      group_id: GROUP.group_id,
      message_id: 'msg-1'
    }
    const data = [segment.at(LOCAL), ' 说明', { type: 'image', file: 'file:///tmp/a.png' }]

    globalThis.Bot = {
      FormatFile: async file => file,
      HandleURL: async text => [{ type: 'text', text }],
      Buffer: async () => { throw new Error('不应读取原图') }
    }
    const plain = await adapter.getQQBot(data, event)
    assert.equal(plain.Pieces[0][0].type, 'at')
    assert.equal(plain.Pieces[0].some(item => item.type === 'markdown'), false)
    assert.equal(plain.relaxed, undefined)

    globalThis.Bot.FileToUrl = async () => ({ url: 'https://bot.example.com/api/File/a.png', width: 10, height: 20 })
    globalThis.__LAIN_TEST_CFG__.Server = { baseUrl: 'https://bot.example.com', baseIP: '' }
    const md = await adapter.getQQBot(data, event)
    assert.equal(md.Pieces[0][0].type, 'markdown')
    assert.equal(md.relaxed, true)

    // 图床存在但运行时失败、临时文件地址不可公网访问时，图片改为普通媒体分段，不发送失效的 Markdown 图片
    globalThis.__LAIN_TEST_CFG__.Server = { baseUrl: '', baseIP: '0.0.0.0' }
    globalThis.Bot.imageToUrl = async () => { throw new Error('图床不可用') }
    globalThis.Bot.FileToUrl = async () => ({ url: 'http://0.0.0.0:2955/api/File/a.png', width: 10, height: 20 })
    const degrade = await adapter.getQQBot(data, event)
    assert.deepEqual(degrade.Pieces.map(piece => piece[0].type), ['image', 'markdown'])
    assert.equal(degrade.Pieces[1][0].content.includes('!['), false)
  } finally {
    globalThis.Bot = previous.Bot
    globalThis.logger = previous.logger
    globalThis.__LAIN_TEST_CFG__ = previous.cfg
  }
})

test('多图自动提升回退时过滤空白消息，保持图片与正文顺序', async () => {
  const plan = await build(
    mediaFirst([
      segment.at(LOCAL),
      ' 两张图',
      { type: 'image', file: 'file:///tmp/a.png' },
      { type: 'image', file: 'file:///tmp/b.png' }
    ]),
    { mediaLayout: true }
  )
  assert.equal(plan.Pieces.length, 1)
  assert.deepEqual(plan.fallbacks[0].map(part => part.map(item => item.type)), [['image'], ['image'], ['at', 'text']])
  const sent = []
  await deliver({ ...plan, relaxed: true }, async piece => {
    if ([piece].flat().some(item => item.type === 'markdown')) throw { detail: { status: 403, message: 'no markdown' } }
    sent.push(piece)
  })
  assert.deepEqual(sent.map(part => part.map(item => item.type)), [['image'], ['image'], ['at', 'text']])
  assert.equal(sent.some(part => part.every(item => item.type === 'text' && !String(item.text ?? '').trim())), false)
})

test('getQQBot 将单条数字模式传入旧模式分支，优先于全局 type', async () => {
  const previous = { Bot: globalThis.Bot, logger: globalThis.logger, cfg: globalThis.__LAIN_TEST_CFG__ }
  globalThis.logger = { error () {} }
  globalThis.__LAIN_TEST_CFG__ = { Server: { baseUrl: '', baseIP: '0.0.0.0' }, Other: {}, bot: {} }
  try {
    const adapter = new Adapter({ config: { appid: APPID, markdown: { type: 1 }, other: {} } })
    globalThis.Bot = {
      FormatFile: async file => file,
      HandleURL: async text => [{ type: 'text', text }],
      Buffer: async () => { throw new Error('不应读取原图') }
    }
    const templateEvent = {
      bot: {
        config: {
          markdown: { type: 1, id: '100000001_1700000000', text: 'text_start', img_url: 'img_url', img_dec: 'img_dec' },
          other: {},
          button: {}
        }
      },
      group_id: GROUP.group_id,
      message_id: 'msg-1'
    }
    const plain = await adapter.getQQBot(Object.assign([segment.at(LOCAL), ' hi'], { markdownMode: 0 }), templateEvent)
    assert.equal(plain.Pieces[0].some(item => item.type === 'markdown'), false)
    assert.equal(plain.Pieces[0][0].type, 'at')
    const defaultPlan = await adapter.getQQBot([segment.at(LOCAL), ' hi'], templateEvent)
    assert.equal(defaultPlan.Pieces[0][0].type, 'markdown')

    const buttonEvent = {
      bot: { config: { markdown: { type: 0 }, other: {}, button: { priority: 'custom' } } },
      group_id: GROUP.group_id,
      message_id: 'msg-2'
    }
    const originalButton = adapter.button
    adapter.button = async () => [{
      type: 'button',
      buttons: [{
        render_data: { label: '按钮', style: 1, visited_label: '按钮' },
        action: { type: 2, reply: false, permission: { type: 2 }, data: '/test', enter: false, unsupport_tips: 'err' }
      }]
    }]
    try {
      const matched = await adapter.getQQBot(Object.assign([segment.at(LOCAL), ' hi'], { markdownMode: 2 }), buttonEvent)
      assert.equal(matched.Pieces.some(piece => piece[0].type === 'markdown'), true)
      assert.equal(matched.Pieces.some(piece => piece.some(item => item.type === 'button')), true)
    } finally {
      adapter.button = originalButton
    }
  } finally {
    globalThis.Bot = previous.Bot
    globalThis.logger = previous.logger
    globalThis.__LAIN_TEST_CFG__ = previous.cfg
  }
})

test('自动提升的消息仍经过 Bot.HandleURL 处理链接并保留二维码图片', async () => {
  const previous = { Bot: globalThis.Bot, logger: globalThis.logger, cfg: globalThis.__LAIN_TEST_CFG__ }
  globalThis.logger = { error () {} }
  globalThis.__LAIN_TEST_CFG__ = { Server: { baseUrl: 'https://bot.example.com', baseIP: '' }, Other: {}, bot: {} }
  const calls = []
  try {
    globalThis.Bot = {
      FormatFile: async file => file,
      HandleURL: async text => {
        calls.push(text)
        return [
          { type: 'text', text: text.replace('https://example.com', '[链接(请扫码查看)]') },
          { type: 'image', file: 'file:///tmp/qr.png' }
        ]
      },
      FileToUrl: async () => ({ url: 'https://bot.example.com/api/File/x.png', width: 5, height: 6 }),
      Buffer: async () => { throw new Error('不应读取原图') }
    }
    const adapter = new Adapter({ config: { appid: APPID, markdown: { type: 0 }, other: {} } })
    const event = {
      bot: { config: { markdown: { type: 0 }, other: {}, button: {} } },
      group_id: GROUP.group_id,
      message_id: 'msg-1'
    }
    const plan = await adapter.getQQBot([segment.at(LOCAL), { type: 'text', text: ' 看 https://example.com' }], event)
    assert.deepEqual(calls, [' 看 https://example.com'])
    assert.equal(plan.Pieces.length, 1)
    const content = plan.Pieces[0][0].content
    assert.match(content, /^<qqbot-at-user/)
    assert.match(content, /\[链接\(请扫码查看\)\]/)
    assert.match(content, /!\[text #5px #6px\]\(https:\/\/bot\.example\.com\/api\/File\/x\.png\)/)

    calls.length = 0
    const explicit = {
      ...event,
      bot: { config: { markdown: { mode: 'raw' }, other: {}, button: {} } }
    }
    await adapter.getQQBot([segment.at(LOCAL), { type: 'text', text: ' 看 https://example.com' }], explicit)
    assert.equal(calls.length, 0)
  } finally {
    globalThis.Bot = previous.Bot
    globalThis.logger = previous.logger
    globalThis.__LAIN_TEST_CFG__ = previous.cfg
  }
})

test('media: true 时无公网图床也优先使用官方素材保持 Markdown', async () => {
  const previous = { Bot: globalThis.Bot, logger: globalThis.logger, cfg: globalThis.__LAIN_TEST_CFG__ }
  globalThis.logger = { error () {} }
  globalThis.__LAIN_TEST_CFG__ = { Server: { baseUrl: '', baseIP: '0.0.0.0' }, Other: {}, bot: {} }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  try {
    globalThis.Bot = { FormatFile: async file => file, Buffer: async () => png }
    const adapter = new Adapter({ config: { appid: APPID, markdown: { type: 0, media: true }, other: {} } })
    const event = {
      bot: {
        config: { markdown: { type: 0, media: true }, other: {}, button: {} },
        sdk: {},
        getMediaImages: async () => [],
        uploadMediaImage: async () => ({ image_id: 'img-1', url: 'qqbot-media://img-1', ttl: 300 })
      },
      group_id: GROUP.group_id,
      message_id: 'msg-1'
    }
    const plan = await adapter.getQQBot([segment.at(LOCAL), ' 说明', { type: 'image', file: 'file:///tmp/a.png' }], event)
    assert.equal(plan.Pieces.length, 1)
    assert.equal(plan.Pieces[0][0].type, 'markdown')
    assert.match(plan.Pieces[0][0].content, /qqbot-media:\/\/img-1/)
  } finally {
    globalThis.Bot = previous.Bot
    globalThis.logger = previous.logger
    globalThis.__LAIN_TEST_CFG__ = previous.cfg
  }
})

test('message_type=103 的 ref_msg_idx 不再变成 reply.id，也不把被引用正文并入用户输入', () => {
  const payload = {
    id: 'ROBOT1.0_x',
    content: ' ',
    message_type: 103,
    message_scene: {
      source: 'default',
      ext: ['msg_idx=REFIDX_own', 'auth_token=fixture', 'ref_msg_idx=REFIDX_FIXTURE_REF']
    },
    msg_elements: [{ msg_idx: 'REFIDX_quoted', content: '被引用文本' }]
  }
  const ref = takeQuoteRef(payload)
  assert.equal(ref, 'REFIDX_FIXTURE_REF')
  assert.deepEqual(payload.message_scene.ext, ['msg_idx=REFIDX_own', 'auth_token=fixture'])
  const parsed = Message.parse(payload)
  assert.deepEqual(parsed.message.map(item => item.type), ['text'])
  const event = attachQuote({ ...parsed }, ref, payload.msg_elements)
  assert.deepEqual(event.message[0], { type: 'reply', ref_idx: 'REFIDX_FIXTURE_REF' })
  assert.equal(event.message.some(item => JSON.stringify(item).includes('被引用文本')), false)
  assert.deepEqual(event.quote, {
    ref_idx: 'REFIDX_FIXTURE_REF',
    elements: [{ msg_idx: 'REFIDX_quoted', content: '被引用文本' }]
  })
})

test('已有真实 message_reference 时保留原 reply id，不重复加标记', () => {
  const payload = {
    content: '好',
    message_type: 103,
    message_reference: { message_id: 'REAL_MSG_ID' },
    message_scene: { ext: ['ref_msg_idx=REFIDX_x'] },
    msg_elements: []
  }
  const ref = takeQuoteRef(payload)
  assert.equal(ref, 'REFIDX_x')
  assert.equal(payload.message_scene.ext, undefined)
  const parsed = Message.parse(payload)
  assert.deepEqual(parsed.message[0], { type: 'reply', id: 'REAL_MSG_ID' })
  const event = attachQuote({ ...parsed }, ref, payload.msg_elements)
  assert.equal(event.message.filter(item => item.type === 'reply').length, 1)
  assert.equal(event.message[0].id, 'REAL_MSG_ID')
  assert.equal(event.quote.ref_idx, 'REFIDX_x')
})

test('没有 ref_msg_idx 的消息保持不变', () => {
  const payload = { content: 'hi', message_scene: { ext: ['msg_idx=REFIDX_own'] } }
  const snapshot = JSON.stringify(payload)
  assert.equal(takeQuoteRef(payload), '')
  assert.equal(JSON.stringify(payload), snapshot)
})

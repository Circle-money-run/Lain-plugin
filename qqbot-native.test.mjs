import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import '@windtrace/qq-group-bot'
import api from '@windtrace/qq-group-bot/lib/api/message.js'
import { buttons } from './adapter/QQBot/buttons.js'

// Load the actual adapter and common.array without starting the host or reading accounts.
const text = text => ({ type: 'text', text })
const raw = data => ({ type: 'raw', data })
const file = Buffer.from('private-image-bytes')
const image = { type: 'image', file }
globalThis.Bot = { HandleURL: s => [text(s)], getUrls: () => [] }
globalThis.logger = { info () {} }
globalThis.lain = {}
const hooks = registerHooks({
  resolve (name, context, next) {
    if (name === '../../lib/config/config.js') return { shortCircuit: true, url: 'data:text/javascript,export default {getConfig:()=>({})}' }
    if (['../../../../lib/config/config.js', '../../../../lib/puppeteer/puppeteer.js', './plugins.js'].includes(name)) {
      return { shortCircuit: true, url: 'data:text/javascript,export default []' }
    }
    return next(name, context)
  }
})
const { default: Adapter } = await import('./adapter/QQBot/index.js')
hooks.deregister()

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

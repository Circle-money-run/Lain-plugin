import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMarkdown, command, deliver, modeFor } from './adapter/QQBot/markdown.js'

const text = text => ({ type: 'text', text })
const pic = { type: 'image', file: 'local' }
const opts = {
  mode: 'auto', scene: 'group', config: {}, format: x => x, resolve: id => id,
  image: () => ({ file: 'https://img/a(b)', width: 10, height: 20 }), other: x => x
}
const rejection = { detail: { status: 400, code: 123, message: 'invalid markdown' } }

test('old configuration, single message override and explicit Markdown', async () => {
  assert.equal(modeFor({ type: 1 }, [], {}), undefined)
  assert.equal(modeFor({ mode: 'raw' }, { markdownMode: 'legacy' }, {}), 'legacy')
  const keyboard = { type: 'keyboard', id: 'id' }
  const { Pieces, reply } = await buildMarkdown([{ type: 'reply', id: 1 }, { type: 'markdown', data: 'hi' }, keyboard], opts)
  assert.equal(reply.id, 1)
  assert.deepEqual(Pieces, [[{ type: 'markdown', content: 'hi' }, keyboard]])
})

test('ordered content, escaped tags and non-Markdown boundaries', async () => {
  const { Pieces } = await buildMarkdown([text(' a '), pic, text('b'), { type: 'at', qq: 'a"&' }, { type: 'at', qq: 'all' }, { type: 'ark' }, text('c')], opts)
  assert.equal(Pieces[0][0].content, ' a ![text #10px #20px](https://img/a%28b%29)b<qqbot-at-user user_id="a%22%26" /><qqbot-at-everyone />')
  assert.equal(Pieces[1][0].type, 'ark')
  assert.equal(Pieces[2][0].content, 'c')
  assert.match(command('x', 'a &', true, true, 'group'), /cmd-input text="a%20%26" show="x" reference="true"/)
  assert.match(command('x', 'a', true, true, 'private'), /cmd-enter/)
})

test('only rejected piece falls back; continue after all its parts', async () => {
  const plan = await buildMarkdown([text('a'), { type: 'ark' }, text('b'), pic, pic, { type: 'file' }, text('c')], opts)
  const sent = []
  await deliver(plan, p => {
    sent.push(p.map(i => i.type).join('+'))
    if (p[0].content?.startsWith('b')) throw rejection
  })
  assert.deepEqual(sent, ['markdown', 'ark', 'markdown', 'text+image', 'image', 'file', 'markdown'])
})

test('timeout, rate limit and unrelated errors never retry', async () => {
  for (const error of [new Error('timeout'), { detail: { status: 429, message: 'markdown' } }, { detail: { status: 403, message: 'not allowed' } }]) {
    let n = 0
    await assert.rejects(deliver(await buildMarkdown([text('a')], opts), () => { n++; throw error }))
    assert.equal(n, 1)
  }
})

test('template splits at image boundary and handles image only', async () => {
  const plan = await buildMarkdown([pic, text('b'), pic], { ...opts, mode: 'template', config: { id: 't' } })
  assert.deepEqual(plan.Pieces.map(p => p[0].params.length), [2, 3])
  assert.equal(plan.Pieces[1][0].params[0].values[0], 'b')
})

import { buttons, sceneButtons } from './adapter/QQBot/buttons.js'
import { guardReply } from './adapter/QQBot/events.js'
import { setTimeout as wait } from 'node:timers/promises'

test('style defaults, nested rows, permissions and scene limits', () => {
  const input = { text: 'a', list: ['123-id-x'], style: 0, group_id: 'g', modal: '确认', anchor: 1, send: true }
  const rows = buttons([[input, { style: 1 }], [{ style: 3 }, { style: 4 }, {}]])
  assert.deepEqual(rows.flatMap(r => r.buttons.map(b => b.render_data.style)), [0, 1, 3, 4, 1])
  const b = rows[0].buttons[0]
  assert.equal(b.group_id, 'g')
  assert.equal(b.action.modal.content, '确认')
  assert.deepEqual(b.action.permission.specify_user_ids, ['id-x'])
  assert.deepEqual(input.list, ['123-id-x'])
  const group = sceneButtons(rows[0], 'group').buttons[0]
  assert.equal(group.action.enter, false)
  assert.equal(group.action.anchor, undefined)
  assert.equal(b.action.anchor, 1)
})

test('only unrestricted commands become inline; hook receives scene', async () => {
  const rows = buttons([{ text: 'ok', input: '/a', send: true }, ...[{ admin: true }, { list: [] }, { role: ['r'] }, { type: 1 }, { modal: 'confirm' }].map(i => ({ ...i, text: 'hidden', input: 'secret' }))])
  const { Pieces } = await buildMarkdown(rows, { ...opts, config: { inlineButtons: true }, hook: (s, scene) => scene + s })
  assert.match(Pieces[0][0].content, /^group<qqbot-cmd-input/)
  assert.doesNotMatch(Pieces[0][0].content, /secret/)
  assert.equal(Pieces[0].slice(1).flatMap(r => r.buttons).length, 5)
})

test('manual and timeout acknowledgements race only once', async () => {
  const codes = []
  const data = { type: 11, reply: code => codes.push(code) }
  const reply = guardReply(data, 5)
  await Promise.all([reply(4), reply(0)])
  const late = guardReply(data, 5)
  await wait(20)
  await late(1)
  assert.deepEqual(codes, [4, 0])
})

import { officialImage, markdownImage, invalidate } from './adapter/QQBot/media.js'
import '@windtrace/qq-group-bot'
import { Sender } from '@windtrace/qq-group-bot/lib/api/sender.js'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
function account (name, ttl = 120) {
  return {
    sdk: { logger: { warn () {} } }, config: { markdown: { media: true } }, count: 0,
    getMediaImages: async () => [],
    async uploadMediaImage (file, filename) {
      assert.deepEqual(file, png)
      assert.match(filename, /[.]png$/)
      return { image_id: name + ++this.count, ttl }
    }
  }
}

test('media cache deduplicates concurrent requests, isolates bots, expires and invalidates', async () => {
  const a = account('a'), b = account('b'), c = account('c', 0)
  const result = await Promise.all([officialImage(a, png), officialImage(a, png), officialImage(b, png)])
  assert.deepEqual(result.map(i => i.file), ['qqbot-media://a1', 'qqbot-media://a1', 'qqbot-media://b1'])
  invalidate(a.sdk, 'a1')
  assert.equal((await officialImage(a, png)).id, 'a2')
  await officialImage(c, png)
  assert.equal((await officialImage(c, png)).id, 'c2')
})

test('quota includes user assets, never deletes, preserves host fallback and direct references', async () => {
  const bot = account('q')
  bot.getMediaImages = async () => Array(90).fill({ image_id: 'user' })
  let deleted = false
  bot.deleteMediaImage = () => { deleted = true }
  globalThis.Bot = { Buffer: x => x }
  try {
    assert.equal(await markdownImage(bot, png, {}, () => 'host'), 'host')
    assert.equal((await markdownImage(bot, 'qqbot-media://x', {}, assert.fail)).file, 'qqbot-media://x')
    assert.equal(bot.count, 0)
    assert.equal(deleted, false)
  } finally { delete globalThis.Bot }
})

test('invalid official resource evicted; plain retry uses original file', async () => {
  const a = account('a')
  const plan = await buildMarkdown([pic], { ...opts, image: () => officialImage(a, png), invalidate: url => invalidate(a.sdk, url) })
  const result = await deliver(plan, p => {
    if (p[0].type === 'markdown') throw { detail: { code: 40035009, status: 400 } }
    return p
  })
  assert.deepEqual(result, [pic])
  assert.equal((await officialImage(a, png)).id, 'a2')
})

test('real SDK processMessage places verification, raw JSON keyboard and reply correctly without network', async () => {
  const { Pieces } = await buildMarkdown([text('hi'), { type: 'keyboard', content: { rows: [] } }], { ...opts, config: { force_verify_image_resource: true } })
  const sender = new Sender({ config: { appid: '1' } }, '/v2/groups/1', Pieces[0], { id: 'msg' })
  await sender.processMessage()
  assert.deepEqual(sender.messagePayload.markdown, { content: 'hi', force_verify_image_resource: true })
  assert.deepEqual(sender.messagePayload.keyboard, { content: { rows: [] } })
  assert.equal(sender.messagePayload.msg_id, 'msg')
  assert.equal(sender.messagePayload.msg_type, 2)
})

test('auto uses configured template for rejected piece only, then original files; raw skips template', async () => {
  for (const mode of ['auto', 'raw']) {
    const plan = await buildMarkdown([text('a'), pic, text('b'), pic], { ...opts, mode, config: { id: 'tpl' } })
    const attempts = []
    await deliver(plan, p => {
      const md = p[0]
      attempts.push(md.custom_template_id || md.type)
      if (md.type === 'markdown') throw rejection
      assert.equal(p[1].file, 'local')
    })
    assert.deepEqual(attempts, mode === 'auto' ? ['markdown', 'tpl', 'text', 'tpl', 'text'] : ['markdown', 'text', 'text'])
  }
})

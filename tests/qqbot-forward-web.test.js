import assert from 'node:assert/strict'
import { request } from 'node:http'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createForwardRecord, forwardRequestId, isForwardLogPath, registerForwardRoute } from '../adapter/QQBot/forwardWeb.js'

const settings = { enabled: true, baseUrl: 'https://public.example.test/share', ttlHours: 2 }
const nodes = [{ nickname: '<作者>', time: 1700000000, message: ['<script>alert(1)</script>'] }]
const keyPrefix = 'lain:qqbot:forward-web:'

function redisMock () {
  let now = 0
  const records = new Map()
  const reads = []
  return {
    records,
    reads,
    advance (seconds) { now += seconds },
    async setEx (key, ttl, value) { records.set(key, { ttl, expiresAt: now + ttl, value }) },
    async get (key) {
      reads.push(key)
      const record = records.get(key)
      if (!record || now >= record.expiresAt) {
        records.delete(key)
        return null
      }
      return record.value
    }
  }
}

function forwardPath (record) {
  return new URL(record.url).pathname.slice('/share'.length)
}

function assertPrivacyHeaders (headers) {
  assert.equal(headers['cache-control'], 'no-store, max-age=0')
  assert.equal(headers['referrer-policy'], 'no-referrer')
  assert.equal(headers['x-robots-tag'], 'noindex, nofollow, noarchive')
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.match(headers['content-security-policy'], /default-src 'none'/)
  assert.match(headers['content-security-policy'], /frame-ancestors 'none'/)
}

test('createForwardRecord returns public metadata and stores escaped HTML with a Redis TTL', async () => {
  const redis = redisMock()
  const attachment = { type: 'file', name: 'attachment.txt' }
  const record = await createForwardRecord([...nodes, { message: [attachment] }], settings, redis)
  assert.match(record.url, /^https:\/\/public\.example\.test\/share\/forward\/[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(record, { url: record.url, extras: [attachment], nodeCount: 2, ttlHours: 2, title: '聊天记录' })
  const id = forwardPath(record).split('/').pop()
  assert.deepEqual([...redis.records.keys()], [keyPrefix + id])
  const { ttl, value } = redis.records.get(keyPrefix + id)
  assert.equal(ttl, 7200)
  assert.match(value, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(value, /Content-Security-Policy/)
})

test('record creation requires explicit opt-in and a public HTTPS address', async () => {
  const redis = redisMock()
  for (const baseUrl of ['http://public.example.test', 'https://localhost', 'https://intranet', 'https://127.0.0.1', 'https://10.0.0.2', 'https://[::1]', 'https://user@public.example.test', 'https://public.example.test?key=1']) {
    await assert.rejects(createForwardRecord(nodes, { ...settings, baseUrl }, redis))
  }
  await assert.rejects(createForwardRecord(nodes, { ...settings, enabled: 'true' }, redis))
  assert.equal(redis.records.size, 0)
})

function forwardVariants (id) {
  const encodedId = '%' + id.charCodeAt(0).toString(16) + id.slice(1)
  return [
    ['HEAD', `/forward/${id}`],
    ['POST', `/forward/${id}`],
    ['GET', `/forward/${encodedId}`],
    ['GET', `/%66orward/${id}`],
    ['GET', `/forward%2f${id}`],
    ['GET', `/other/../forward/${id}`],
    ['GET', `/%2e/forward/${id}`],
    ['GET', `/forward\\${id}`],
    ['GET', `/Forward/${id}`],
    ['GET', `/forward/${id}/`],
    ['GET', `/forward/${id.slice(1)}`],
    ['GET', `/forward/${id}0`]
  ]
}

test('forwardRequestId ignores QQ query parameters only on an exact GET path', () => {
  const id = 'a'.repeat(43)
  const path = `/forward/${id}`
  for (const query of ['?', '?qq_aio_chat_type=3', '?from=qq&view=card', `?id=${'b'.repeat(43)}&next=%2Fother`]) {
    assert.equal(forwardRequestId({ method: 'GET', url: path + query }), id)
    assert.equal(forwardRequestId({ method: 'GET', originalUrl: path + query, url: '/rewritten' }), id)
  }
  for (const [method, url] of forwardVariants(id)) {
    assert.equal(forwardRequestId({ method, url: `${url}?qq_aio_chat_type=3` }), undefined)
  }
})

test('forwardRequestId validates the raw GET target; isForwardLogPath recognizes variants', () => {
  const id = 'a'.repeat(43)
  const url = `/forward/${id}`
  assert.equal(forwardRequestId({ method: 'GET', url }), id)
  assert.equal(forwardRequestId({ method: 'GET', originalUrl: url, url: '/rewritten' }), id)
  for (const [method, originalUrl] of forwardVariants(id)) {
    assert.equal(forwardRequestId({ method, originalUrl, url }), undefined, `${method} ${originalUrl}`)
    assert.equal(isForwardLogPath(originalUrl), true, originalUrl)
  }
  for (const originalUrl of [`${url}\n`, `/forward/${id.slice(1)}`, `/forward/${id.slice(1)}!`]) {
    assert.equal(forwardRequestId({ method: 'GET', originalUrl }), undefined, originalUrl)
  }
  assert.equal(isForwardLogPath(`/other?next=${url}`), false)
  assert.equal(isForwardLogPath(`/forwarded/${id}`), false)
})

test('registerForwardRoute uses a regex and validates the raw target instead of Express params', async () => {
  const id = 'a'.repeat(43)
  const path = `/forward/${id}`
  const redis = redisMock()
  const handlers = []
  registerForwardRoute({
    get (pattern, handler) {
      assert.ok(pattern instanceof RegExp)
      if (pattern.exec(path)?.[1] !== id) return
      assert.equal(pattern.test(`/other/${id}`), false)
      handlers.push(handler)
    }
  }, () => settings, () => redis)
  assert.equal(handlers.length, 1)
  const handle = handlers[0]

  async function invoke (originalUrl, headers = {}) {
    const res = { setHeader () {}, end () {} }
    await handle({ method: 'GET', originalUrl, url: path, params: { 0: id, id }, headers, ip: 'test-client' }, res)
    return res.statusCode
  }

  assert.equal(await invoke(`${path}/?qq_aio_chat_type=3`), 404)
  assert.equal(await invoke(`${path}?qq_aio_chat_type=3`, { 'content-length': '8193' }), 413)
  assert.equal(await invoke(path, { 'transfer-encoding': 'chunked' }), 413)
  assert.deepEqual(redis.reads, [])
})

async function importWebSocket () {
  const entry = new URL('../adapter/WebSocket.js', import.meta.url)
  const stub = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
  const hooks = registerHooks({
    resolve (name, context, next) {
      if (context.parentURL === entry.href) {
        if (name === '../lib/config/config.js') return stub('export default { Server: {} }')
        if (name === './OneBotv11/index.js') return stub('export default class {}; export const OneBotv11WS = {}')
      }
      return next(name, context)
    }
  })
  try {
    return (await import(entry.href)).WebSocket
  } finally {
    hooks.deregister()
  }
}

function loopbackRequest (port, path, method = 'GET', headers = {}) {
  // Supplying a raw path preserves encodings, dot segments and empty queries on the wire.
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers, agent: false }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { body += chunk })
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    })
    req.on('error', reject)
    req.setTimeout(2000, () => req.destroy(new Error('Loopback request timed out')))
    req.end()
  })
}

test('WebSocket serves only exact enabled forward GETs anonymously and never logs forward IDs', async t => {
  const WebSocket = await importWebSocket()
  const redis = redisMock()
  const savedRedis = Object.getOwnPropertyDescriptor(globalThis, 'redis')
  globalThis.redis = redis
  t.after(() => {
    if (savedRedis) Object.defineProperty(globalThis, 'redis', savedRedis)
    else delete globalThis.redis
  })
  const expiringPath = forwardPath(await createForwardRecord(nodes, settings, redis))
  redis.advance(1)
  const path = forwardPath(await createForwardRecord(nodes, settings, redis))
  const id = path.split('/').pop()
  const missingId = 'b'.repeat(43)
  const token = 'loopback-test-token'
  const auth = { authorization: `Bearer ${token}` }
  const config = {
    host: '127.0.0.1',
    port: 0,
    auth: { token, allowLoopbackWithoutAuth: false },
    baseUrl: settings.baseUrl,
    forward: { enabled: true, ttlHours: settings.ttlHours },
    log: { enable: true, pretty: false }
  }
  const logs = []
  const capture = (...args) => { logs.push(args.join(' ')) }
  const server = new WebSocket({
    getConfig: () => config,
    logger: { info: capture, warn: capture, error: capture },
    wsPaths: {}
  })
  t.after(() => server.stop())
  await server.server()
  assert.equal(server.Server.address()?.address, '127.0.0.1')
  const send = (path, method, headers) => loopbackRequest(server.port, path, method, headers)

  // Prove ordinary authentication and access logging are active on this listener.
  assert.equal((await send('/auth-control')).status, 401)
  assert.equal((await send('/auth-control', 'GET', auth)).status, 404)
  assert.ok(logs.some(line => line.includes('http.access') && line.includes('/auth-control')))

  const success = await send(path)
  assert.equal(success.status, 200)
  assert.equal(success.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(success.headers['x-powered-by'], undefined)
  assertPrivacyHeaders(success.headers)
  assert.match(success.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)

  const qqPath = `${path}?qq_aio_chat_type=3&from=qq&id=${missingId}`
  const card = await send(qqPath)
  assert.equal(card.status, 200)
  assert.equal(card.body, success.body)
  assertPrivacyHeaders(card.headers)
  assert.deepEqual(redis.reads, [keyPrefix + id, keyPrefix + id])

  config.forward.enabled = false
  assert.equal((await send(path)).status, 401)
  assert.equal((await send(qqPath)).status, 401)
  const disabled = await send(qqPath, 'GET', auth)
  assert.equal(disabled.status, 404)
  assertPrivacyHeaders(disabled.headers)
  config.forward.enabled = true

  const variants = [
    ...forwardVariants(id),
    ['GET', `/forward/?id=${id}`],
    ['GET', `${path}/?from=qq`],
    ['POST', qqPath],
    ['HEAD', qqPath]
  ]
  for (const [method, variant] of variants) {
    const result = await send(variant, method)
    assert.equal(result.status, 401, `${method} ${variant}`)
    assert.equal(result.headers['www-authenticate'], 'Bearer')
    assert.equal((await send(variant, method, auth)).status, 404, `${method} ${variant} with auth`)
  }
  assert.equal(redis.reads.length, 2, 'rejected requests never reach Redis')

  redis.advance(7199) // The first record expires while the second remains valid.
  const expired = await send(`${expiringPath}?from=qq`)
  const missing = await send(`/forward/${missingId}?id=${id}`)
  assert.equal(expired.status, 404)
  assert.equal(missing.status, 404)
  assert.equal(expired.body, 'Not Found')
  assert.equal(missing.body, expired.body)
  assertPrivacyHeaders(expired.headers)
  assertPrivacyHeaders(missing.headers)

  for (let count = redis.reads.length; count < 60; count++) {
    assert.equal((await send(path)).status, 200, `request ${count + 1}`)
  }
  const limited = await send(qqPath)
  assert.equal(limited.status, 429)
  assertPrivacyHeaders(limited.headers)
  assert.equal(redis.reads.length, 60, 'rate-limited requests never reach Redis')

  const logged = logs.join('\n')
  const encodedId = '%' + id.charCodeAt(0).toString(16) + id.slice(1)
  assert.ok(!logged.includes('qq_aio_chat_type'), 'forward query leaked into server logs')
  for (const secret of [id, encodedId, expiringPath.split('/').pop(), missingId]) {
    assert.ok(!logged.includes(secret), 'forward ID leaked into server logs')
  }
})

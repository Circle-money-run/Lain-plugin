import WebSocket from 'ws'
import { randomUUID } from 'node:crypto'

// Never expose request headers, gateway URLs, upstream messages or transport errors.
class ProtocolError extends Error {
  constructor (code) {
    super(`KOOK request failed (${Number.isInteger(code) ? code : 'transport'})`)
    this.auth = [401, 403, 40100, 40101, 40102, 40103].includes(code)
  }
}

export function createAPI (token, { fetch = globalThis.fetch, timeout = 15000 } = {}) {
  if (typeof token !== 'string' || !/^[!-~]+$/.test(token)) throw new ProtocolError(401)
  const lifetime = new AbortController()
  async function request (path, params = {}, post = false) {
    const url = new URL(`https://www.kookapp.cn/api/v3/${path}`)
    const headers = { Authorization: `Bot ${token}` }
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeout)])
    let body
    if (params instanceof FormData) body = params
    else if (post) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(params)
    } else {
      for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, value)
    }
    try {
      signal.throwIfAborted()
      const res = await fetch(url, { method: post ? 'POST' : 'GET', headers, body, signal, redirect: 'error' })
      if (!res.ok) throw new ProtocolError(res.status)
      const json = await res.json()
      if (json?.code !== 0) throw new ProtocolError(json?.code)
      return { data: json.data }
    } catch (err) {
      throw err instanceof ProtocolError ? err : new ProtocolError()
    }
  }
  async function * pages (path, args, page = 1, pageSize = 50) {
    do {
      const result = await request(path, { ...args, page, page_size: pageSize })
      if (!Array.isArray(result.data?.items)) throw new ProtocolError()
      yield result
      if (!result.data.items.length || !(page < result.data.meta?.page_total)) break
      page++
    } while (true)
  }
  function messages (direct) {
    const path = direct ? 'direct-message' : 'message'
    return {
      async create (type, target_id, content, quote, extra) {
        const nonce = randomUUID()
        const result = await request(`${path}/create`, {
          type, target_id, content, quote, nonce, [direct ? 'chat_code' : 'temp_target_id']: extra
        }, true)
        if (!result.data?.msg_id || (result.data.nonce != null && result.data.nonce !== nonce)) throw new ProtocolError()
        return result
      },
      delete: msg_id => request(`${path}/delete`, { msg_id }, true),
      view: (msg_id, chat_code) => request(`${path}/view`, { msg_id, chat_code })
    }
  }
  return {
    abort: () => lifetime.abort(),
    gateway: { index: () => request('gateway/index', { compress: 0 }) },
    user: {
      me: () => request('user/me'),
      view: (user_id, guild_id) => request('user/view', { user_id, guild_id }),
      offline: () => request('user/offline', {}, true)
    },
    guild: {
      list: (...args) => pages('guild/list', {}, ...args),
      view: guild_id => request('guild/view', { guild_id }),
      userList: ({ guildId }, ...args) => pages('guild/user-list', { guild_id: guildId }, ...args),
      role: { list: (guild_id, ...args) => pages('guild-role/list', { guild_id }, ...args) }
    },
    channel: {
      list: (guild_id, ...args) => pages('channel/list', { guild_id }, ...args),
      view: target_id => request('channel/view', { target_id })
    },
    intimacy: { get: user_id => request('intimacy/index', { user_id }) },
    message: messages(false),
    directMessage: { ...messages(true), chat: { list: (...args) => pages('user-chat/list', {}, ...args) } },
    asset: {
      async create (bytes, { filename = 'file.bin', type } = {}) {
        const form = new FormData()
        form.append('file', new Blob([bytes], { type }), filename)
        const result = await request('asset/create', form, true)
        if (!result.data?.url) throw new ProtocolError()
        return result
      }
    }
  }
}

// A socket owns exactly one handshake, heartbeat and pong deadline. Old socket
// callbacks cannot affect its successor, even if terminate emits close later.
export class Gateway {
  #socket
  #session
  #sn = 0
  #pending = new Map()
  #failures = 0
  #stopped = false
  #retry
  #hello
  #pulse
  #deadline
  #queue = Promise.resolve()

  constructor (API, hooks, { Socket = WebSocket, heartbeat = 30000, pong = 6000, backoff = 1000 } = {}) {
    Object.assign(this, { API, hooks, Socket, heartbeat, pong, backoff })
  }

  async start () {
    try {
      const { data } = await this.API.gateway.index()
      if (this.#stopped) return
      const url = new URL(data.url)
      if (url.protocol !== 'wss:') throw new ProtocolError()
      const resume = Boolean(this.#session)
      if (resume) {
        url.searchParams.set('resume', '1')
        url.searchParams.set('sessionId', this.#session)
        url.searchParams.set('sn', this.#sn)
      }
      const ws = this.#socket = new this.Socket(url.href, { maxPayload: 4 * 1024 * 1024 })
      let ready = false
      const fail = (fresh = false, auth = false) => {
        if (ws === this.#socket) this.#disconnect(fresh || (resume && !ready), auth)
      }
      this.#hello = setTimeout(() => fail(), 10000)
      ws.on('error', () => fail())
      ws.on('close', () => fail())
      ws.on('message', frame => {
        if (ws !== this.#socket) return
        let packet
        try { packet = JSON.parse(frame.toString()) } catch { return fail() }
        const { s, sn, d } = packet || {}
        if (s === 5) return fail(true)
        if (s === 3) return clearTimeout(this.#deadline)
        if (s === 0 && (ready || resume)) return this.#event(sn, d, fail)
        if (s !== 1 && !(s === 6 && resume)) return
        if ((s === 1 || d?.code != null) && d?.code !== 0) return fail(true, new ProtocolError(d?.code).auth)
        this.#session = d?.session_id || this.#session
        if (!this.#session) return fail(true)
        if (ready) return
        ready = true
        this.#failures = 0
        clearTimeout(this.#hello)
        this.#pulse = setInterval(() => {
          if (this.#socket !== ws) return
          this.#deadline = setTimeout(() => fail(), this.pong)
          try { ws.send(JSON.stringify({ s: 2, sn: this.#sn })) } catch { fail() }
        }, this.heartbeat)
        this.hooks.online()
      })
    } catch (err) { this.#disconnect(false, err.auth) }
  }

  #event (sn, data, fail) {
    if (!Number.isSafeInteger(sn) || sn < 1 || sn > 65535 || !data) return
    const distance = (sn - this.#sn + 65535) % 65535
    if (!distance || distance > 32767 || this.#pending.has(sn)) return
    if (this.#pending.size >= 1024 && distance > 1) return fail()
    this.#pending.set(sn, data)
    // Acknowledge only a contiguous prefix; the server can replay gaps.
    while (this.#pending.has(this.#sn + 1)) {
      const next = this.#pending.get(++this.#sn)
      this.#pending.delete(this.#sn)
      if (this.#sn === 65535) this.#sn = 0
      this.#queue = this.#queue.then(() => !this.#stopped && this.hooks.event(next))
        .catch(() => this.hooks.warn('事件处理失败'))
    }
  }

  #clear () {
    clearTimeout(this.#retry)
    clearTimeout(this.#hello)
    clearInterval(this.#pulse)
    clearTimeout(this.#deadline)
    const ws = this.#socket
    this.#socket = undefined
    ws?.terminate()
    this.#pending.clear()
  }

  #disconnect (fresh, fatal) {
    if (this.#stopped) return
    this.#clear()
    if (fresh) {
      this.#session = undefined
      this.#sn = 0
    }
    this.hooks.offline(fatal)
    if (!fatal) {
      const delay = Math.min(60000, this.backoff * 2 ** this.#failures++)
      this.#retry = setTimeout(() => this.start(), delay)
    }
  }

  stop () {
    this.#stopped = true
    this.#clear()
    this.API.abort()
  }
}

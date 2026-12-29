import { EventEmitter } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { HttpsProxyAgent } from 'https-proxy-agent'

export const DEFAULT_BASE_API = 'https://api.telegram.org'
const tokenPattern = /^\d+:[\w-]+$/

export function validateToken (token) {
  return typeof token === 'string' && tokenPattern.test(token.trim())
}

export function normalizeNetwork ({ proxy = '', reverseProxy = '' } = {}) {
  let cleanProxy = ''
  if (proxy !== undefined && proxy !== null && proxy !== '') {
    if (typeof proxy !== 'string' || /[\s\\?#\x00-\x1f]/.test(proxy)) {
      throw new Error('Telegram 正向代理地址无效')
    }
    const url = new URL(proxy)
    if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/') {
      throw new Error('Telegram 正向代理仅支持 http:// 或 https:// 且不含路径')
    }
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
    cleanProxy = url.href
  }

  let cleanReverse = ''
  if (reverseProxy !== undefined && reverseProxy !== null && reverseProxy !== '') {
    if (typeof reverseProxy !== 'string' || /[\s\\?#\x00-\x1f]/.test(reverseProxy)) {
      throw new Error('Telegram 反向代理地址无效')
    }
    const raw = reverseProxy.includes('://') ? reverseProxy : `https://${reverseProxy}`
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
      throw new Error('Telegram 反向代理地址无效，不支持认证信息或查询参数')
    }
    cleanReverse = url.href.replace(/\/+$/, '')
  }

  return { proxy: cleanProxy, reverseProxy: cleanReverse }
}

function createProxyAgent (proxyHref) {
  if (!proxyHref) return undefined
  const url = new URL(proxyHref)
  const auth = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
  const token = auth === ':' ? undefined : `Basic ${Buffer.from(auth).toString('base64')}`
  // 避免将代理账号密码直接放入 Agent URL 中被日志打印。
  return new HttpsProxyAgent(url.origin, {
    headers: () => token ? { 'Proxy-Authorization': token } : {}
  })
}

export class TelegramClient extends EventEmitter {
  constructor (token, { baseApiUrl = '', proxy = '', timeout = 60000, pollTimeout = 50 } = {}) {
    super()
    const trimmed = typeof token === 'string' ? token.trim() : ''
    if (!validateToken(trimmed)) {
      throw new Error('Telegram Bot Token 格式错误')
    }
    Object.defineProperty(this, 'token', { value: trimmed })
    const network = normalizeNetwork({ proxy, reverseProxy: baseApiUrl })
    this.baseApiUrl = network.reverseProxy || DEFAULT_BASE_API
    this.agent = createProxyAgent(network.proxy)
    this.timeout = timeout
    this.pollTimeout = pollTimeout
    this.offset = 0
  }

  sanitize (message) {
    return String(message ?? '').replaceAll(this.token, '[REDACTED]')
  }

  async request (method, params, files, signal, timeout) {
    const url = `${this.baseApiUrl}/bot${this.token}/${method}`
    let body
    if (Object.keys(files).length) {
      body = new FormData()
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
          body.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
        }
      }
      for (const [key, file] of Object.entries(files)) {
        body.set(
          key,
          new Blob([file.data], { type: file.contentType || 'application/octet-stream' }),
          file.filename || 'file'
        )
      }
    } else {
      body = JSON.stringify(params)
    }

    const encoded = new Request(url, { method: 'POST', body })
    const headers = Object.fromEntries(encoded.headers)
    if (typeof body === 'string') headers['content-type'] = 'application/json'
    const deadline = AbortSignal.timeout(timeout)
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline

    return new Promise((resolve, reject) => {
      const transport = url.startsWith('https:') ? https : http
      const req = transport.request(url, {
        method: 'POST',
        headers,
        agent: this.agent,
        signal: requestSignal
      }, async res => {
        try {
          const chunks = []
          for await (const chunk of res) chunks.push(chunk)
          let result
          try {
            result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          } catch {
            throw new Error(`Telegram ${method}: HTTP ${res.statusCode} 返回了非 JSON 响应`)
          }
          if (res.statusCode < 200 || res.statusCode >= 300 || result?.ok !== true) {
            const error = new Error(`Telegram ${method}: ${result?.description || `HTTP ${res.statusCode}`}`)
            error.code = result?.error_code || res.statusCode
            error.parameters = result?.parameters
            error.auth = [401, 404].includes(error.code)
            throw error
          }
          resolve(result.result)
        } catch (error) {
          reject(error)
        }
      })
      req.on('error', reject)
      pipeline(Readable.fromWeb(encoded.body), req).catch(reject)
    })
  }

  async callApi (method, params = {}, files = {}, { signal, timeout = this.timeout } = {}) {
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(method)) throw new Error('Telegram API 方法名无效')
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.request(method, params, files, signal, timeout)
      } catch (cause) {
        if (cause.code === 429 && attempt === 0 && Number.isFinite(cause.parameters?.retry_after)) {
          await sleep(Math.max(0, cause.parameters.retry_after) * 1000, undefined, { signal })
          continue
        }
        const error = new Error(this.sanitize(cause.message))
        error.code = cause.code
        error.parameters = cause.parameters
        error.auth = Boolean(cause.auth)
        throw error
      }
    }
  }

  getMe () { return this.callApi('getMe') }
  getChat (chat_id) { return this.callApi('getChat', { chat_id }) }
  getChatMember (chat_id, user_id) { return this.callApi('getChatMember', { chat_id, user_id }) }
  getFile (file_id) { return this.callApi('getFile', { file_id }) }

  async getFileLink (file_id) {
    const file = await this.getFile(file_id)
    if (!file?.file_path) return ''
    return `${this.baseApiUrl}/file/bot${this.token}/${file.file_path}`
  }

  deleteMessage (chat_id, message_id, opts = {}) {
    return this.callApi('deleteMessage', { ...opts, chat_id, message_id })
  }

  answerCallbackQuery (callback_query_id, opts = {}) {
    return this.callApi('answerCallbackQuery', { ...opts, callback_query_id })
  }

  messageOptions (opts = {}) {
    const params = { ...opts }
    if (params.reply_to_message_id !== undefined) {
      params.reply_parameters ??= {
        message_id: params.reply_to_message_id,
        allow_sending_without_reply: params.allow_sending_without_reply ?? true
      }
      delete params.reply_to_message_id
      delete params.allow_sending_without_reply
    }
    return params
  }

  sendMessage (chat_id, text, opts = {}) {
    return this.callApi('sendMessage', { ...this.messageOptions(opts), chat_id, text })
  }

  sendMedia (method, field, chat_id, media, opts = {}, fileOpts = {}) {
    const params = { ...this.messageOptions(opts), chat_id }
    if (Buffer.isBuffer(media) || media instanceof Uint8Array) {
      return this.callApi(method, params, {
        [field]: { data: media, filename: fileOpts.filename, contentType: fileOpts.contentType }
      })
    }
    params[field] = media
    return this.callApi(method, params)
  }

  sendPhoto (chat_id, media, opts = {}, fileOpts) { return this.sendMedia('sendPhoto', 'photo', chat_id, media, opts, fileOpts) }
  sendDocument (chat_id, media, opts = {}, fileOpts) { return this.sendMedia('sendDocument', 'document', chat_id, media, opts, fileOpts) }
  sendAudio (chat_id, media, opts = {}, fileOpts) { return this.sendMedia('sendAudio', 'audio', chat_id, media, opts, fileOpts) }
  sendVoice (chat_id, media, opts = {}, fileOpts) { return this.sendMedia('sendVoice', 'voice', chat_id, media, opts, fileOpts) }
  sendVideo (chat_id, media, opts = {}, fileOpts) { return this.sendMedia('sendVideo', 'video', chat_id, media, opts, fileOpts) }

  async poll (signal) {
    let failures = 0
    while (!signal.aborted) {
      try {
        const updates = await this.callApi('getUpdates', {
          offset: this.offset,
          timeout: this.pollTimeout,
          allowed_updates: ['message', 'callback_query']
        }, {}, { signal, timeout: Math.max(this.timeout, (this.pollTimeout + 15) * 1000) })
        if (failures > 0) {
          failures = 0
          this.emit('polling_recovered')
        }
        for (const update of updates) {
          if (signal.aborted) return
          this.offset = update.update_id + 1
          try {
            if (update.message) this.emit('message', update.message)
            else if (update.callback_query) this.emit('callback_query', update.callback_query)
          } catch (error) {
            this.emit('polling_error', error)
          }
        }
      } catch (error) {
        if (signal.aborted) return
        this.emit('polling_error', error)
        if (error.auth) {
          this.emit('fatal', error)
          return
        }
        const delay = Math.max(
          Math.min(1000 * 2 ** Math.min(failures++, 5), 30000),
          (error.parameters?.retry_after || 0) * 1000
        )
        await sleep(delay, undefined, { signal }).catch(() => {})
      }
    }
  }

  async startPolling () {
    if (this.pollingTask) return
    this.pollingController = new AbortController()
    this.pollingTask = this.poll(this.pollingController.signal).finally(() => {
      this.pollingTask = undefined
    })
  }

  async stopPolling () {
    this.pollingController?.abort()
    await this.pollingTask
    this.agent?.destroy()
  }
}

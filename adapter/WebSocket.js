import crypto from 'node:crypto'
import fs from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { isIP } from 'node:net'
import path from 'node:path'
import express from 'express'
import { forwardAssetName, forwardRequestId, isForwardLogPath, registerForwardRoute } from './QQBot/forwardWeb.js'
import { getForwardSettings } from './QQBot/forwardSettings.js'
import WS from 'ws'
import Cfg from '../lib/config/config.js'
import OneBot, { OneBotv11WS } from './OneBotv11/index.js'

const VALID_LOG_LEVELS = new Set(['debug', 'info', 'mark', 'warn', 'error'])
const SAFE_DIAGNOSTIC_HEADERS = new Set(['host', 'user-agent', 'x-self-id', 'x-bot-appid', 'x-forwarded-for', 'x-real-ip'])
const SENSITIVE_KEY_RE = /^(authorization|proxy-authorization|cookie|set-cookie|access_token|token|key|api[-_]?key|secret|password|x-api-key|x-auth-token|x-signature-.*)$/i
const TEMP_FILE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,127}\.[a-z0-9]{1,16}$/i

export function safeEqual (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length === bufB.length) {
    return crypto.timingSafeEqual(bufA, bufB)
  }
  const digestA = crypto.createHash('sha256').update(bufA).digest()
  const digestB = crypto.createHash('sha256').update(bufB).digest()
  crypto.timingSafeEqual(digestA, digestB)
  return false
}

export function isLoopbackAddress (addr) {
  if (typeof addr !== 'string') return false
  let ip = addr.trim()
  if (!ip) return false
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1)
  const zoneIdx = ip.indexOf('%')
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx)
  if (ip === '::1') return true
  if (ip.toLowerCase().startsWith('::ffff:')) ip = ip.slice(7)
  if (isIP(ip) === 4) return ip.startsWith('127.')
  return false
}

function extractForwardedIps (headers = {}) {
  const ips = []
  const xff = headers['x-forwarded-for']
  if (typeof xff === 'string' && xff.trim()) {
    for (const part of xff.split(',')) {
      const cleaned = part.trim()
      if (cleaned) ips.push(cleaned)
    }
  }
  const xri = headers['x-real-ip']
  if (typeof xri === 'string' && xri.trim()) ips.push(xri.trim())
  const forwarded = headers.forwarded
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const matches = forwarded.matchAll(/for=([^;,\s]+)/gi)
    for (const match of matches) {
      let val = match[1].replace(/^"|"$/g, '')
      if (val.startsWith('[')) {
        const end = val.indexOf(']')
        if (end !== -1) val = val.slice(1, end)
      } else {
        val = val.replace(/:\d+$/, '')
      }
      if (val) ips.push(val)
    }
  }
  return ips
}

export function isLoopbackRequest (req) {
  const remote = req?.socket?.remoteAddress || req?.connection?.remoteAddress || ''
  if (!isLoopbackAddress(remote)) return false
  const forwarded = extractForwardedIps(req?.headers)
  if (forwarded.length > 0) {
    return forwarded.every(ip => isLoopbackAddress(ip))
  }
  return true
}

export function isSensitiveKey (key, extraKeys = new Set()) {
  if (typeof key !== 'string' || !key) return false
  const lower = key.toLowerCase()
  return extraKeys.has(lower) || SENSITIVE_KEY_RE.test(lower)
}

export function sanitizeUrl (rawUrl, extraKeys = new Set()) {
  if (typeof rawUrl !== 'string' || !rawUrl) return '/'
  if (isForwardLogPath(rawUrl)) return '/forward/[id]'
  try {
    const parsed = new URL(rawUrl, 'http://localhost')
    if (!parsed.search) return parsed.pathname
    const pairs = []
    for (const [k, v] of parsed.searchParams.entries()) {
      const safeVal = isSensitiveKey(k, extraKeys) ? '[REDACTED]' : v
      pairs.push(`${encodeURIComponent(k)}=${safeVal === '[REDACTED]' ? '[REDACTED]' : encodeURIComponent(safeVal)}`)
    }
    return pairs.length ? `${parsed.pathname}?${pairs.join('&')}` : parsed.pathname
  } catch {
    return rawUrl.replace(/([?&](?:access_token|token|key|secret|password|authorization)=)[^&#\s]*/gi, '$1[REDACTED]')
  }
}

export function sanitizeHeaders (headers = {}, extraKeys = new Set()) {
  const result = {}
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase()
    result[lower] = isSensitiveKey(lower, extraKeys) ? '[REDACTED]' : v
  }
  return result
}

function pickLogHeaders (headers = {}, extraKeys = new Set()) {
  const result = {}
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase()
    if (isSensitiveKey(lower, extraKeys)) {
      result[lower] = '[REDACTED]'
    } else if (SAFE_DIAGNOSTIC_HEADERS.has(lower)) {
      result[lower] = v
    }
  }
  return Object.keys(result).length ? result : undefined
}

function parseRequestUrl (rawUrl) {
  try {
    return new URL(rawUrl || '/', 'http://localhost')
  } catch {
    return null
  }
}

function normalizeHeaderAuth (headers) {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return []
  const entries = []
  for (const [k, v] of Object.entries(headers)) {
    const key = String(k || '').trim().toLowerCase()
    const val = v == null ? '' : String(v)
    if (key && val) entries.push([key, val])
  }
  return entries
}

export function authenticateRequest (req, parsedUrl, authConfig = {}) {
  const expectedToken = typeof authConfig?.token === 'string' ? authConfig.token.trim() : ''
  const headerEntries = normalizeHeaderAuth(authConfig?.headers)
  const allowLoopback = authConfig?.allowLoopbackWithoutAuth !== false
  const hasAuth = Boolean(expectedToken) || headerEntries.length > 0

  if (!hasAuth) {
    if (allowLoopback && isLoopbackRequest(req)) {
      return { ok: true, method: 'loopback' }
    }
    return { ok: false, reason: allowLoopback ? 'loopback_required' : 'auth_required' }
  }

  if (expectedToken) {
    const authHeader = req?.headers?.authorization
    if (typeof authHeader === 'string') {
      const match = authHeader.match(/^Bearer\s+(.+)$/i)
      if (match && safeEqual(match[1].trim(), expectedToken)) {
        return { ok: true, method: 'bearer' }
      }
    }
    const queryToken = parsedUrl?.searchParams?.get('access_token')
    if (typeof queryToken === 'string' && queryToken && safeEqual(queryToken, expectedToken)) {
      return { ok: true, method: 'query' }
    }
  }

  if (headerEntries.length > 0) {
    const allMatched = headerEntries.every(([key, expected]) => {
      const actual = req?.headers?.[key]
      return typeof actual === 'string' && safeEqual(actual, expected)
    })
    if (allMatched) {
      return { ok: true, method: 'headers' }
    }
  }

  return { ok: false, reason: 'invalid_credentials' }
}

function rejectUpgrade (socket, statusCode, statusText) {
  if (!socket || socket.destroyed) return
  if (socket.writable) {
    const body = statusText
    const headers = [
      `HTTP/1.1 ${statusCode} ${statusText}`,
      'Connection: close',
      'Content-Type: text/plain; charset=utf-8',
      `Content-Length: ${Buffer.byteLength(body)}`
    ]
    if (statusCode === 401) headers.push('WWW-Authenticate: Bearer')
    socket.end(`${headers.join('\r\n')}\r\n\r\n${body}`)
  }
  const timer = setTimeout(() => {
    if (!socket.destroyed) socket.destroy()
  }, 1000)
  timer.unref?.()
}

function cleanupTempFile (filesMap, name, record, fallbackPath) {
  if (record?.timer) clearTimeout(record.timer)
  filesMap?.delete(name)
  const target = record?.path || fallbackPath
  if (target) fs.promises.unlink(target).catch(() => {})
}

export class WebSocket {
  constructor (options = {}) {
    this.count = 0
    this.configProvider = options.getConfig || (() => Cfg.Server)
    this.customLogger = options.logger || null
    this.fileDir = path.resolve(options.fileDir || path.join(process.cwd(), 'temp', 'FileToUrl'))
    this.customFiles = options.filesStore || null
    this.skipAuthCounts = new Map([['/health', 1]])
    this.path = options.wsPaths || {
      '/OneBotv11': OneBotv11WS
    }
    this.Server = null
    this.HttpsServer = null
    this.httpsEnabled = false
    this.httpsPort = null
    this.syncConfig()
  }

  getServerConfig () {
    return this.configProvider() || {}
  }

  syncConfig () {
    const cfg = this.getServerConfig()
    this.host = cfg.host || '127.0.0.1'
    this.port = Number.isInteger(Number(cfg.port)) ? Number(cfg.port) : 2955
    this.httpsEnabled = Boolean(cfg.https?.enable)
    this.httpsPort = Number.isInteger(Number(cfg.https?.port)) ? Number(cfg.https.port) : 2956
  }

  getLogger () {
    return this.customLogger || globalThis.logger || console
  }

  getFilesMap () {
    if (this.customFiles) return this.customFiles
    if (typeof lain !== 'undefined') {
      if (!lain.Files) lain.Files = new Map()
      return lain.Files
    }
    this.customFiles = new Map()
    return this.customFiles
  }

  getSensitiveKeys () {
    const keys = new Set()
    const headers = this.getServerConfig().auth?.headers
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      for (const k of Object.keys(headers)) {
        const lower = String(k || '').trim().toLowerCase()
        if (lower) keys.add(lower)
      }
    }
    return keys
  }

  addSkipAuth (routePath) {
    if (typeof routePath !== 'string' || !routePath) return
    this.skipAuthCounts.set(routePath, (this.skipAuthCounts.get(routePath) || 0) + 1)
  }

  removeSkipAuth (routePath) {
    if (typeof routePath !== 'string' || !routePath) return
    const next = (this.skipAuthCounts.get(routePath) || 0) - 1
    if (next <= 0) this.skipAuthCounts.delete(routePath)
    else this.skipAuthCounts.set(routePath, next)
  }

  shouldSkipAuth (pathname) {
    if (typeof pathname !== 'string') return false
    if (this.skipAuthCounts.has(pathname)) return true
    return pathname === '/api/File' || pathname.startsWith('/api/File/')
  }

  isQuietPath (pathname) {
    const quietPaths = this.getServerConfig().log?.quietPaths
    if (!Array.isArray(quietPaths)) return false
    return quietPaths.includes(pathname)
  }

  logEvent (event, fields = {}, levelOverride = null) {
    const logCfg = this.getServerConfig().log || {}
    if (logCfg.enable === false && levelOverride !== 'error') return
    const configuredLevel = VALID_LOG_LEVELS.has(logCfg.level) ? logCfg.level : 'info'
    const level = VALID_LOG_LEVELS.has(levelOverride) ? levelOverride : configuredLevel
    const log = this.getLogger()
    const fn = typeof log?.[level] === 'function' ? log[level] : (typeof log?.info === 'function' ? log.info : console.log)
    const payload = { event, ...fields }
    const pretty = logCfg.pretty !== false
    const formatted = pretty ? `\n${JSON.stringify(payload, null, 2)}` : JSON.stringify(payload)
    fn.call(log, '[Lain-plugin][Server]', formatted)
  }

  start () {
    this.server().catch((error) => {
      this.logEvent('server.error', { message: error?.message || String(error) }, 'error')
    })
    this.client()
  }

  createRequestHandler (app) {
    return (req, res) => {
      app(req, res, (err) => {
        if (res.headersSent || res.writableEnded) return
        if (err) {
          const status = Number.isInteger(err.status || err.statusCode) ? (err.status || err.statusCode) : 500
          const message = status < 500
            ? (isForwardLogPath(req.originalUrl || req.url) ? 'Bad Request' : (err.message || 'Bad Request'))
            : 'Internal Server Error'
          this.logEvent('http.error', {
            method: req.method,
            url: sanitizeUrl(req.url, this.getSensitiveKeys()),
            status,
            message
          }, status >= 500 ? 'error' : 'warn')
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ ok: false, error: message }))
          return
        }
        res.statusCode = 404
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ ok: false, error: 'Not Found' }))
      })
    }
  }

  handleUpgrade (request, socket, head) {
    const sensitiveKeys = this.getSensitiveKeys()
    const ip = request?.socket?.remoteAddress || ''
    const parsedUrl = parseRequestUrl(request.url)
    if (!parsedUrl) {
      this.logEvent('ws.upgrade.rejected', {
        url: sanitizeUrl(request.url, sensitiveKeys),
        status: 400,
        reason: 'invalid_url',
        ip
      }, 'warn')
      return rejectUpgrade(socket, 400, 'Bad Request')
    }

    const pathname = parsedUrl.pathname
    const safeUrl = sanitizeUrl(request.url, sensitiveKeys)
    const loggedPath = isForwardLogPath(request.url) ? '/forward/[id]' : pathname
    const wss = this.path[pathname]
    if (!wss) {
      this.logEvent('ws.upgrade.rejected', {
        path: loggedPath,
        url: safeUrl,
        status: 404,
        reason: 'not_found',
        ip,
        headers: pickLogHeaders(request.headers, sensitiveKeys)
      }, 'warn')
      return rejectUpgrade(socket, 404, 'Not Found')
    }

    let authMethod = 'skip'
    if (!this.shouldSkipAuth(pathname)) {
      const auth = authenticateRequest(request, parsedUrl, this.getServerConfig().auth)
      if (!auth.ok) {
        this.logEvent('ws.upgrade.rejected', {
          path: loggedPath,
          url: safeUrl,
          status: 401,
          reason: auth.reason,
          ip,
          headers: pickLogHeaders(request.headers, sensitiveKeys)
        }, 'warn')
        return rejectUpgrade(socket, 401, 'Unauthorized')
      }
      authMethod = auth.method
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      const connectedAt = Date.now()
      const selfId = request.headers?.['x-self-id'] ? String(request.headers['x-self-id']) : undefined
      this.logEvent('ws.connected', {
        path: loggedPath,
        url: safeUrl,
        ip,
        selfId,
        auth: authMethod,
        headers: pickLogHeaders(request.headers, sensitiveKeys)
      })
      ws.once('close', (code) => {
        this.logEvent('ws.closed', {
          path: loggedPath,
          ip,
          selfId,
          code,
          durationMs: Date.now() - connectedAt
        })
      })
      wss.emit('connection', ws, request)
    })
  }

  async server () {
    this.syncConfig()
    if (typeof lain !== 'undefined') {
      /** 临时文件 */
      lain.Files ??= new Map()
    }

    const app = express()
    app.disable('x-powered-by')
    this.app = app

    // 全局安全响应头
    app.use((req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      next()
    })

    // 结构化脱敏访问日志
    app.use((req, res, next) => {
      const start = Date.now()
      const rawUrl = req.originalUrl || req.url
      const parsedUrl = parseRequestUrl(rawUrl)
      const pathname = parsedUrl?.pathname || req.path || '/'
      const forwardPage = isForwardLogPath(rawUrl)
      const loggedPath = forwardPage ? '/forward/[id]' : pathname
      res.on('finish', () => {
        if (this.isQuietPath(loggedPath) && res.statusCode < 400) return
        const sensitiveKeys = this.getSensitiveKeys()
        const level = res.statusCode >= 500 ? 'error' : (res.statusCode >= 400 ? 'warn' : null)
        this.logEvent('http.access', {
          method: req.method,
          path: loggedPath,
          url: sanitizeUrl(rawUrl, sensitiveKeys),
          status: res.statusCode,
          durationMs: Date.now() - start,
          ip: req.socket?.remoteAddress || '',
          auth: req._lainAuthMethod || 'none',
          headers: pickLogHeaders(req.headers, sensitiveKeys)
        }, level)
      })
      next()
    })

    // 全局鉴权中间件（跳过 skipAuth 路径及受控 /api/File 和精确的转发页 GET）
    app.use((req, res, next) => {
      const rawUrl = req.originalUrl || req.url
      const parsedUrl = parseRequestUrl(rawUrl)
      const pathname = parsedUrl?.pathname || req.path || '/'
      if ((forwardRequestId(req) || forwardAssetName(req)) && getForwardSettings(this.getServerConfig()).enabled) {
        req._lainAuthMethod = 'forward-link'
        return next()
      }
      if (this.shouldSkipAuth(pathname)) {
        req._lainAuthMethod = 'skip'
        return next()
      }
      const auth = authenticateRequest(req, parsedUrl, this.getServerConfig().auth)
      if (!auth.ok) {
        req._lainAuthMethod = `rejected:${auth.reason}`
        res.setHeader('WWW-Authenticate', 'Bearer')
        return res.status(401).json({ ok: false, error: 'Unauthorized' })
      }
      req._lainAuthMethod = auth.method
      next()
    })

    // QQ 转发页面使用与全局鉴权相同的动态开关和 HTTPS 配置。
    registerForwardRoute(app, () => getForwardSettings(this.getServerConfig()), () => globalThis.redis)

    // 轻量健康检查
    app.get('/health', (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.json({
        ok: true,
        uptime: Math.floor(process.uptime())
      })
    })

    // 受控临时文件下载路由（替代裸 express.static）
    app.get('/api/File/:name', (req, res) => {
      const name = req.params.name
      if (typeof name !== 'string' || !TEMP_FILE_NAME_RE.test(name)) {
        return res.status(404).json({ ok: false, error: 'Not Found' })
      }

      const filesMap = this.getFilesMap()
      const file = filesMap.get(name)
      if (!file) {
        return res.status(404).json({ ok: false, error: 'Not Found' })
      }

      const targetPath = path.resolve(this.fileDir, name)
      const fileDirPrefix = this.fileDir.endsWith(path.sep) ? this.fileDir : this.fileDir + path.sep
      if (!targetPath.startsWith(fileDirPrefix)) {
        return res.status(404).json({ ok: false, error: 'Not Found' })
      }

      if (file.expireAt && Date.now() >= file.expireAt) {
        cleanupTempFile(filesMap, name, file, targetPath)
        return res.status(404).json({ ok: false, error: 'Not Found' })
      }

      if (Number.isFinite(file.times) && file.times <= 0) {
        cleanupTempFile(filesMap, name, file, targetPath)
        return res.status(404).json({ ok: false, error: 'Not Found' })
      }

      if (!fs.existsSync(targetPath)) {
        cleanupTempFile(filesMap, name, file, targetPath)
        return res.status(404).json({ ok: false, error: 'Not Found' })
      }

      let exhausted = false
      if (req.method === 'GET' && Number.isFinite(file.times)) {
        file.times -= 1
        if (file.times <= 0) {
          exhausted = true
          if (file.timer) clearTimeout(file.timer)
          filesMap.delete(name)
        }
      }

      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'no-store')
      if (file.mime) res.type(file.mime)
      res.sendFile(targetPath, (err) => {
        if (exhausted) fs.promises.unlink(targetPath).catch(() => {})
        if (err && !res.headersSent) {
          res.status(404).json({ ok: false, error: 'Not Found' })
        }
      })
    })

    // 拦截其他非法 /api/File/* 访问
    app.use('/api/File', (req, res) => {
      res.status(404).json({ ok: false, error: 'Not Found' })
    })

    const requestHandler = this.createRequestHandler(app)
    const cfg = this.getServerConfig()
    const httpsCfg = cfg.https || {}
    const samePortHttps = Boolean(httpsCfg.enable) && this.port > 0 && Number(httpsCfg.port) === this.port
    const startTasks = []

    const bindServer = (srv, protocol, port) => new Promise((resolve) => {
      srv.on('upgrade', (request, socket, head) => this.handleUpgrade(request, socket, head))
      srv.on('error', (error) => {
        const log = this.getLogger()
        if (error.code === 'EADDRINUSE') {
          log.error(`[Lain-plugin] ${protocol.toUpperCase()} 端口 ${port} 已被占用，请自行解除`)
        } else {
          this.logEvent('server.error', { protocol, code: error.code, message: error.message }, 'error')
        }
        resolve(false)
      })
      srv.listen(port, this.host, () => {
        const address = srv.address()
        const actualPort = typeof address === 'object' && address ? address.port : port
        if (protocol === 'http') this.port = actualPort
        else {
          this.httpsPort = actualPort
          if (samePortHttps) this.port = actualPort
        }
        this.log(protocol, actualPort)
        resolve(true)
      })
    })

    if (!samePortHttps) {
      this.Server = createHttpServer(requestHandler)
      startTasks.push(bindServer(this.Server, 'http', this.port))
    }

    if (httpsCfg.enable) {
      try {
        if (!httpsCfg.key || !httpsCfg.cert) {
          throw new Error('已启用 HTTPS，但未配置 https.key 或 https.cert 路径')
        }
        const key = fs.readFileSync(path.resolve(httpsCfg.key))
        const cert = fs.readFileSync(path.resolve(httpsCfg.cert))
        this.HttpsServer = createHttpsServer({ key, cert }, requestHandler)
        if (samePortHttps) this.Server = this.HttpsServer
        startTasks.push(bindServer(this.HttpsServer, 'https', this.httpsPort))
      } catch (error) {
        this.httpsEnabled = false
        this.getLogger().error(`[Lain-plugin] HTTPS 服务启动失败：${error.message}`)
      }
    }

    await Promise.all(startTasks)
  }

  async stop () {
    const closeOne = (srv) => new Promise((resolve) => {
      if (!srv || !srv.listening) return resolve()
      srv.close(() => resolve())
    })
    const servers = new Set([this.Server, this.HttpsServer].filter(Boolean))
    await Promise.all([...servers].map(closeOne))
    this.Server = null
    this.HttpsServer = null
  }

  /** 打印启动日志 */
  log (protocol = 'http', port = this.port) {
    const log = this.getLogger()
    const blue = typeof log?.blue === 'function' ? text => log.blue(text) : text => text
    const wsProto = protocol === 'https' ? 'wss' : 'ws'
    const displayHost = this.host === '0.0.0.0' || this.host === '::' ? 'localhost' : this.host
    const authCfg = this.getServerConfig().auth || {}
    const hasAuth = Boolean(typeof authCfg.token === 'string' && authCfg.token.trim()) || normalizeHeaderAuth(authCfg.headers).length > 0
    const authMode = hasAuth
      ? '已启用鉴权'
      : (authCfg.allowLoopbackWithoutAuth !== false ? '未配置鉴权（仅允许本机回环直连）' : '未配置鉴权（已禁用免鉴权访问）')

    log.info('Lain-plugin', `${protocol.toUpperCase()} 服务器：${blue(`${protocol}://${displayHost}:${port}`)}（${authMode}）`)
    Object.keys(this.path).forEach((key) => {
      log.info('Lain-plugin', `本地 ${key.replace('/', '')} 连接地址：${blue(`${wsProto}://${displayHost}:${port}${key}`)}`)
    })
    this.logEvent('server.listening', {
      protocol,
      host: this.host,
      port,
      authEnabled: hasAuth,
      paths: Object.keys(this.path)
    })
  }

  async client (ws) {
    const data = this.getServerConfig().Client
    if (!data?.qq || !data?.ws) return false
    const headers = {}
    if (data.token) headers.Authorization = `Bearer ${data.token}`
    try {
      ws = new WS(data.ws, { headers })
    } catch (error) {
      this.getLogger().error('[Lain-plugin] 正向 WS 初始化失败：', error.message)
      return false
    }
    ws.on('open', async () => {
      const request = { headers: { 'x-self-id': data.qq } }
      new OneBot(ws, request)
    })

    // 关闭处理
    ws.on('close', () => {
      this.count++
      this.getLogger().warn(`开始尝试重新连接第${this.count}`)
      setTimeout(() => { this.client() }, 5 * 1000)
    })
    // 错误处理
    ws.on('error', (error) => {
      this.getLogger().info('链接失败', error?.message || error)
    })
  }
}

export default new WebSocket()

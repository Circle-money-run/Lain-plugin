import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import express from 'express'

const listeners = new Map()
const sharedListeners = new WeakMap()

function callbackFor (sdk) {
  const seed = Buffer.alloc(32).fill(Buffer.from(sdk.config.secret))
  const privateKey = createPrivateKey({
    format: 'der',
    type: 'pkcs8',
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed])
  })
  const publicKey = createPublicKey(privateKey)

  return async (req, res) => {
    let packet
    try {
      packet = JSON.parse(req.body.toString('utf8'))
    } catch {
      return res.sendStatus(400)
    }
    if (!packet?.d || typeof packet.d !== 'object' || Array.isArray(packet.d)) return res.sendStatus(400)

    if (packet.op === 13) {
      const { event_ts, plain_token } = packet.d
      if (!/^\d{10}$/.test(String(event_ts)) || typeof plain_token !== 'string' ||
          !plain_token.length || plain_token.length > 512 || /[{}\r\n]/.test(plain_token)) return res.sendStatus(400)
      const signature = sign(null, Buffer.from(`${event_ts}${plain_token}`), privateKey)
      return res.json({ plain_token, signature: signature.toString('hex') })
    }

    const timestamp = req.get('x-signature-timestamp')
    const signature = req.get('x-signature-ed25519')
    if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
        !/^[0-9a-f]{128}$/i.test(signature)) return res.sendStatus(401)
    const message = Buffer.concat([Buffer.from(timestamp), req.body])
    if (!verify(null, message, publicKey, Buffer.from(signature, 'hex'))) return res.sendStatus(401)
    if (packet.op !== 0 || typeof packet.t !== 'string' || !packet.t) return res.sendStatus(400)
    try {
      const handled = await sdk.dispatchEvent(packet.t, packet)
      res.sendStatus(handled === false ? 500 : 200)
    } catch {
      sdk.logger.error('Webhook 事件处理失败')
      res.sendStatus(500)
    }
  }
}

function isSharedPort (port, server) {
  return port === server.port || (Boolean(server.httpsEnabled) && port === server.httpsPort)
}

function createListener (port, server) {
  const shared = isSharedPort(port, server)
  const app = shared ? server.app : express()
  if (!shared) app.disable('x-powered-by')
  const routes = new Map()
  const parseBody = express.raw({ type: () => true, limit: '2mb', inflate: false })
  const dispatch = (req, res, next) => {
    const route = routes.get(req.get('x-bot-appid'))
    if (!route || req.path !== route.path) return next()
    if (req.method !== 'POST') return res.sendStatus(405)
    parseBody(req, res, error => {
      if (error) return res.sendStatus(error.status || 400)
      route.handle(req, res)
    })
  }
  if (shared && typeof server.addMiddleware === 'function') {
    server.addMiddleware(dispatch)
  } else {
    app.use(dispatch)
  }
  const listener = { routes, shared }
  if (!shared) {
    listener.ready = new Promise((resolve, reject) => {
      listener.http = app.listen(port, server.host, resolve)
      listener.http.once('error', reject)
    })
  }
  return listener
}

export async function listenWebhook (sdk, server) {
  const { appid, path = '/qqbot/webhook' } = sdk.config
  const port = Number(sdk.config.port ?? 8080)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Webhook 端口无效')
  if (typeof path !== 'string' || !/^\/[^?#\s]+$/.test(path)) throw new Error('Webhook 路径无效')
  const handle = callbackFor(sdk)
  const shared = isSharedPort(port, server)
  let listener
  if (shared) {
    if (!sharedListeners.has(server.app)) sharedListeners.set(server.app, createListener(port, server))
    listener = sharedListeners.get(server.app)
  } else {
    if (!listeners.has(port)) listeners.set(port, createListener(port, server))
    listener = listeners.get(port)
    try {
      await listener.ready
    } catch (error) {
      listeners.delete(port)
      throw error
    }
  }
  if (listener.routes.has(appid)) throw new Error('该 AppID 已注册 Webhook')
  listener.routes.set(appid, { path, handle })
  if (listener.shared) server.addSkipAuth?.(path)
  return () => {
    if (listener.routes.get(appid)?.handle !== handle) return
    listener.routes.delete(appid)
    if (listener.shared) server.removeSkipAuth?.(path)
    if (!listener.routes.size && listener.http) {
      listener.http.close()
      listeners.delete(port)
    }
  }
}

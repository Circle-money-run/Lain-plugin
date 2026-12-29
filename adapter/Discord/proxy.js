import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { compileFunction } from 'node:vm'
import WebSocket from 'ws'

const require = createRequire(import.meta.url)
// pnpm 下从实际使用的 discord.js 解析同一份 SDK 依赖。
const sdk = createRequire(require.resolve('discord.js'))
const invalid = () => { throw new Error('Discord 代理配置无效') }

function endpoint (value, key) {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || !value || /[\s\\?#\x00-\x1f]/.test(value)) invalid()
  const forward = key === 'proxy'
  const gateway = key === 'gateway'
  if (!value.includes('://')) {
    if (forward || value.startsWith('/')) invalid()
    value = 'https://' + value
  }
  if (!/^(?:https?|wss?):\/\/[^/]/i.test(value)) invalid()
  const url = new URL(value)
  if (gateway) url.protocol = url.protocol.replace('http', 'ws')
  if (!(gateway ? ['ws:', 'wss:'] : ['http:', 'https:']).includes(url.protocol)) invalid()
  if (forward) {
    if (url.pathname !== '/') invalid()
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
    return url.href
  }
  if (url.username || url.password) invalid()
  const base = url.href.replace(/\/+$/, '')
  return key === 'api' && !base.endsWith('/api') ? base + '/api' : base
}

export function routes ({ proxy, reverseProxy = '' }) {
  try {
    const reverse = typeof reverseProxy === 'string' ? { api: reverseProxy } : reverseProxy
    const keys = ['api', 'gateway', 'cdn', 'media']
    if (!reverse || typeof reverse !== 'object' || Array.isArray(reverse) || Object.keys(reverse).some(k => !keys.includes(k))) invalid()
    const result = { proxy: endpoint(proxy, 'proxy') }
    for (const key of keys) result[key] = endpoint(reverse[key], key)
    return result
  } catch { invalid() } // URL 异常可能携带原始输入
}

export function attachmentURL (value, { cdn, media }) {
  if ((!cdn && !media) || typeof value !== 'string') return value
  const match = /^https?:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)(?=\/|\?|#|$)/i.exec(value)
  if (!match) return value
  const target = match[1].toLowerCase() === 'cdn.discordapp.com' ? cdn : media
  return target ? target + value.slice(match[0].length) : value
}

// @discordjs/ws 1.2.3 在模块初始化时绑定 WebSocket，且不透传 agent。
// 仅为本 Client 的 buildStrategy 加载原版 CJS，局部注入两种构造器来源；
// 不修改 SDK 源码、全局对象、require.cache 或其他客户端的分片。
function gatewayStrategy (gateway, agent) {
  const filename = sdk.resolve('@discordjs/ws')
  const local = createRequire(filename)
  const source = readFileSync(filename, 'utf8')
  if (sdk('@discordjs/ws').version !== '1.2.3' || !source.includes('new WebSocketConstructor(url, [], {')) {
    throw new Error('Discord Gateway SDK 版本不兼容')
  }
  class RoutedSocket extends WebSocket {
    constructor (address, protocols, options) {
      // SDK 在此之前已选择首次 gateway 或 READY 的 resume_gateway_url。
      if (gateway) {
        const url = new URL(address)
        address = gateway + (url.pathname === '/' ? '' : url.pathname) + url.search
      }
      super(address, protocols, { ...options, agent })
    }
  }
  const mod = { exports: {} }
  const load = compileFunction(source, ['module', 'require', '__dirname', 'globalThis'], {
    filename, importModuleDynamically: specifier => import(local.resolve(specifier))
  })
  load(mod, name => name === 'ws' ? { WebSocket: RoutedSocket } : local(name), dirname(filename), { WebSocket: RoutedSocket })
  return manager => new mod.exports.SimpleShardingStrategy(manager)
}

export function transport (cfg) {
  const { api, gateway, cdn, media, proxy } = routes(cfg)
  const options = {}
  const rest = {}
  if (api) rest.api = api
  if (cdn) rest.cdn = cdn
  if (media) rest.mediaProxy = media
  let agent
  if (proxy) {
    const { HttpsProxyAgent } = require('https-proxy-agent')
    const url = new URL(proxy)
    const auth = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
    const token = auth === ':' ? undefined : `Basic ${Buffer.from(auth).toString('base64')}`
    // 不将凭据放入 agent 的 URL（第三方 debug 日志可能打印它）。
    agent = new HttpsProxyAgent(url.origin, { headers: () => token ? { 'Proxy-Authorization': token } : {} })
    const { ProxyAgent } = sdk('undici')
    rest.agent = new ProxyAgent({ uri: url.origin, token })
  }
  if (gateway || proxy) options.ws = { buildStrategy: gatewayStrategy(gateway, agent) }
  if (Object.keys(rest).length) options.rest = rest
  return {
    options,
    attachment: value => attachmentURL(value, { cdn, media }),
    async close () {
      agent?.destroy()
      await rest.agent?.destroy()
    }
  }
}

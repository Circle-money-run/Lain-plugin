import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { syncContacts, releaseContacts } from '../../lib/common/contacts.js'
import { loadStandaloneIcqq, hasStandaloneIcqq } from './icqq.js'
import { createICQQClient } from './client.js'
import { setupLogin } from './login.js'
import { createStatusNotifier } from './notify.js'
import { icqqStore, parseAccountSpec } from './store.js'

const warn = text => globalThis.logger?.warn(`[ICQQ] ${text}`)
const info = text => globalThis.logger?.info(`[ICQQ] ${text}`)
const mark = text => globalThis.logger?.mark(`[ICQQ] ${text}`)
const error = text => globalThis.logger?.error(`[ICQQ] ${text}`)

function makeLogger (id, level = 'info') {
  const log = { level }
  for (const name of ['trace', 'debug', 'info', 'mark', 'warn', 'error', 'fatal']) {
    log[name] = (...args) => globalThis.logger?.[name]?.(`[ICQQ:${id}]`, ...args)
  }
  log.isLevelEnabled = lvl => lvl !== 'off' && log.level !== 'off'
  return log
}

async function fetchFullCmdWhitelist (addr) {
  const url = new URL(addr.includes('://') ? addr : `http://${addr}`)
  url.pathname = url.pathname.replace(/\/?$/, '/').replace(/(?:sign|ws)\/$/, '') + 'cmd_whitelist'
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw new Error(`签名服务请求失败：HTTP ${response.status}`)
  const { code, msg, data } = await response.json()
  if (Number(code) !== 0 || !data?.list?.length) throw new Error(msg || '签名服务未返回白名单')
  const list = data.list.map(cmd => String(cmd).trim()).filter(Boolean)
  if (!list.length) throw new Error('签名服务返回的白名单为空')
  return [...new Set(list)]
}

export default class IcqqManager {
  #clients = new Map()
  #waiters = new Map()
  #options

  constructor (options = {}) {
    this.#options = options
    this.store = options.store ?? icqqStore
  }

  config () {
    return this.store.read()
  }

  update (change) {
    return this.store.update(change)
  }

  hasPackage () {
    return this.#options.loadIcqq ? true : hasStandaloneIcqq()
  }

  status (uin) {
    const id = Number(uin)
    const entry = this.#clients.get(id)
    if (!entry) return '离线'
    if (entry.state === '在线' && Bot[id] !== entry.proxy) return '离线'
    return entry.state
  }

  info (uin) {
    const entry = this.#clients.get(Number(uin))
    if (!entry?.bot) return null
    return {
      uin: String(entry.id),
      nickname: entry.bot.nickname || String(entry.id),
      ver: entry.bot.apk?.ver || ''
    }
  }

  submitVerify (uin, text) {
    const id = Number(uin)
    const resolve = this.#waiters.get(id)
    if (!resolve) return false
    this.#waiters.delete(id)
    resolve(String(text ?? '').trim())
    return true
  }

  #waitVerify (id) {
    return new Promise(resolve => {
      this.#waiters.set(id, resolve)
    })
  }

  async #loadPackage (cfg) {
    const loader = this.#options.loadIcqq ?? loadStandaloneIcqq
    return loader(cfg.bot?.font_id)
  }

  async autoConnect () {
    this.store.init()
    const cfg = this.config()
    const targets = cfg.accounts.filter(item => item.autoConnect ?? cfg.autoConnect)
    if (!targets.length) return []
    if (!this.hasPackage()) {
      warn('检测到已配置 ICQQ 账号，但尚未在 plugins/Lain-plugin 目录独立安装 @icqqjs/icqq，已跳过启动（详见 docs/ICQQ.md）')
      return []
    }
    if (cfg.parallel_load) {
      return Promise.all(targets.map(item => this.connect(item)))
    }
    const results = []
    for (const item of targets) {
      results.push(await this.connect(item))
    }
    return results
  }

  #occupied (id) {
    const current = Bot[id]
    const taken = current ? current !== this.#clients.get(id)?.proxy : Bot.uin === id
    if (taken) warn(`账号 ${id} 已被占用，跳过 ICQQ 注册`)
    return taken
  }

  #remove (entry) {
    const { id, proxy } = entry
    releaseContacts(proxy)
    if (Bot[id] !== proxy) return
    delete Bot[id]
    if (Array.isArray(Bot.adapter)) {
      const idx = Bot.adapter.indexOf(id)
      if (idx !== -1) Bot.adapter.splice(idx, 1)
    }
  }

  #makeBotProxy (id, sdk, loaded, manualLogin, stopFn) {
    const base = {
      adapter: 'ICQQ',
      uin: id,
      sdk,
      icqq: loaded.icqq,
      login: manualLogin,
      stop: stopFn,
      avatar: typeof sdk.pickFriend === 'function' ? sdk.pickFriend(id)?.getAvatarUrl?.() : '',
      // 登录及重连时 SDK 可能重新选择协议版本，按当前客户端读取。
      get version () {
        const name = sdk.apk?.display || loaded.icqq.Platform?.[sdk.config?.platform] || '未知平台'
        const ver = sdk.apk?.ver || sdk.apk?.version || sdk.config?.ver
        return { id: 'ICQQ', name, version: ver ? `v${String(ver).replace(/^v/i, '')}` : '' }
      },
      apk: { display: loaded.pkgName || '@icqqjs/icqq', ver: loaded.version, version: loaded.version },
      readMsg: async () => (await globalThis.redis?.get(`lain:recvMsg:ICQQ:${id}`)) || 0,
      MsgTotal: async (type = 'text') => (await globalThis.redis?.get(`lain:sendMsg:ICQQ:${id}:${type}`)) || 0
    }
    return new Proxy(base, {
      get (target, prop, receiver) {
        if (prop in target) return Reflect.get(target, prop, receiver)
        const value = sdk[prop]
        return typeof value === 'function' ? value.bind(sdk) : value
      }
    })
  }

  async connect (rawAccount, { send } = {}) {
    const account = parseAccountSpec(rawAccount)
    const id = Number(account.uin)
    const previous = this.#clients.get(id)
    if (previous?.state === '下线中' || this.#occupied(id)) return false

    const cfg = this.config()
    const loaded = await this.#loadPackage(cfg)
    if (!loaded) {
      const tip = '未在 plugins/Lain-plugin 目录独立安装 @icqqjs/icqq（不复用本体 icqq），请按 docs/ICQQ.md 安装后再试'
      warn(tip)
      if (send) await Promise.resolve(send(tip)).catch(() => {})
      return false
    }

    if (this.#clients.get(id) !== previous) return false
    if (previous) await this.stop(id)
    if (this.#clients.has(id) || this.#occupied(id)) return false

    const dataDir = path.join(this.#options.dataRoot ?? path.join(process.cwd(), 'data', 'lain-icqq'), String(id))
    const opts = {
      data_dir: dataDir,
      platform: account.platform || 2,
      ...(cfg.bot || {})
    }
    if (account.ver) opts.ver = account.ver
    const signAddr = account.sign_api_addr || cfg.sign_api_addr
    if (signAddr) opts.sign_api_addr = signAddr

    const customLogger = makeLogger(id, opts.log_level || 'info')
    const createClient = this.#options.createClient ?? createICQQClient
    let bot
    try {
      bot = createClient(loaded, opts, customLogger, this.#options.deviceFile)
    } catch (err) {
      error(`创建 ICQQ 客户端失败 [${id}]：${err.message}`)
      if (send) await Promise.resolve(send(`创建 ICQQ 客户端失败：${err.message}`)).catch(() => {})
      return false
    }

    const notifySend = send || (text => warn(text))
    const notifier = createStatusNotifier(notifySend, send ? { notify_interval: 0 } : cfg.reconnect, err => error(err?.message || err))

    const entry = { id, bot, state: '连接中', account }
    this.#clients.set(id, entry)

    const isCurrent = () => this.#clients.get(id) === entry && entry.state !== '下线中'
    const onOffline = () => {
      if (!isCurrent()) return
      entry.state = '重连中'
      this.#remove(entry)
    }
    const onOnline = () => {
      if (!isCurrent()) return false
      if (this.#occupied(id)) {
        void this.stop(id)
        return false
      }
      entry.state = '在线'
      Bot[id] = proxy
      if (Array.isArray(Bot.adapter) && !Bot.adapter.includes(id)) Bot.adapter.push(id)
      syncContacts(proxy)
      entry.finish?.(true)
      mark(`${bot.nickname || id}(${id}) 独立 ICQQ 已上线`)
    }

    const reconnect = setupLogin(bot, {
      id,
      password: account.password,
      config: cfg,
      send,
      notify: notifier.notify,
      waitVerify: () => this.#waitVerify(id),
      logger: customLogger,
      dataDir,
      onOnline,
      onOffline,
      onLoginError: () => entry.finish?.(false),
      isCurrent
    })
    entry.reconnect = reconnect

    const proxy = this.#makeBotProxy(id, bot, loaded, reconnect.manualLogin, () => isCurrent() && this.stop(id))
    entry.proxy = proxy

    for (const type of ['message', 'notice', 'request']) {
      bot.on(type, data => {
        if (!isCurrent() || Bot[id] !== proxy) return
        data.adapter = 'ICQQ'
        data.self_id = id
        data.bot = proxy
        if (type === 'message' && !data.raw_message && typeof data.toString === 'function') {
          try { data.raw_message = data.toString() } catch {}
        }
        Bot.emit(type, data)
      })
    }

    const online = new Promise(resolve => { entry.finish = resolve })
    const timer = setTimeout(entry.finish, this.#options.loginTimeout ?? 180000, false)
    timer.unref?.()
    Promise.resolve().then(() => isCurrent() && bot.login(id, account.password)).catch(err => {
      entry.finish?.(false)
      error(`[${id}] 登录异常：${err?.message || err}`)
    })

    const ok = await online
    clearTimeout(timer)
    delete entry.finish
    if (!ok && isCurrent() && !bot.isOnline?.()) {
      entry.state = '离线'
    }
    return ok && Bot[id] === proxy
  }

  async stop (uin) {
    const id = Number(uin)
    const entry = this.#clients.get(id)
    if (!entry || entry.state === '下线中') return false
    entry.state = '下线中'
    entry.finish?.(false)
    this.#waiters.delete(id)
    entry.reconnect?.stop('手动下线')
    this.#remove(entry)
    try {
      await Promise.race([
        Promise.resolve(entry.bot.logout?.()).catch(() => {}),
        sleep(3000)
      ])
    } catch {}
    try { entry.bot.terminate?.() } catch {}
    if (this.#clients.get(id) === entry) this.#clients.delete(id)
    info(`账号 ${id} 已下线`)
    return true
  }

  async reconnect (force = false, io) {
    const cfg = this.config()
    let started = 0
    let failed = 0
    let skipped = 0
    for (const item of cfg.accounts) {
      const current = this.status(item.uin)
      if (!force && ['在线', '连接中'].includes(current)) {
        skipped++
        continue
      }
      if (force) await this.stop(item.uin)
      if (await this.connect(item, io)) started++
      else failed++
    }
    return { started, failed, skipped, total: cfg.accounts.length }
  }

  async refreshWhitelist () {
    const online = [...this.#clients.values()].filter(entry => entry.bot?.isOnline?.())
    if (!online.length) return ['当前没有在线的独立 ICQQ 账号']
    const cache = new Map()
    return Promise.all(online.map(async ({ id, bot }) => {
      const addr = bot.sig?.sign_api_addr
      if (!addr) return `[${id}] 未配置签名地址`
      try {
        if (!cache.has(addr)) cache.set(addr, fetchFullCmdWhitelist(addr))
        const list = await cache.get(addr)
        bot.signCmd = list
        return `[${id}] 已更新命令白名单，共 ${list.length} 条`
      } catch (err) {
        return `[${id}] 更新失败：${err.message}`
      }
    }))
  }
}

export const icqqManager = new IcqqManager()

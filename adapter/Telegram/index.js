import { accounts, effectiveConfig } from '../../lib/config/accounts.js'
import { TelegramClient, normalizeNetwork, validateToken } from './protocol.js'
import { createBot } from './bot.js'

const warn = text => globalThis.logger?.warn(`[Telegram] ${text}`)
const info = text => globalThis.logger?.info(`[Telegram] ${text}`)

export default class Telegram {
  #accounts = new Map()
  #owners = new Map()
  #options

  constructor (options = {}) {
    this.#options = options
  }

  config () {
    return (this.#options.accounts ?? accounts).read('Telegram')
  }

  update (change) {
    return (this.#options.accounts ?? accounts).update('Telegram', change)
  }

  accountConfig (token) {
    return effectiveConfig(this.config(), token)
  }

  autoConnect () {
    const cfg = this.config()
    const targets = cfg.bot.filter(item => effectiveConfig(cfg, item).autoConnect)
    if (targets.length) return Promise.all(targets.map(item => this.connect(item.token)))
  }

  status (token) {
    return this.#accounts.get(typeof token === 'string' ? token.trim() : '')?.state ?? '离线'
  }

  info (token) {
    const bot = this.#accounts.get(typeof token === 'string' ? token.trim() : '')?.bot
    return bot ? { uin: bot.uin, name: bot.nickname } : null
  }

  connect (token) {
    const trimmed = typeof token === 'string' ? token.trim() : ''
    const current = this.#accounts.get(trimmed)
    if (current) return current.state === '连接中' ? current.ready : Promise.resolve(current.state === '在线')
    if (!validateToken(trimmed)) {
      warn('令牌格式无效，请检查 Account.yaml')
      return Promise.resolve(false)
    }
    let cfg
    try {
      cfg = this.config()
      normalizeNetwork(cfg)
    } catch {
      warn('Telegram 网络配置无效，请检查 Account.yaml')
      return Promise.resolve(false)
    }
    const Client = this.#options.Client ?? TelegramClient
    let client
    try {
      client = new Client(trimmed, {
        baseApiUrl: cfg.reverseProxy,
        proxy: cfg.proxy,
        timeout: this.#options.timeout,
        pollTimeout: this.#options.pollTimeout
      })
    } catch (err) {
      warn(err.message)
      return Promise.resolve(false)
    }
    const account = { state: '连接中', client }
    this.#accounts.set(trimmed, account)
    account.ready = new Promise(resolve => { account.resolve = resolve })
    this.#start(trimmed, account)
    return account.ready
  }

  #start (token, account) {
    this.#login(token, account).catch(err => {
      if (this.#accounts.get(token) !== account) return
      warn(err?.message ? `登录失败：${err.message}` : '登录失败，请检查令牌及网络')
      void this.stop(token)
    })
  }

  async #login (token, account) {
    const { client } = account
    let me
    try {
      me = await client.getMe()
    } catch (err) {
      if (this.#accounts.get(token) !== account || account.state === '下线中') return
      if (err.auth) throw err
      account.state = '重连中'
      account.resolve(false)
      warn(`获取机器人信息失败，30 秒后重试：${err.message}`)
      account.retry = setTimeout(() => this.#start(token, account), this.#options.retryDelay ?? 30000)
      return
    }
    if (this.#accounts.get(token) !== account || account.state === '下线中') return
    if (!me?.id) throw new Error('Telegram getMe 未返回有效账号')
    const id = String(me.id)
    if (this.#owners.has(id) || Bot[`tg_${id}`]) throw new Error('账号已在线或重复配置')
    this.#owners.set(id, account)
    account.id = id

    const { bot, onMessage, onCallbackQuery, initAvatar } = createBot(
      me,
      client,
      () => this.accountConfig(token),
      () => this.stop(token),
      warn,
      () => this.#accounts.get(token) === account && account.state !== '下线中'
    )
    account.bot = bot

    client.on('message', raw => {
      try { onMessage(raw) } catch { warn('处理消息失败') }
    })
    client.on('callback_query', query => {
      void onCallbackQuery(query).catch(() => warn('处理按钮回调失败'))
    })
    client.on('polling_error', err => {
      if (this.#accounts.get(token) !== account || account.state === '下线中') return
      if (account.state === '在线') account.state = '重连中'
      warn(`轮询异常：${err?.message || '网络错误'}`)
    })
    client.on('polling_recovered', () => {
      if (this.#accounts.get(token) !== account || account.state === '下线中') return
      account.state = '在线'
      info(`${bot.nickname}(${bot.uin}) 轮询已恢复`)
    })
    client.on('fatal', () => {
      warn('轮询鉴权失败，已停止重试')
      void this.stop(token)
    })

    Bot[bot.uin] = bot
    if (!Bot.adapter.includes(bot.uin)) Bot.adapter.push(bot.uin)
    account.state = '在线'
    try {
      this.update(cfg => {
        const item = cfg.bot.find(i => i.token === token)
        if (!item || (item.uin === bot.uin && item.name === bot.nickname)) return false
        Object.assign(item, { uin: bot.uin, name: bot.nickname })
      })
    } catch {
      warn('账号信息回写失败')
    }
    account.resolve(true)
    void initAvatar()
    info(`${bot.nickname}(${bot.uin}) 已上线`)
    await client.startPolling()
  }

  #remove (bot) {
    if (!bot || Bot[bot.uin] !== bot) return
    delete Bot[bot.uin]
    const index = Bot.adapter.indexOf(bot.uin)
    if (index !== -1) Bot.adapter.splice(index, 1)
  }

  async stop (token) {
    const trimmed = typeof token === 'string' ? token.trim() : ''
    const account = this.#accounts.get(trimmed)
    if (!account) return false
    if (account.closing) return account.closing
    account.state = '下线中'
    account.resolve(false)
    clearTimeout(account.retry)
    this.#remove(account.bot)
    account.closing = (async () => {
      try { await account.client.stopPolling() } catch {}
      this.#accounts.delete(trimmed)
      if (account.id) this.#owners.delete(account.id)
      return true
    })()
    return account.closing
  }

  async reconnect (force = false) {
    const cfg = this.config()
    normalizeNetwork(cfg)
    let started = 0
    let failed = 0
    let skipped = 0
    for (const item of cfg.bot) {
      const current = this.status(item.token)
      if (!force && ['在线', '连接中'].includes(current)) {
        skipped++
        continue
      }
      if (force) await this.stop(item.token)
      if (await this.connect(item.token)) started++
      else failed++
    }
    return { started, failed, skipped, total: cfg.bot.length }
  }

  async reconnectAll () {
    const { started, total } = await this.reconnect(true)
    return { ok: started, total }
  }
}

export const telegram = new Telegram()

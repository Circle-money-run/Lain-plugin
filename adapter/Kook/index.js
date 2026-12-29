import { accounts, effectiveConfig } from '../../lib/config/accounts.js'
import { createAPI, Gateway } from './protocol.js'
import { createBot } from './bot.js'

const warn = text => globalThis.logger?.warn(`[KOOK] ${text}`)

export default class Kook {
  #accounts = new Map()
  #owners = new Map()
  #options

  constructor (options = {}) {
    this.#options = options
  }

  config () {
    return (this.#options.accounts ?? accounts).read('Kook')
  }

  update (change) {
    return (this.#options.accounts ?? accounts).update('Kook', change)
  }

  accountConfig (token) {
    return effectiveConfig(this.config(), token)
  }

  autoConnect () {
    const cfg = this.config()
    const targets = cfg.bot.filter(item => effectiveConfig(cfg, item).autoConnect)
    if (targets.length) return Promise.all(targets.map(item => this.connect(item.token)))
  }

  async reconnect (force = false) {
    const cfg = this.config()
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

  status (token) {
    return this.#accounts.get(token)?.state ?? '离线'
  }

  info (token) {
    const bot = this.#accounts.get(token)?.bot
    return bot ? { uin: bot.uin, name: bot.nickname } : null
  }

  connect (token) {
    const current = this.#accounts.get(token)
    if (current) return current.state === '连接中' ? current.ready : Promise.resolve(current.state === '在线')
    let api
    try { api = createAPI(token, this.#options) } catch { return Promise.resolve(false) }
    const account = { state: '连接中', api }
    this.#accounts.set(token, account)
    account.ready = new Promise(resolve => { account.resolve = resolve })
    this.#start(token, account)
    return account.ready
  }

  #start (token, account) {
    this.#login(token, account).catch(() => {
      if (this.#accounts.get(token) !== account) return
      warn('登录失败，请检查令牌及网络')
      this.stop(token, false)
    })
  }

  async #login (token, account) {
    const { api } = account
    let me
    try {
      me = (await api.user.me()).data
    } catch (err) {
      if (this.#accounts.get(token) !== account || account.state === '下线中') return
      if (err.auth) throw err
      account.state = '重连中'
      account.resolve(false)
      warn('获取机器人信息失败，将自动重试')
      account.retry = setTimeout(() => this.#start(token, account), 30000)
      return
    }
    if (this.#accounts.get(token) !== account) return
    if (me?.id) me.id = String(me.id)
    if (!me?.id || this.#owners.has(me.id) || Bot[`ko_${me.id}`]) throw new Error('账号无效或重复')
    this.#owners.set(me.id, account)
    account.id = me.id
    const { bot, load, event } = createBot(me, api, () => this.accountConfig(token), () => this.stop(token), warn,
      () => this.#accounts.get(token) === account && account.state !== '下线中')
    account.bot = bot
    let loading
    account.gateway = new Gateway(api, {
      event, warn,
      online: () => {
        account.state = '在线'
        Bot[bot.uin] = bot
        if (!Bot.adapter.includes(bot.uin)) Bot.adapter.push(bot.uin)
        try {
          this.update(cfg => {
            const item = cfg.bot.find(i => i.token === token)
            if (!item || (item.uin === bot.uin && item.name === bot.nickname)) return false
            Object.assign(item, { uin: bot.uin, name: bot.nickname })
          })
        } catch { warn('账号信息写入失败') }
        account.resolve(true)
        loading ??= load().catch(() => warn('资源加载失败')).finally(() => { loading = undefined })
      },
      offline: fatal => {
        if (fatal) {
          warn('网关鉴权失败')
          return this.stop(token, false)
        }
        this.#remove(bot)
        account.state = '重连中'
        account.resolve(false)
        warn('网关连接中断，将自动重试')
      }
    }, this.#options)
    await account.gateway.start()
  }

  #remove (bot) {
    if (!bot || Bot[bot.uin] !== bot) return
    delete Bot[bot.uin]
    const index = Bot.adapter.indexOf(bot.uin)
    if (index !== -1) Bot.adapter.splice(index, 1)
  }

  async stop (token, notify = true) {
    const account = this.#accounts.get(token)
    if (!account) return false
    if (account.closing) return account.closing
    account.state = '下线中'
    account.resolve(false)
    clearTimeout(account.retry)
    account.gateway?.stop()
    account.api.abort()
    this.#remove(account.bot)
    account.closing = (async () => {
      if (notify && account.id) {
        try { await createAPI(token, this.#options).user.offline() } catch { warn('远端下线失败，本地已断开') }
      }
      this.#accounts.delete(token)
      this.#owners.delete(account.id)
      return true
    })()
    return account.closing
  }
}

export const kook = new Kook()

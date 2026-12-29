import fs from 'node:fs'
import YAML from 'yaml'
import { createAPI, Gateway } from './protocol.js'
import { createBot } from './bot.js'

const path = new URL('../../config/config/Kook.yaml', import.meta.url)
const warn = text => globalThis.logger?.warn(`[KOOK] ${text}`)

export default class Kook {
  #accounts = new Map()
  #owners = new Map()
  #options

  constructor (options = {}) {
    this.#options = options
  }

  config () {
    try {
      const cfg = YAML.parse(fs.readFileSync(this.#options.configPath ?? path, 'utf8'))
      if (Array.isArray(cfg?.bot)) return cfg
    } catch {}
    throw new Error('KOOK 配置读取失败')
  }

  save (cfg) {
    fs.writeFileSync(this.#options.configPath ?? path, YAML.stringify(cfg), { mode: 0o600 })
  }

  autoConnect () {
    const cfg = this.config()
    if (cfg.autoConnect) return Promise.all(cfg.bot.map(item => this.connect(item.token)))
  }

  status (token) {
    return this.#accounts.get(token)?.state ?? '离线'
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
    const { bot, load, event } = createBot(me, api, () => this.config(), () => this.stop(token), warn,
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
          const cfg = this.config()
          const item = cfg.bot.find(i => i.token === token)
          if (item && (item.uin !== bot.uin || item.name !== bot.nickname)) {
            Object.assign(item, { uin: bot.uin, name: bot.nickname })
            this.save(cfg)
          }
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

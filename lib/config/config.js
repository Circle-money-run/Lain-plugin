import Yaml from 'yaml'
import { accounts } from './accounts.js'
import { icqqStore } from '../../adapter/ICQQ/store.js'
import fs from 'node:fs'
import chokidar from 'chokidar'
import YamlHandler from '../../model/YamlHandler.js'
import common from '../common/common.js'
import { forwardTtlHours, qqOtherSettings } from '../../adapter/QQBot/forwardSettings.js'

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function readTokenConfig (file) {
  const doc = Yaml.parseDocument(fs.readFileSync(file, 'utf8'))
  if (doc.errors.length || doc.warnings.length) throw new Error('无效的 QQBot YAML')

  const config = doc.toJS()
  if (!isMap(config) || !Object.hasOwn(config, 'token')) throw new Error('缺少 QQBot 账号配置')

  const { token } = config
  if (token === null) return config
  if (!isMap(token)) throw new Error('无效的 QQBot 账号配置结构')

  for (const account of Object.values(token)) {
    const appid = account?.appid
    if (!isMap(account) || !['string', 'number'].includes(typeof appid) || !String(appid).trim()) {
      throw new Error('无效的 QQBot 账号配置项')
    }
  }
  return config
}

/** 配置文件 */
class Cfg {
  constructor() {
    this._path = './plugins/Lain-plugin/config/'
    this.config = {}

    /** 监听文件 */
    this.watcher = { config: {}, defSet: {} }

    this.initCfg()
    this.delFile()
  }

  /** 初始化配置 */
  initCfg() {
    // 初始化配置文件
    this.path = this._path + 'config/'
    this.pathDef = this._path + 'defSet/'
    if (!fs.existsSync(this.path)) {
      fs.mkdirSync(this.path, { recursive: true });
      console.log(`[Lain-Plugin] 创建配置文件夹...`);
    }
    try { accounts.init() } catch (err) {
      console.error('[Lain-Plugin] Account.yaml 初始化失败', err.message)
    }
    try { icqqStore.init() } catch (err) {
      console.error('[Lain-Plugin] ICQQ.yaml 初始化失败', err.message)
    }
    // 读取defSet文件夹下的所有以.yaml结尾的文件
    const files = fs.readdirSync(this.pathDef).filter(file => file.endsWith('.yaml'))
    // 遍历文件
    for (let file of files) {
      if (['Account.yaml', 'ICQQ.yaml', 'Kook.yaml', 'Discord.yaml'].includes(file)) continue
      // 如果配置文件不存在，则将defSet中的文件复制到config文件夹中
      if (!fs.existsSync(`${this.path}${file}`)) {
        fs.copyFileSync(`${this.pathDef}${file}`, `${this.path}${file}`)
      }
      this.watch(`${this.path}${file}`, file.replace(/\.yaml$/i, ''), 'config')
    }
    this.watchAccount()
    this.watchIcqq()
    // 加载配置文件
    this.lodCfg()
    // 如果FileToUrl文件夹不存在，则创建FileToUrl文件夹
    fs.mkdirSync('./temp/FileToUrl', { recursive: true })
  }

  /** 旧版本配置迁移 */
  async lodCfg() {
    const QQBot = this._path + 'QQBot.yaml'
    const bot = this._path + 'bot.yaml'
    let state = false
    if (fs.existsSync(QQBot)) {
      state = true
      const config = new YamlHandler(this.path + 'token.yaml')
      const QQBotCfg = Object.values(Yaml.parse(fs.readFileSync(QQBot, 'utf8')))
      for (const i of QQBotCfg) {
        if (!i?.appid) continue
        let val = {
          model: 2,
          appid: i.appid,
          token: i.token,
          sandbox: i.sandbox,
          allMsg: i.allMsg,
          removeAt: i.removeAt,
          secret: i.secret,
          markdown: {
            id: i.markdown || '',
            type: i.markdown ? 1 : 0,
            text: 'text_start',
            img_dec: 'img_dec',
            img_url: 'img_url'
          },
          other: {
            Prefix: true,
            QQ: '',
            Tips: false,
            'Tips-GroupId': ''
          }
        }
        config.addVal('token', { [i.appid]: val }, 'object')
        await common.sleep(2000)
      }
      fs.renameSync(QQBot, this._path + 'QQBot.yaml-old')
    }

    if (fs.existsSync(bot)) {
      state = true
      const config = new YamlHandler(this.path + 'token.yaml')
      const botCfg = Object.values(Yaml.parse(fs.readFileSync(bot, 'utf8')))
      for (const i of botCfg) {
        if (!i?.appID) continue
        if (config.value('token', i.appID)) {
          config.set(`token.${i.appID}.model`, 0)
          await common.sleep(2000)
        } else {
          let val = {
            model: 2,
            appid: i.appID,
            token: i.token,
            sandbox: i.sandbox,
            allMsg: i.allMsg,
            removeAt: '',
            secret: '',
            markdown: {
              id: '',
              type: 0,
              text: 'text_start',
              img_dec: 'img_dec',
              img_url: 'img_url'
            },
            other: {
              Prefix: true,
              QQ: '',
              Tips: false,
              'Tips-GroupId': ''
            }
          }
          config.addVal('token', { [i.appID]: val }, 'object')
          await common.sleep(2000)
        }
      }
      fs.renameSync(bot, this._path + 'bot.yaml-old')
    }
    if (state) logger.warn('[Lain-plugin] 旧版本配置迁移完毕，请重启生效')
  }
  
  /** 适配器 */
  getAdapter() {
    let defSet = this.getdefSet('Config-Adapter')
    let config = this.getConfig('Config-Adapter')
    return { ...defSet, ...config, Stdin: this.Stdin }
  }

  /** other配置 */
  getOther() {
    let defSet = this.getdefSet('Config-other')
    let config = this.getConfig('Config-other')
    return { ...defSet, ...config }
  }

  /** QQ频道配置 */
  getQQGuild(guild_id = '') {
    let defSet = this.getdefSet('Config-QQGuild')
    let config = this.getConfig('Config-QQGuild')
    return { ...defSet.default, ...config.default, ...config[guild_id] }
  }

  /** QQ群、频道机器人token配置 */
  getToken(appid = 'all') {
    let config = this.getConfig('token')
    if (config.token?.[appid]) {
      return config.token[appid]
    }
    return config.token || {}
  }

  /** HTTP服务器配置 */
  get Server() {
    const defSet = this.getdefSet('Config-Server') || {}
    const config = this.getConfig('Config-Server') || {}
    const defAuth = isMap(defSet.auth) ? defSet.auth : {}
    const rawAuth = isMap(config.auth) ? config.auth : {}
    const defHttps = isMap(defSet.https) ? defSet.https : {}
    const rawHttps = isMap(config.https) ? config.https : {}
    const defLog = isMap(defSet.log) ? defSet.log : {}
    const rawLog = isMap(config.log) ? config.log : {}
    const rawInvalid = Number(config.InvalidTime ?? config.file_to_url_time ?? defSet.InvalidTime ?? 30)
    const rawMaxTimes = Number(config.FileMaxTimes ?? defSet.FileMaxTimes ?? 0)
    const rawPort = Number(config.port ?? defSet.port ?? 2955)
    const rawHttpsPort = Number(rawHttps.port ?? defHttps.port ?? 2956)
    const forward = isMap(config.forward) ? config.forward : {}
    return {
      ...defSet,
      ...config,
      host: config.host ?? defSet.host ?? '127.0.0.1',
      port: Number.isInteger(rawPort) && rawPort >= 0 ? rawPort : 2955,
      baseIP: config.baseIP ?? config.host ?? defSet.baseIP,
      baseUrl: config.baseUrl ?? config.url ?? '',
      forward: {
        enabled: forward.enabled === true,
        ttlHours: forwardTtlHours(forward.ttlHours ?? defSet.forward?.ttlHours)
      },
      InvalidTime: Number.isFinite(rawInvalid) && rawInvalid > 0 ? rawInvalid : 30,
      FileMaxTimes: Number.isInteger(rawMaxTimes) && rawMaxTimes >= 0 ? rawMaxTimes : 0,
      auth: {
        token: '',
        headers: {},
        allowLoopbackWithoutAuth: true,
        ...defAuth,
        ...rawAuth,
        headers: isMap(rawAuth.headers) ? rawAuth.headers : (isMap(defAuth.headers) ? defAuth.headers : {})
      },
      https: {
        enable: false,
        port: 2956,
        key: '',
        cert: '',
        ...defHttps,
        ...rawHttps,
        enable: Boolean(rawHttps.enable ?? defHttps.enable ?? false),
        port: Number.isInteger(rawHttpsPort) && rawHttpsPort >= 0 ? rawHttpsPort : 2956
      },
      log: {
        enable: true,
        level: 'info',
        pretty: true,
        quietPaths: ['/health'],
        ...defLog,
        ...rawLog,
        enable: Boolean(rawLog.enable ?? defLog.enable ?? true),
        level: typeof (rawLog.level ?? defLog.level) === 'string' ? (rawLog.level ?? defLog.level) : 'info',
        pretty: Boolean(rawLog.pretty ?? defLog.pretty ?? true),
        quietPaths: Array.isArray(rawLog.quietPaths)
          ? rawLog.quietPaths
          : (Array.isArray(defLog.quietPaths) ? defLog.quietPaths : ['/health'])
      }
    }
  }

  /** HTTP服务器端口 */
  get port () {
    return Number(this.Server.port)
  }

  /** link替换白名单配置 */
  get WhiteLink() {
    return this.getConfig('Config-other').WhiteLink
  }

  /** 标准输入 */
  get Stdin() {
    const defaults = this.getdefSet('Config-Adapter').Stdin
    const settings = this.getConfig('Config-Adapter').Stdin
    // 内置服务版仅在 Config-Server.yaml 中保存 stdin。
    const state = settings?.state ?? this.Server.stdin ?? defaults.state
    return { ...defaults, ...settings, state }
  }

  /** QQ频道基本配置 */
  get GuildCfg() {
    return this.getConfig('Config-QQGuild')
  }

  /** 其他配置 */
  get Other() {
    let defSet = this.getdefSet('Config-other')
    let config = this.getConfig('Config-other')
    return { ...defSet, ...config }
  }

  /** 本体package.json */
  get YZPackage() {
    if (this._YZPackage) return this._YZPackage

    this._YZPackage = JSON.parse(fs.readFileSync('./package.json', 'utf8'))
    return this._YZPackage
  }

  /** package.json */
  get package() {
    if (this._package) return this._package

    this._package = JSON.parse(fs.readFileSync(this._path + '../package.json', 'utf8'))
    return this._package
  }

  /**
   * @param name 配置文件名称
   */
  getdefSet(name) {
    return this.getYaml('defSet', name)
  }

  /** 用户配置 */
  getConfig(name) {
    return this.getYaml('config', name)
  }

  /**
   * 获取配置yaml
   * @param type 默认跑配置-defSet，用户配置-config
   * @param name 名称
   */
  getYaml(type, name) {
    let file = `${this._path}/${type}/${name}.yaml`
    let key = `${type}.${name}`
    if (this.config[key]) return this.config[key]

    if (key === 'config.token') {
      try {
        this.config[key] = readTokenConfig(file)
      } catch {
        (globalThis.logger ?? console).warn('[Lain-plugin] token.yaml 无法读取或格式无效，暂不加载 QQBot 账号')
        this.config[key] = {}
      }
    } else {
      this.config[key] = Yaml.parse(
        fs.readFileSync(file, 'utf8')
      )
    }

    this.watch(file, name, type)

    return this.config[key]
  }

  /** 监听配置文件 */
  watch(file, name, type = 'defSet') {
    let key = `${type}.${name}`

    if (this.watcher[key]) return

    if (key === 'config.token') {
      const watcher = chokidar.watch(file, { ignoreInitial: true, awaitWriteFinish: true })
      const reload = () => {
        try {
          this.config[key] = readTokenConfig(file)
        } catch {
          (globalThis.logger ?? console).warn('[Lain-plugin] token.yaml 无法读取或格式无效，保留上一次有效配置')
          return
        }
        if (typeof Bot === 'undefined') return
        logger.mark('[修改配置文件][config][token]')
        try {
          this.change_token()
        } catch {
          logger.error('[Lain-plugin] token.yaml 已读取，但未能更新运行中的 QQBot 配置')
        }
      }
      watcher.on('change', reload)
      watcher.on('add', reload)
      this.watcher[key] = watcher
      return
    }

    const watcher = chokidar.watch(file, { ignoreInitial: true })
    watcher.on('change', () => {
      delete this.config[key]
      if (typeof Bot == 'undefined') return
      logger.mark(`[修改配置文件][${type}][${name}]`)
      if (this[`change_${name}`]) {
        this[`change_${name}`]()
      }
    })

    this.watcher[key] = watcher
  }

  /** 监听 Account.yaml（兼容原子替换写入与脱敏校验） */
  watchAccount () {
    const key = 'config.Account'
    if (this.watcher[key] || !fs.existsSync(accounts.file)) return

    let timer
    const notify = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (typeof Bot === 'undefined') return
        logger.mark('[修改配置文件][config][Account]')
        try {
          for (const platform of ['Kook', 'Discord', 'Telegram']) {
            accounts.read(platform)
          }
        } catch (err) {
          logger.error(`[Lain-plugin] ${err.message}`)
        }
      }, 100)
    }

    const watcher = chokidar.watch(accounts.file, { ignoreInitial: true })
    watcher.on('change', notify)
    watcher.on('add', notify)
    this.watcher[key] = watcher
  }

  /** 监听 ICQQ.yaml（兼容原子替换写入与脱敏校验） */
  watchIcqq () {
    const key = 'config.ICQQ'
    if (this.watcher[key] || !fs.existsSync(icqqStore.file)) return

    let timer
    const notify = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (typeof Bot === 'undefined') return
        logger.mark('[修改配置文件][config][ICQQ]')
        try {
          icqqStore.read()
        } catch (err) {
          logger.error(`[Lain-plugin] ${err.message}`)
        }
      }, 100)
    }

    const watcher = chokidar.watch(icqqStore.file, { ignoreInitial: true })
    watcher.on('change', notify)
    watcher.on('add', notify)
    this.watcher[key] = watcher
  }

  /** 更新全局Bot中的配置 */
  change_token() {
    for (const account of Object.values(this.getToken())) {
      for (const id of [account.appid, `qg_${account.appid}`]) {
        const bot = Bot[id]
        if (!['QQBot', 'QQGuild'].includes(bot?.adapter)) continue
        bot.config.button = { priority: 'custom', ...account.button }
        bot.config.smallbtn = account.smallbtn
        bot.config.markdown = { type: 0, ...account.markdown }
        bot.config.other = qqOtherSettings(account.other)
      }
    }
  }

  /** 删除临时文件 */
  delFile() {
    try {
      const files = fs.readdirSync('./temp/FileToUrl')
      files.forEach((file) => fs.promises.unlink(`./temp/FileToUrl/${file}`).catch(() => {}))
    } catch { }
  }
}

export default new Cfg()

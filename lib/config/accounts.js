import fs from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import YAML from 'yaml'

const template = new URL('../../config/defSet/Account.yaml', import.meta.url)
const platforms = ['Kook', 'Discord', 'Telegram']
const defaultTelegram = () => ({
  proxy: '',
  reverseProxy: '',
  bot: [],
  autoConnect: true,
  sendButton: false,
  image: { width: 1280, height: 1280 }
})

function normalizeBots (list) {
  if (!Array.isArray(list)) return false
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (typeof item === 'string') {
      const token = item.trim()
      if (!token) return false
      list[i] = { id: i + 1, name: '', uin: '', token }
    } else if (item && typeof item === 'object' && typeof item.token === 'string' && item.token.trim()) {
      item.token = item.token.trim()
      if (!item.id) item.id = i + 1
      if (item.name == null) item.name = ''
      if (item.uin == null) item.uin = ''
    } else {
      return false
    }
  }
  return true
}

export function parseConfig (text, name) {
  try {
    const doc = YAML.parseDocument(text, { prettyErrors: false, intAsBigInt: true })
    if (doc.errors.length || doc.warnings.length) throw new Error()
    return doc.toJS({ maxAliasCount: 0, reviver (key, value) {
      if (typeof value === 'bigint' && Number.isSafeInteger(Number(value))) return Number(value)
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error()
      return value
    } })
  } catch {
    // YAML 解析器的原始异常可能包含令牌所在行。
    throw new Error(`${name} 解析失败，请检查本机配置，长编号请加引号`)
  }
}

export function validateAccount (cfg, platform) {
  const flags = ['autoConnect', 'sendButton']
  if (platform === 'Kook') flags.push('sendCard')
  if (!normalizeBots(cfg?.bot) ||
      flags.some(key => key in cfg && typeof cfg[key] !== 'boolean') ||
      cfg.bot.some(item => flags.some(key => item[key] !== undefined && typeof item[key] !== 'boolean'))) {
    throw new Error(`${platform} 账号配置无效，请检查 bot 数组、令牌及开关`)
  }
  if (platform === 'Telegram' && cfg.image !== undefined) {
    const { width, height } = cfg.image || {}
    if (typeof cfg.image !== 'object' || Array.isArray(cfg.image) ||
        (width !== undefined && (!Number.isInteger(width) || width < 1)) ||
        (height !== undefined && (!Number.isInteger(height) || height < 1))) {
      throw new Error('Telegram 图片阈值配置无效，width 与 height 应为正整数')
    }
  }
}

export function effectiveConfig (cfg, match) {
  const item = typeof match === 'string'
    ? cfg?.bot?.find(i => i.token === match || (i.uin && i.uin === match))
    : match
  return {
    ...cfg,
    autoConnect: item?.autoConnect ?? Boolean(cfg?.autoConnect),
    sendButton: item?.sendButton ?? Boolean(cfg?.sendButton),
    sendCard: item?.sendCard ?? Boolean(cfg?.sendCard)
  }
}

function readFile (file) {
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return undefined
  return fs.readFileSync(file, 'utf8')
}

// 同步事务：所有实例共用文件锁，锁内重新读取，禁止用过期的整份配置覆盖其他平台。
export function updateYamlFile (file, operation) {
  const lock = `${file}.lock`
  const tmp = `${file}.${randomUUID()}.tmp`
  fs.mkdirSync(lock, { mode: 0o700 })
  try {
    const before = readFile(file)
    const next = operation(before)
    if (next === undefined) return
    fs.writeFileSync(tmp, next, { flag: 'wx', mode: 0o600 })
    if (before === undefined) fs.linkSync(tmp, file) // 已有文件绝不替换
    else {
      if (readFile(file) !== before) throw new Error('配置文件已变更，请重试')
      fs.renameSync(tmp, file)
    }
  } finally {
    try { fs.rmSync(tmp, { force: true }) } finally { fs.rmdirSync(lock) }
  }
}

export class AccountStore {
  constructor (file = fileURLToPath(new URL('../../config/config/Account.yaml', import.meta.url))) {
    this.file = file
  }

  init () {
    if (fs.lstatSync(this.file, { throwIfNoEntry: false })) return
    fs.mkdirSync(dirname(this.file), { recursive: true })
    updateYamlFile(this.file, before => before === undefined ? fs.readFileSync(template, 'utf8') : undefined)
  }

  read (platform) {
    const data = parseConfig(fs.readFileSync(this.file, 'utf8'), 'Account.yaml')
    if (platform === 'Telegram' && data?.Telegram === undefined) return defaultTelegram()
    validateAccount(data?.[platform], platform)
    return data[platform]
  }

  update (platform, change) {
    updateYamlFile(this.file, text => {
      if (text === undefined) throw new Error('Account.yaml 不存在')
      const data = parseConfig(text, 'Account.yaml')
      if (platform === 'Telegram' && data.Telegram === undefined) data.Telegram = defaultTelegram()
      for (const key of platforms) {
        if (key === 'Telegram' && data?.[key] === undefined) continue
        validateAccount(data?.[key], key)
      }
      const cfg = data[platform]
      if (change(cfg) === false) return
      validateAccount(cfg, platform)
      return YAML.stringify(data)
    })
  }
}

export const accounts = new AccountStore()

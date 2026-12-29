import fs from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import YAML from 'yaml'

const template = new URL('../../config/defSet/Account.yaml', import.meta.url)
const platforms = ['Kook', 'Discord']

function parse (text, name) {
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

function validate (cfg, platform) {
  const flags = ['autoConnect', 'sendButton']
  if (platform === 'Kook') flags.push('sendCard')
  if (!Array.isArray(cfg?.bot) || cfg.bot.some(item => typeof item?.token !== 'string' || !item.token.trim()) ||
      flags.some(key => key in cfg && typeof cfg[key] !== 'boolean')) {
    throw new Error(`${platform} 账号配置无效，请检查 bot 数组、令牌及开关`)
  }
}

function readFile (file) {
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return undefined
  return fs.readFileSync(file, 'utf8')
}

export class AccountStore {
  constructor (file = fileURLToPath(new URL('../../config/config/Account.yaml', import.meta.url))) {
    this.file = file
  }

  // 同步事务：所有实例共用文件锁，锁内重新读取，禁止用过期的整份配置覆盖其他平台。
  #write (operation) {
    const lock = `${this.file}.lock`
    const tmp = `${this.file}.${randomUUID()}.tmp`
    fs.mkdirSync(lock, { mode: 0o700 })
    try {
      const before = readFile(this.file)
      const next = operation(before)
      if (next === undefined) return
      fs.writeFileSync(tmp, next, { flag: 'wx', mode: 0o600 })
      if (before === undefined) fs.linkSync(tmp, this.file) // 已有文件绝不替换
      else {
        if (readFile(this.file) !== before) throw new Error('Account.yaml 已变更，请重试')
        fs.renameSync(tmp, this.file)
      }
    } finally {
      try { fs.rmSync(tmp, { force: true }) } finally { fs.rmdirSync(lock) }
    }
  }

  init () {
    if (fs.lstatSync(this.file, { throwIfNoEntry: false })) return
    fs.mkdirSync(dirname(this.file), { recursive: true })
    this.#write(before => before === undefined ? fs.readFileSync(template, 'utf8') : undefined)
  }

  read (platform) {
    const data = parse(fs.readFileSync(this.file, 'utf8'), 'Account.yaml')
    validate(data?.[platform], platform)
    return data[platform]
  }

  update (platform, change) {
    this.#write(text => {
      if (text === undefined) throw new Error('Account.yaml 不存在')
      const data = parse(text, 'Account.yaml')
      for (const key of platforms) validate(data?.[key], key)
      const cfg = data[platform]
      if (change(cfg) === false) return
      validate(cfg, platform)
      return YAML.stringify(data)
    })
  }
}

export const accounts = new AccountStore()

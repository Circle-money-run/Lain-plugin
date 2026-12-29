import fs from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { parseConfig, updateYamlFile } from '../../lib/config/accounts.js'

const template = new URL('../../config/defSet/ICQQ.yaml', import.meta.url)

export const DEFAULT_VERIFY = {
  endpoint: 'https://qverify.94278.top',
  mode: 'key',
  key: 'mqv_3b060aea5106228c1e4fd8fe40a752bb76c16c25b7f9a822'
}

export const DEFAULT_RECONNECT = {
  enable: true,
  kickoff: true,
  interval: 5,
  max_interval: 300,
  max_attempts: 0,
  notify_interval: 10
}

export const defaultIcqqConfig = () => ({
  autoConnect: true,
  parallel_load: false,
  sign_api_addr: '',
  verify: { ...DEFAULT_VERIFY },
  bot: {},
  reconnect: { ...DEFAULT_RECONNECT },
  accounts: []
})

export function parseAccountSpec (raw) {
  if (typeof raw === 'string') {
    const parts = raw.trim().replace(/：/g, ':').split(':')
    const [uin, password = '', platform = '', ver = '', ...sign] = parts
    if (!/^[1-9]\d{4,14}$/.test(uin)) throw new Error('ICQQ 账号格式错误，QQ 号应为 5-15 位数字')
    const plat = platform ? Number(platform) : 2
    if (!Number.isInteger(plat) || plat < 1 || plat > 6) throw new Error('ICQQ 登录设备应为 1-6 的整数')
    return {
      uin: String(uin),
      password: String(password),
      platform: plat,
      ver: String(ver).trim(),
      sign_api_addr: sign.join(':').trim()
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const uin = String(raw.uin ?? '').trim()
    if (!/^[1-9]\d{4,14}$/.test(uin)) throw new Error('ICQQ 账号格式错误，uin 应为 5-15 位数字')
    const plat = raw.platform == null || raw.platform === '' ? 2 : Number(raw.platform)
    if (!Number.isInteger(plat) || plat < 1 || plat > 6) throw new Error('ICQQ 登录设备应为 1-6 的整数')
    if (raw.autoConnect !== undefined && typeof raw.autoConnect !== 'boolean') {
      throw new Error('ICQQ 账号 autoConnect 应为布尔值')
    }
    const item = {
      uin,
      password: raw.password == null ? '' : String(raw.password),
      platform: plat,
      ver: raw.ver == null ? '' : String(raw.ver).trim(),
      sign_api_addr: raw.sign_api_addr == null ? '' : String(raw.sign_api_addr).trim()
    }
    if (raw.autoConnect !== undefined) item.autoConnect = raw.autoConnect
    return item
  }
  throw new Error('ICQQ 账号配置无效')
}

export function validateUrl (value, label) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || /[\s\\#\x00-\x1f]/.test(value)) throw new Error(`${label}格式无效`)
  const normalized = value.includes('://') ? value : `http://${value}`
  const url = new URL(normalized)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${label}仅支持 HTTP/HTTPS`)
  return value.trim()
}

export function normalizeVerifyConfig (rawVerify, legacyCaptchaUrl = '') {
  if (rawVerify !== undefined && (!rawVerify || typeof rawVerify !== 'object' || Array.isArray(rawVerify))) {
    throw new Error('ICQQ verify 配置应为对象')
  }
  const src = rawVerify || {}
  const rawEndpoint = src.endpoint !== undefined && String(src.endpoint).trim() !== ''
    ? String(src.endpoint).trim()
    : (legacyCaptchaUrl ? String(legacyCaptchaUrl).trim() : DEFAULT_VERIFY.endpoint)
  validateUrl(rawEndpoint, 'ICQQ 验证服务地址')
  const rawMode = src.mode === undefined || src.mode === '' ? DEFAULT_VERIFY.mode : String(src.mode).trim().toLowerCase()
  if (!['key', 'public'].includes(rawMode)) {
    throw new Error('ICQQ verify.mode 仅支持 key 或 public')
  }
  const rawKey = src.key === undefined
    ? DEFAULT_VERIFY.key
    : String(src.key ?? '').trim()
  return {
    endpoint: rawEndpoint.replace(/\/+$/, ''),
    mode: rawMode,
    key: rawKey
  }
}

export function validateIcqqConfig (cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Error('ICQQ.yaml 格式无效')
  }
  for (const key of ['autoConnect', 'parallel_load']) {
    if (key in cfg && typeof cfg[key] !== 'boolean') throw new Error(`ICQQ ${key} 应为布尔值`)
  }
  validateUrl(cfg.captcha_url, 'ICQQ 验证码站点')
  validateUrl(cfg.sign_api_addr, 'ICQQ 全局签名地址')
  const normalizedVerify = normalizeVerifyConfig(cfg.verify, cfg.captcha_url)
  if (cfg.bot !== undefined && (typeof cfg.bot !== 'object' || Array.isArray(cfg.bot))) {
    throw new Error('ICQQ bot 透传配置应为对象')
  }
  if (cfg.reconnect !== undefined && cfg.reconnect !== false) {
    if (!cfg.reconnect || typeof cfg.reconnect !== 'object' || Array.isArray(cfg.reconnect)) {
      throw new Error('ICQQ reconnect 配置无效')
    }
    for (const key of ['enable', 'kickoff']) {
      if (key in cfg.reconnect && typeof cfg.reconnect[key] !== 'boolean') {
        throw new Error(`ICQQ reconnect.${key} 应为布尔值`)
      }
    }
    for (const key of ['interval', 'max_interval', 'max_attempts', 'notify_interval']) {
      if (key in cfg.reconnect) {
        const num = Number(cfg.reconnect[key])
        if (!Number.isFinite(num) || num < 0) throw new Error(`ICQQ reconnect.${key} 应为非负数字`)
      }
    }
  }
  if (!Array.isArray(cfg.accounts)) throw new Error('ICQQ accounts 应为数组')
  const seen = new Set()
  for (let i = 0; i < cfg.accounts.length; i++) {
    const normalized = parseAccountSpec(cfg.accounts[i])
    validateUrl(normalized.sign_api_addr, 'ICQQ 独立签名地址')
    if (seen.has(normalized.uin)) throw new Error(`ICQQ 账号重复：${normalized.uin}`)
    seen.add(normalized.uin)
    cfg.accounts[i] = normalized
  }
  return {
    ...defaultIcqqConfig(),
    ...cfg,
    verify: normalizedVerify,
    bot: { ...(cfg.bot || {}) },
    reconnect: cfg.reconnect === false ? false : { ...DEFAULT_RECONNECT, ...(cfg.reconnect || {}) }
  }
}

export class IcqqStore {
  constructor (file = fileURLToPath(new URL('../../config/config/ICQQ.yaml', import.meta.url))) {
    this.file = file
  }

  init () {
    if (fs.lstatSync(this.file, { throwIfNoEntry: false })) return
    fs.mkdirSync(dirname(this.file), { recursive: true })
    updateYamlFile(this.file, before => before === undefined ? fs.readFileSync(template, 'utf8') : undefined)
  }

  read () {
    if (!fs.lstatSync(this.file, { throwIfNoEntry: false })) return defaultIcqqConfig()
    const data = parseConfig(fs.readFileSync(this.file, 'utf8'), 'ICQQ.yaml')
    return validateIcqqConfig(data)
  }

  update (change) {
    this.init()
    updateYamlFile(this.file, text => {
      const data = validateIcqqConfig(parseConfig(text, 'ICQQ.yaml'))
      if (change(data) === false) return
      validateIcqqConfig(data)
      return YAML.stringify(data)
    })
  }
}

export const icqqStore = new IcqqStore()

import { readFileSync } from 'node:fs'
import { deviceSigner, prepareToken, sign_type, tokenCallback } from './sign-device.js'

const defaultDeviceFile = new URL('../../data/device.json', import.meta.url)
const isPositiveInteger = value => Number.isSafeInteger(value) && value > 0
const isVersionString = value => typeof value === 'string' && value.trim().length > 0

export function readCustomApks (platform, Platform, deviceFile = defaultDeviceFile) {
  const supports = platform === Platform.Android || platform === Platform.aPad
  if (!supports) return []
  let content
  try {
    content = readFileSync(deviceFile, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
  const list = JSON.parse(content.replace(/^\uFEFF/, ''))
  if (!Array.isArray(list)) throw new Error('Lain-plugin/data/device.json 必须是协议版本数组')
  for (const [index, info] of list.entries()) {
    if (
      !info ||
      typeof info !== 'object' ||
      Array.isArray(info) ||
      !isVersionString(info.ver) ||
      !isVersionString(info.version) ||
      !isPositiveInteger(info.subid)
    ) {
      throw new Error(`Lain-plugin/data/device.json 第 ${index + 1} 项必须包含 ver、version 和正整数 subid`)
    }
    if (platform === Platform.aPad && !isPositiveInteger(info.apad_subid)) {
      throw new Error(`Lain-plugin/data/device.json 第 ${index + 1} 项必须包含正整数 apad_subid`)
    }
  }
  return list
}

function mergeApks (builtins, custom, platform, Platform) {
  const byVer = new Map(builtins.map(apk => [apk.ver, apk]))
  const byVersion = new Map(builtins.map(apk => [apk.version, apk]))
  const versions = new Set(custom.map(apk => apk.ver))
  const fullVersions = new Set(custom.map(apk => apk.version))
  const tablet = platform === Platform.aPad
  const overrides = custom.map(apk => ({
    ...(byVer.get(apk.ver) || byVersion.get(apk.version) || builtins[0]),
    ...apk,
    subid: tablet ? apk.apad_subid : apk.subid,
    display: tablet ? 'aPad' : 'Android'
  }))
  return overrides.concat(builtins.filter(apk => !versions.has(apk.ver) && !fullVersions.has(apk.version)))
}

export function createICQQClient (loaded, options, customLogger, deviceFile = defaultDeviceFile) {
  const { icqq, log4js } = loaded
  const { Client, Platform } = icqq
  const supportsCustomApk = platform => platform === Platform.Android || platform === Platform.aPad

  class StandaloneICQQClient extends Client {
    #pendingDeviceLogin

    constructor (opts) {
      const merged = { ...opts }
      const platform = merged.platform ?? Platform.Android
      merged.custom_apks = readCustomApks(platform, Platform, deviceFile)
      super(merged)
      if (merged.custom_apks.length) this.config.ver = this.apk.ver
    }

    getApkInfoList (platform) {
      const apks = super.getApkInfoList(platform)
      const custom = this.config.custom_apks
      return custom?.length && supportsCustomApk(platform) ? mergeApks(apks, custom, platform, Platform) : apks
    }

    async setSignServer (addr, extSign) {
      if (!addr) return
      const url = new URL(addr.includes('://') ? addr : `http://${addr}`)
      const type = url.searchParams.get('sign_type')
      if (type !== null && type !== sign_type && type !== 'icqq') {
        return super.setSignServer(addr, extSign)
      }
      url.searchParams.delete('sign_type')
      if (super.setSignServer.length >= 2) {
        return super.setSignServer(url.href, type === 'icqq' ? extSign : (extSign ?? deviceSigner))
      }
      const res = await super.setSignServer(url.href)
      if (type !== 'icqq') {
        const signer = extSign ?? deviceSigner
        this.sign_type = signer.sign_type || sign_type
        for (const fn of ['submitDevice', 'getT544', 'getSign', 'requestSignToken', 'submitSsoPacket', 'getApiQQVer', 'getCmdWhiteList', 'apiPing']) {
          if (typeof signer[fn] === 'function') this[fn] = signer[fn].bind(this)
        }
      }
      return res
    }

    async performLogin (generation, ...args) {
      if (this.sign_type !== sign_type) return super.performLogin(generation, ...args)
      if (Array.isArray(this.ssoPacketList)) {
        this.ssoPacketList = this.ssoPacketList.filter(packet => !tokenCallback(packet))
      }
      this.#pendingDeviceLogin = generation
      try {
        return await super.performLogin(generation, ...args)
      } finally {
        if (this.#pendingDeviceLogin === generation) this.#pendingDeviceLogin = undefined
      }
    }

    async updateCmdWhiteList (...args) {
      const result = await super.updateCmdWhiteList(...args)
      if (
        this.#pendingDeviceLogin === undefined ||
        this.#pendingDeviceLogin !== this.sessionGeneration ||
        this.sign_type !== sign_type ||
        this.isOnline()
      ) return result

      this.#pendingDeviceLogin = undefined
      try {
        await prepareToken(this, this.config.sign_prelogin || {})
      } catch (error) {
        this.logger?.warn?.(`qsign-device 登录准备失败: ${error.message}`)
      }
      return result
    }

    async ssoPacketListHandler (list) {
      if (
        this.sign_type !== sign_type ||
        this.isOnline() ||
        !list?.length ||
        !Array.isArray(list) ||
        !list.every(tokenCallback)
      ) return super.ssoPacketListHandler(list)

      const queue = Array.isArray(this.ssoPacketList) ? this.ssoPacketList : []
      this.ssoPacketList = [...queue.filter(packet => !tokenCallback(packet)), { ...list.at(-1) }]
    }
  }

  const original = log4js?.getLogger
  let bot
  if (log4js && customLogger) log4js.getLogger = () => customLogger
  try {
    bot = new StandaloneICQQClient(options)
    return bot
  } finally {
    if (bot && customLogger) bot.logger = customLogger
    if (log4js && original) log4js.getLogger = original
  }
}

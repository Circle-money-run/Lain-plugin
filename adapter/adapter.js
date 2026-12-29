import fs from 'fs'
import Cfg from '../lib/config/config.js'
import common from '../lib/common/common.js'
import WebSocket from './WebSocket.js'
import stdin from './stdin/stdin.js'
import QQSDK from './QQBot/QQSDK.js'
import QQBot from './QQBot/index.js'
import QQGuild from './QQBot/QQGuild.js'
import WeChat4u from './WeChat-Web/index.js'
import { kook } from './Kook/index.js'
import Discord from './Discord/index.js'

async function Discord_start () {
  try {
    await new Discord()
  } catch (err) {
    common.error('Lain-plugin', 'Discord启动失败', err)
  }
}

async function Kook_start () {
  try {
    void kook.autoConnect()?.catch(() => common.error('Lain-plugin', 'Kook登录失败'))
  } catch (err) {
    common.error('Lain-plugin', 'Kook启动失败', err)
  }
}

const qqClients = new Map()
const connecting = new Map()

async function connectQQBot (bot, force) {
  const id = String(bot.appid)
  const model = Number(bot.model ?? 0)
  const previous = qqClients.get(id)
  if (previous) {
    if (!force && (previous.config.mode === 'webhook' || [0, 1].includes(previous.sdk.ws?.readyState))) return
    await previous.stop()
    qqClients.delete(id)
  }
  if (![0, 1, 2].includes(model)) return
  const client = new QQSDK(bot)
  try {
    const info = await client.start(WebSocket)
    const adapters = []
    if (model !== 1) adapters.push(new QQBot(client.sdk))
    if (model !== 2) adapters.push(new QQGuild(client.sdk))
    await Promise.all(adapters.map(adapter => adapter.StartBot(info)))
    qqClients.set(id, client)
    return true
  } catch (error) {
    await client.stop()
    lain.error('Lain-plugin', `QQBot [${id}] 启动失败`, error.message)
    return false
  }
}

async function QQBot_start (cfgList = Object.values(Cfg.getToken()), force = false) {
  const accounts = new Map(cfgList.map(bot => [String(bot.appid), bot]))
  return Promise.all([...accounts].map(([id, bot]) => {
    if (!connecting.has(id)) {
      connecting.set(id, connectQQBot(bot, force).finally(() => connecting.delete(id)))
    }
    return connecting.get(id)
  }))
}

async function WeChat_start () {
  const _path = fs.readdirSync('./plugins/Lain-plugin/config')
  const JSONFile = _path.filter(file => file.endsWith('.json'))
  if (JSONFile.length > 0) {
    JSONFile.forEach(async i => {
      const id = i.replace(/\.json$/gi, '')
      try {
        await new WeChat4u(id, i)
      } catch (error) {
        common.error('Lain-plugin', `微信 ${id} 登录失败，已跳过。`)
        common.error('Lain-plugin', error)
      }
    })
  }
}

/** 启动HTTP服务器，加载shamrock、Com微信适配器 */
WebSocket.start()
/** 加载标准输入 */
if (Cfg.Stdin.state) await stdin()
/** 加载Discord适配器 */
await Discord_start()
/** 加载Kook适配器 */
await Kook_start()
/** QQBot适配器 */
await QQBot_start(Object.values(Cfg.getToken()))
/** 加载微信 */
await WeChat_start()

common.info('Lain-plugin', `Lain-plugin插件${Bot.lain.version}全部初始化完成~`)
common.info('Lain-plugin', 'https://gitee.com/lylnspace/Lain-plugin')

export {
  QQBot_start
}

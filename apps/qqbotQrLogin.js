import QRCode from 'qrcode'
import { fileURLToPath } from 'node:url'
import { createBindTask, verifyBinding, waitForBinding } from '../adapter/QQBot/qrLogin.js'
import { readQQBotBinding, saveQQBotBinding } from '../lib/config/qqbotBinding.js'
import { QQBot_start } from '../adapter/adapter.js'

const tokenFile = fileURLToPath(new URL('../config/config/token.yaml', import.meta.url))
const allowed = e => e.isMaster && (e.adapter === 'stdin' || (e.isPrivate && !e.isGroup && !e.group_id && !e.guild_id && !e.channel_id))
let active

function showQR (e, url) {
  if (e.adapter === 'stdin') return QRCode.toString(url, { type: 'terminal', small: true }).then(qr => e.reply(qr))
  return QRCode.toBuffer(url, { width: 320, margin: 2 }).then(file => {
    const image = { type: 'image', file }
    return e.adapter === 'QQBot' ? e.friend.sendMsg({ type: 'raw', data: [image] }) : e.reply(image)
  })
}

export class QQBotQrLogin extends plugin {
  constructor () {
    super({
      name: 'QQBot 扫码接入',
      event: 'message',
      rule: [
        { reg: /^#QQBot(?:扫码)?登录$/i, fnc: 'bind', permission: 'master' },
        { reg: /^#QQBot取消扫码$/i, fnc: 'cancel', permission: 'master' }
      ]
    })
  }

  async bind (e) {
    if (!allowed(e)) return e.reply('请在主人私聊或本机控制台发起 QQBot 扫码。')
    if (active) return e.reply('已有 QQBot 扫码任务正在进行。')
    const controller = new AbortController()
    const run = { controller, user: e.user_id, self: e.self_id, confirmed: false }
    active = run
    let task, qr, appid, saved
    try {
      await e.reply('请用手机 QQ 扫码确认，二维码最多等待 5 分钟。确认可能刷新 AppSecret，其他使用同一密钥的部署也要更新。可用 #QQBot取消扫码 停止本地等待。')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)])
      task = await createBindTask(signal)
      signal.throwIfAborted()
      qr = await showQR(e, task.url)
      if (e.adapter === 'QQBot' && !qr?.message_id) throw new Error('未送达二维码')
      const result = await waitForBinding(task, signal)
      if (!result) return e.reply('二维码已失效，请重新发起扫码。')
      run.confirmed = true
      appid = result.appid
      const previous = readQQBotBinding(tokenFile, appid)
      await verifyBinding({ ...result, newapi: previous?.newapi })
      const account = saveQQBotBinding(tokenFile, result, previous)
      saved = true
      if (Number(account.model) === 3) return e.reply(`AppID ${appid} 的密钥已保存，账号仍保持停用。`)
      const [connected] = await QQBot_start([account], true)
      return e.reply(connected ? `AppID ${appid} 已保存并启动连接。` : `AppID ${appid} 的新密钥已保存，但未能启动连接，请检查配置后重连。`)
    } catch {
      if (controller.signal.aborted) return true
      if (saved) return e.reply(`AppID ${appid} 的新密钥已保存，请检查连接状态。`)
      if (run.confirmed) return e.reply(`AppID ${appid} 扫码已确认，但未能验证或保存新密钥。请到 QQ 开放平台检查并手动更新配置。`)
      return e.reply('未能完成 QQBot 扫码，任务可能超时或平台接口不可用。也可以在本机配置 token.yaml。')
    } finally {
      task?.key.fill(0)
      active = undefined
      if (qr?.message_id && e.adapter !== 'stdin') {
        try { await e.friend?.recallMsg?.(qr.message_id) } catch {}
      }
    }
  }

  cancel (e) {
    if (!allowed(e)) return e.reply('请在主人私聊或本机控制台取消扫码。')
    if (!active) return e.reply('当前没有 QQBot 扫码任务。')
    if (e.adapter !== 'stdin' && (active.user !== e.user_id || active.self !== e.self_id)) return e.reply('请在发起扫码的会话中取消。')
    if (active.confirmed) return e.reply('扫码已确认，正在保存配置。')
    active.controller.abort()
    return e.reply('已停止本地等待，请勿继续扫描之前的二维码。')
  }
}

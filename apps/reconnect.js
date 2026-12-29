import { QQBot_start } from '../adapter/adapter.js'
import { kook } from '../adapter/Kook/index.js'
import Discord from '../adapter/Discord/index.js'
import { telegram } from '../adapter/Telegram/index.js'
import { icqqManager } from '../adapter/ICQQ/index.js'

export class Reconnect extends plugin {
  constructor () {
    super({
      name: 'Lain重连',
      event: 'message',
      priority: 50,
      rule: [
        {
          reg: /^#(Lain|铃音)(强制)?重连(QQ|群|频道)Bot$/i,
          fnc: 'reconnectQQBot',
          permission: 'master'
        },
        {
          reg: /^#(Lain|铃音)(强制)?重连(KO|KOOK|DC|Discord|TG|Telegram|ICQQ)$/i,
          fnc: 'reconnectPlatform',
          permission: 'master'
        }
      ]
    })
  }

  async reconnectQQBot () {
    const results = await QQBot_start(undefined, this.e.msg.includes('强制重连'))
    const started = results.filter(result => result === true).length
    const failed = results.filter(result => result === false).length
    if (!started && !failed) return this.reply('暂无需要重连的 QQBot')
    return this.reply(`QQBot 已启动 ${started} 个，失败 ${failed} 个`)
  }

  async reconnectPlatform () {
    const force = this.e.msg.includes('强制重连')
    const target = /^#(?:Lain|铃音)(?:强制)?重连(KO|KOOK|DC|Discord|TG|Telegram|ICQQ)$/i.exec(this.e.msg.trim())?.[1]?.toUpperCase()
    const [label, fn] = target.startsWith('KO')
      ? ['KOOK', () => kook.reconnect(force)]
      : target.startsWith('DC') || target === 'DISCORD'
        ? ['Discord', () => Discord.reconnect(force)]
        : target === 'ICQQ'
          ? ['ICQQ', () => icqqManager.reconnect(force, { send: msg => this.reply(msg) })]
          : ['Telegram', () => telegram.reconnect(force)]
    try {
      const { started, failed, skipped, total } = await fn()
      if (!total) return this.reply(`目前没有配置 ${label} 账号`)
      if (!started && !failed) return this.reply(`暂无需要重连的 ${label} 账号（在线 ${skipped}/${total}）`)
      return this.reply(`${label} ${force ? '强制重连' : '重连'}完成：启动 ${started} 个，失败 ${failed} 个${skipped ? `，跳过在线 ${skipped} 个` : ''}`)
    } catch {
      return this.reply(`${label} 重连失败，请检查本机 Account.yaml 配置`)
    }
  }
}

import { QQBot_start } from '../adapter/adapter.js'

export class Reconnect extends plugin {
  constructor () {
    super({
      name: 'Lain重连',
      event: 'message',
      priority: 50,
      rule: [{
        reg: /^#(Lain|铃音)(强制)?重连(QQ|群|频道)Bot$/,
        fnc: 'reconnect',
        permission: 'master'
      }]
    })
  }

  async reconnect () {
    const results = await QQBot_start(undefined, this.e.msg.includes('强制重连'))
    const started = results.filter(result => result === true).length
    const failed = results.filter(result => result === false).length
    if (!started && !failed) return this.reply('暂无需要重连的 QQBot')
    return this.reply(`QQBot 已启动 ${started} 个，失败 ${failed} 个`)
  }
}

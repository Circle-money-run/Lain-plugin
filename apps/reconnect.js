import { QQBot_start } from '../adapter/adapter.js'

export class Reconnect extends plugin {
  constructor (e) {
    super({
      name: 'Lain重连',
      event: 'message',
      priority: 50,
      rule: [
        {
          reg: '^#(Lain|铃音)重连(QQ|群|频道)Bot$',
          fnc: 'reconnect',
          permission: 'master'
        }
      ]
    })
  }

  async reconnect () {
    await QQBot_start()
    return this.reply("操作成功，请留意控制台输出")

  }
}

import Cfg from '../lib/config/config.js'
import { QQBot_start } from '../adapter/adapter.js'

export class Reconnect extends plugin {
  constructor () {
    super({
      name: 'Lain重连',
      event: 'message',
      priority: 50,
      rule: [
        {
          reg: '^#(Lain|铃音)重连(QQ|群|频道)Bot$',
          fnc: 'reconnect',
          permission: 'master'
        },
        {
          reg: '#(Lain|铃音)强制重连(QQ|群|频道)Bot$',
          fnc: 'qiangzhi'
        }
      ]
    })
  }

async qiangzhi () {
    await QQBot_start()
    return this.reply("操作成功，请留意控制台输出，强制重连可能会出现多开的情况") 
}
  
async reconnect () {
    let adapter = Bot?.adapter.filter(uin => uin !== 'stdin')
    let cfgList = []
    for (let uin of adapter) {
      if (Bot[uin].apk?.display === "qq-group-bot" && Bot[uin].sdk.ws.readyState !== 1) cfgList.push( _getconfig(uin.toString().replace('qg_', '')))
    }
    if (cfgList.length === 0) return this.reply("暂无QQ(群|频道)Bot离线")
    await QQBot_start([...new Set(cfgList)], true)
    return this.reply("操作成功，请留意控制台输出")
  }
}

function _getconfig(uin) {
  const cfgList = Object.values(Cfg.getToken())
  for (let cfg of cfgList) {
    if (cfg.appid == uin) return cfg
  }
  return false
}

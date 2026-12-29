import { execSync } from 'child_process'
import { update as Update } from '../../other/update.js'

export class Lain extends plugin {
  constructor () {
    super({
      name: '铃音基本设置',
      priority: -50,
      rule: [
        {
          reg: /^#(Lain|铃音)(强制)?更新(日志)?$/gi,
          fnc: 'update',
          permission: 'master'
        },
        {
          reg: /^#(我的|当前)?(id|信息)$/gi,
          fnc: 'user_id'
        }
      ]
    })
  }

  async update (e) {
    let new_update = new Update()
    new_update.e = e
    new_update.reply = this.reply
    const name = 'Lain-plugin'
    if (e.msg.includes('更新日志')) {
      if (new_update.getPlugin(name)) {
        this.e.reply(await new_update.getLog(name))
      }
    } else {
      if (new_update.getPlugin(name)) {
        if (this.e.msg.includes('强制')) { execSync('git reset --hard', { cwd: `${process.cwd()}/plugins/${name}/` }) }
        await new_update.runUpdate(name)
        if (new_update.isUp) { setTimeout(() => new_update.restart(), 2000) }
      }
    }
    return true
  }

  async user_id (e) {
    const msg = []
    if (e.isMaster) msg.push(`Bot：${e.self_id}`)
    msg.push(`您的个人ID：${e.user_id}`)
    e.guild_id ? msg.push(`当前频道ID：${e.guild_id}`) : ''
    e.channel_id ? msg.push(`当前子频道ID：${e.channel_id}`) : ''
    e.group_id ? msg.push(`当前群聊ID：${e.group_id}`) : ''
    if (e.isMaster && e?.adapter === 'QQGuild') msg.push('\n温馨提示：\n使用本体黑白名单请使用「群聊ID」\n使用插件黑白名单请按照配置文件说明进行添加~')

    /** at用户 */
    if (e.isMaster && e.at) msg.push(`\n目标用户ID：${e.at}`)
    return await e.reply(`\n${msg.join('\n')}`, true, { at: true })
  }
}

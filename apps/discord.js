import common from '../../../lib/common/common.js'
import { accounts, effectiveConfig } from '../lib/config/accounts.js'
import { routes } from '../adapter/Discord/proxy.js'
import Discord from '../adapter/Discord/index.js'

const isPrivateMaster = e => e.isMaster && !e.group_id && !e.guild_id && !e.isGroup && (e.isPrivate || e.message_type === 'private')
const flagText = (val, fallback) => val == null ? `跟随全局(${fallback ? '开' : '关'})` : val ? '开' : '关'

async function sendPrivateList (e, text) {
  try {
    if (isPrivateMaster(e)) {
      if (e.replyNew) await e.replyNew(text)
      else await e.reply(text)
      return true
    }
    if (e.isGroup && e.self_id && /^[1-9]\d*$/.test(String(e.user_id)) && Number.isSafeInteger(Number(e.user_id))) {
      if (await common.relpyPrivate(e.user_id, text, e.self_id)) return true
    }
  } catch {}
  await e.reply('私聊发送失败，请直接私聊机器人查看。')
  return true
}

export class discordCfg extends plugin {
  constructor () {
    super({
      name: 'Discord设置',
      dsc: 'Discord 适配器设置',
      event: 'message',
      priority: 1,
      rule: [
        {
          reg: /^#DC(?:设置|添加)(.*)$/i,
          fnc: 'dcAdd',
          log: false
        },
        {
          reg: /^#DC删除\s*(\d+)$/i,
          fnc: 'dcDel'
        },
        {
          reg: /^#DC(\d+)?(开启|启用|关闭|禁用|默认)(自动连接|按钮发送)$/i,
          fnc: 'dcToggle'
        },
        {
          reg: /^#DC(强制)?重连$/i,
          fnc: 'dcReconnect'
        },
        {
          reg: /^#DC(\d+)?上线$/i,
          fnc: 'dcOnline'
        },
        {
          reg: /^#DC(\d+)?下线$/i,
          fnc: 'dcOffline'
        },
        {
          reg: /^#DC(?:代理状态|(?:代理|反代)(?!状态).*)$/i,
          fnc: 'network',
          permission: 'master',
          log: false
        },
        {
          reg: /^#DC(?:(状态)?列表|账号)$/i,
          fnc: 'botList'
        }
      ]
    })
  }

  async dcReconnect (e) {
    if (!e.isMaster) return false
    const force = (e.raw_message || e.msg).includes('强制')
    const cfg = accounts.read('Discord')
    try { routes(cfg) } catch { return e.reply('Discord 网络配置无效，请检查本机 Account.yaml') }
    if (!cfg.bot.length) return e.reply('目前没有配置 Discord 账号')
    await e.reply(`正在${force ? '强制重连全部' : '启动离线/新增'} Discord 账号...`)
    const { started, failed, skipped, total } = await Discord.reconnect(force)
    if (!started && !failed) return e.reply(`暂无需要重连的 Discord 账号（在线 ${skipped}/${total}）`)
    return e.reply(`Discord ${force ? '强制重连' : '重连'}完成：启动 ${started} 个，失败 ${failed} 个${skipped ? `，跳过在线 ${skipped} 个` : ''}`)
  }

  async network (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中管理 Discord 网络设置')
    const [, command, value] = /^#DC(代理状态|代理|反代)(.*)$/i.exec((e.msg || e.raw_message).trim())
    const cfg = accounts.read('Discord')
    if (command === '代理状态') {
      try {
        const settings = routes(cfg)
        const enabled = Object.keys(settings).filter(key => settings[key])
        return e.reply(`Discord 已配置：${enabled.join('、') || '直连'}，强制重连后生效`)
      } catch {
        return e.reply('Discord 网络配置无效，请检查本机 Account.yaml')
      }
    }
    const key = command === '代理' ? 'proxy' : 'reverseProxy'
    const address = value.trim()
    try {
      routes({ [key]: address })
      accounts.update('Discord', current => {
        if (key === 'reverseProxy' && address && current.reverseProxy && typeof current.reverseProxy === 'object') {
          current.reverseProxy.api = address
        } else {
          current[key] = address
        }
      })
    } catch {
      return e.reply('设置失败，请检查地址格式和本机配置文件')
    }
    return e.reply(`Discord ${command}已${address ? '设置' : '清除'}，发送 #DC强制重连 或重启后生效`)
  }

  async dcAdd (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请私聊机器人执行 #DC设置，或在本机 Account.yaml 配置后发送 #DC重连，勿在群聊发送令牌')
    const token = (e.raw_message || e.msg).replace(/^#DC(?:设置|添加)/i, '').trim()
    if (!token) {
      await e.reply('请发送 Discord 机器人令牌，发送“取消”退出')
      return this.setContext('receiveToken')
    }
    return this.addToken(e, token)
  }

  async receiveToken () {
    this.finish('receiveToken')
    const token = (this.e.raw_message || this.e.msg || '').trim()
    if (!token || token === '取消') return this.reply('已取消添加 Discord 账号')
    return this.addToken(this.e, token)
  }

  async addToken (e, token) {
    if (!/^[!-~]+$/.test(token)) return e.reply('Discord 令牌格式错误，请填写不含空格的机器人令牌')
    const existing = accounts.read('Discord').bot
    const dupIdx = existing.findIndex(item => item.token === token)
    if (dupIdx !== -1) {
      return e.reply(`该 Discord 账号已配置（序号 ${dupIdx + 1}），如需上线请发送 #DC${dupIdx + 1}上线`)
    }
    await e.reply('正在验证 Discord 令牌并尝试连接，请稍候...')
    const client = new Discord(false)
    const ok = await client.connect(token)
    if (!ok) {
      return e.reply('Discord 登录验证失败，未保存配置，请检查令牌及代理设置')
    }
    const meta = client.lastAccount || { name: '', uin: '' }
    let index = 0
    accounts.update('Discord', cfg => {
      if (cfg.bot.some(item => item.token === token)) return false
      index = cfg.bot.length + 1
      cfg.bot.push({ id: index, name: meta.name, uin: meta.uin, token })
    })
    return e.reply(`Discord 账号已添加并上线：序号 ${index || existing.length + 1}，${meta.name || 'Discord'}(${meta.uin || '在线'})`)
  }

  async dcDel (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中删除 Discord 账号')
    const num = Number(/^#DC删除\s*(\d+)$/i.exec((e.raw_message || e.msg).trim())?.[1])
    const { bot } = accounts.read('Discord')
    if (!bot.length) return e.reply('目前没有配置 Discord 账号')
    if (!num || num < 1 || num > bot.length) return e.reply(`序号错误，请输入 1-${bot.length}，可先发送 #DC账号 查看`)
    const target = bot[num - 1]
    if (target.uin && Bot[target.uin]?.adapter === 'Discord') {
      await Bot[target.uin].stop()
    }
    accounts.update('Discord', cfg => {
      const idx = cfg.bot.findIndex(item => item.token === target.token)
      if (idx === -1) return false
      cfg.bot.splice(idx, 1)
      cfg.bot.forEach((item, i) => { item.id = i + 1 })
    })
    return e.reply(`已下线并删除 Discord 账号 #${num}：${target.name || '未命名'}(${target.uin || '未登录'})`)
  }

  dcToggle (e) {
    if (!e.isMaster) return false
    const [, idxStr, action, label] = /^#DC(\d+)?(开启|启用|关闭|禁用|默认)(自动连接|按钮发送)$/i.exec((e.raw_message || e.msg).trim())
    const key = label === '按钮发送' ? 'sendButton' : 'autoConnect'
    const isDefault = action === '默认'
    const enabled = /开启|启用/.test(action)

    if (!idxStr) {
      if (isDefault) return e.reply(`全局设置不支持“默认”，请使用 #DC开启${label} / #DC关闭${label}，或指定序号如 #DC1默认${label}`)
      accounts.update('Discord', cfg => { cfg[key] = enabled })
      return e.reply(`Discord 全局${label}已${enabled ? '开启' : '关闭'}${key === 'autoConnect' ? '，下次启动生效' : ''}`)
    }

    const num = Number(idxStr)
    const cfg = accounts.read('Discord')
    if (!cfg.bot.length) return e.reply('目前没有配置 Discord 账号')
    if (!num || num < 1 || num > cfg.bot.length) return e.reply(`序号错误，请输入 1-${cfg.bot.length}`)
    let current = false
    accounts.update('Discord', data => {
      const item = data.bot[num - 1]
      if (isDefault) delete item[key]
      else item[key] = enabled
      current = effectiveConfig(data, item)[key]
    })
    return e.reply(`Discord 账号 #${num} 的${label}${isDefault ? '已恢复跟随全局' : `已${enabled ? '开启' : '关闭'}`}，当前生效：${current ? '开' : '关'}${key === 'autoConnect' ? '（下次启动生效）' : ''}`)
  }

  async dcOnline (e) {
    if (!e.isMaster) return false
    const data = accounts.read('Discord')
    const num = parseInt(/^#DC(\d+)?上线$/i.exec(e.raw_message || e.msg)[1])
    if (!data.bot.length) return e.reply('目前没有 Discord 账号，请私聊发送 #DC设置 或在本机 Account.yaml 配置')
    if (num <= 0 || num > data.bot.length) return e.reply(`序号错误，请输入 1-${data.bot.length}`)
    const selected = Number.isNaN(num) ? data.bot : [data.bot[num - 1]]
    let online = 0
    for (const item of selected) {
      if (Bot[item.uin]?.adapter === 'Discord' || await new Discord(false).connect(item.token)) online++
    }
    return e.reply(`Discord 在线 ${online}/${selected.length}`)
  }

  async dcOffline (e) {
    if (!e.isMaster) return false
    const data = accounts.read('Discord')
    if (!data.bot.length) return e.reply('目前没有配置 Discord 账号')
    const num = parseInt(/^#DC(\d+)?下线$/i.exec(e.raw_message || e.msg)[1])
    if (num <= 0 || num > data.bot.length) return e.reply(`序号错误，请输入 1-${data.bot.length}`)
    const selected = Number.isNaN(num) ? data.bot : [data.bot[num - 1]]
    let stopped = 0
    for (const item of selected) {
      if (item.uin && Bot[item.uin]?.adapter === 'Discord') {
        await Bot[item.uin].stop()
        stopped++
      }
    }
    if (!stopped) return e.reply(Number.isNaN(num) ? '目前没有 Discord 账号在线' : `Discord 账号 #${num} 当前已离线`)
    return e.reply(Number.isNaN(num) ? `已下线 ${stopped} 个 Discord 账号` : `Discord 账号 #${num}（${selected[0].name || selected[0].uin}）已下线`)
  }

  async botList (e) {
    if (!e.isMaster) return false
    const cfg = accounts.read('Discord')
    if (!cfg.bot.length) return e.reply('目前没有 Discord 账号，请私聊发送 #DC设置 或在本机 Account.yaml 配置后发送 #DC重连')
    const onlineSet = new Set(Array.from(Bot?.adapter || []).filter(item => String(item).startsWith('dc_')))
    const lines = cfg.bot.map((item, idx) =>
      `${idx + 1}. ${item.name || '未命名'} (${item.uin || '未登录'}) - ${onlineSet.has(item.uin) ? '在线' : '离线'} | 自动连接:${flagText(item.autoConnect, cfg.autoConnect)} 按钮:${flagText(item.sendButton, cfg.sendButton)}`
    )
    const text = `Discord 账号列表（全局：自动连接=${cfg.autoConnect ? '开' : '关'}，按钮=${cfg.sendButton ? '开' : '关'}）：\n${lines.join('\n')}\n\n共 ${cfg.bot.length} 个账号`
    return sendPrivateList(e, text)
  }
}

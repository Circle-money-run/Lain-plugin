import common from '../../../lib/common/common.js'
import { effectiveConfig } from '../lib/config/accounts.js'
import { kook } from '../adapter/Kook/index.js'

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

export class kookCfg extends plugin {
  constructor () {
    super({
      name: 'KOOK设置',
      dsc: 'KOOK 适配器设置',
      event: 'message',
      priority: 1,
      rule: [
        {
          reg: /^#KO(?:OK)?(?:设置|添加)(.*)$/i,
          fnc: 'kookAdd',
          log: false
        },
        {
          reg: /^#KO(?:OK)?删除\s*(\d+)$/i,
          fnc: 'kookDel'
        },
        {
          reg: /^#KO(?:OK)?(\d+)?(开启|启用|关闭|禁用|默认)(卡片发送|按钮发送|自动连接)$/i,
          fnc: 'kookToggle'
        },
        {
          reg: /^#KO(?:OK)?(强制)?重连$/i,
          fnc: 'kookReconnect'
        },
        {
          reg: /^#KO(?:OK)?(\d+)?上线$/i,
          fnc: 'kookOnline'
        },
        {
          reg: /^#KO(?:OK)?(\d+)?下线$/i,
          fnc: 'kookOffline'
        },
        {
          reg: /^#KO(?:OK)?(?:(状态)?列表|账号)$/i,
          fnc: 'botList'
        }
      ]
    })
  }

  async kookAdd (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请私聊机器人执行 #KO设置，或在本机 Account.yaml 配置后发送 #KO重连，勿在群聊发送令牌')
    const token = (e.raw_message || e.msg).replace(/^#KO(?:OK)?(?:设置|添加)/i, '').trim()
    if (!token) {
      await e.reply('请发送 KOOK 机器人原始令牌（不含 Bot 前缀），发送“取消”退出')
      return this.setContext('receiveToken')
    }
    return this.addToken(e, token)
  }

  async receiveToken () {
    this.finish('receiveToken')
    const token = (this.e.raw_message || this.e.msg || '').trim()
    if (!token || token === '取消') return this.reply('已取消添加 KOOK 账号')
    return this.addToken(this.e, token)
  }

  async addToken (e, token) {
    if (!/^[!-~]+$/.test(token)) return e.reply('KOOK 令牌格式错误，请填写不含空格和 Bot 前缀的原始令牌')
    const existing = kook.config().bot
    const dupIdx = existing.findIndex(item => item.token === token)
    if (dupIdx !== -1) {
      return e.reply(`该 KOOK 账号已配置（序号 ${dupIdx + 1}），如需上线请发送 #KO${dupIdx + 1}上线`)
    }
    await e.reply('正在验证 KOOK 令牌并尝试连接，请稍候...')
    const ok = await kook.connect(token)
    if (!ok) {
      await kook.stop(token, false)
      return e.reply('KOOK 登录验证失败，未保存配置，请检查令牌及网络')
    }
    const meta = kook.info(token) || { name: '', uin: '' }
    let index = 0
    kook.update(cfg => {
      if (cfg.bot.some(item => item.token === token)) return false
      index = cfg.bot.length + 1
      cfg.bot.push({ id: index, name: meta.name, uin: meta.uin, token })
    })
    return e.reply(`KOOK 账号已添加并上线：序号 ${index || existing.length + 1}，${meta.name || 'KOOK'}(${meta.uin || '在线'})`)
  }

  async kookDel (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中删除 KOOK 账号')
    const num = Number(/^#KO(?:OK)?删除\s*(\d+)$/i.exec((e.raw_message || e.msg).trim())?.[1])
    const { bot } = kook.config()
    if (!bot.length) return e.reply('目前没有配置 KOOK 账号')
    if (!num || num < 1 || num > bot.length) return e.reply(`序号错误，请输入 1-${bot.length}，可先发送 #KO账号 查看`)
    const target = bot[num - 1]
    await kook.stop(target.token)
    kook.update(cfg => {
      const idx = cfg.bot.findIndex(item => item.token === target.token)
      if (idx === -1) return false
      cfg.bot.splice(idx, 1)
      cfg.bot.forEach((item, i) => { item.id = i + 1 })
    })
    return e.reply(`已下线并删除 KOOK 账号 #${num}：${target.name || '未命名'}(${target.uin || '未登录'})`)
  }

  async kookReconnect (e) {
    if (!e.isMaster) return false
    const force = (e.raw_message || e.msg).includes('强制')
    const { started, failed, skipped, total } = await kook.reconnect(force)
    if (!total) return e.reply('目前没有配置 KOOK 账号')
    if (!started && !failed) return e.reply(`暂无需要重连的 KOOK 账号（在线 ${skipped}/${total}）`)
    return e.reply(`KOOK ${force ? '强制重连' : '重连'}完成：启动 ${started} 个，失败 ${failed} 个${skipped ? `，跳过在线 ${skipped} 个` : ''}`)
  }

  kookToggle (e) {
    if (!e.isMaster) return false
    const [, idxStr, action, label] = /^#KO(?:OK)?(\d+)?(开启|启用|关闭|禁用|默认)(卡片发送|按钮发送|自动连接)$/i.exec((e.raw_message || e.msg).trim())
    const keyMap = { 卡片发送: 'sendCard', 按钮发送: 'sendButton', 自动连接: 'autoConnect' }
    const key = keyMap[label]
    const isDefault = action === '默认'
    const enabled = /开启|启用/.test(action)

    if (!idxStr) {
      if (isDefault) return e.reply(`全局设置不支持“默认”，请使用 #KO开启${label} / #KO关闭${label}，或指定序号如 #KO1默认${label}`)
      kook.update(cfg => { cfg[key] = enabled })
      return e.reply(`KOOK 全局${label}已${enabled ? '开启' : '关闭'}${key === 'autoConnect' ? '，下次启动生效' : ''}`)
    }

    const num = Number(idxStr)
    const cfg = kook.config()
    if (!cfg.bot.length) return e.reply('目前没有配置 KOOK 账号')
    if (!num || num < 1 || num > cfg.bot.length) return e.reply(`序号错误，请输入 1-${cfg.bot.length}`)
    let current = false
    kook.update(data => {
      const item = data.bot[num - 1]
      if (isDefault) delete item[key]
      else item[key] = enabled
      current = effectiveConfig(data, item)[key]
    })
    return e.reply(`KOOK 账号 #${num} 的${label}${isDefault ? '已恢复跟随全局' : `已${enabled ? '开启' : '关闭'}`}，当前生效：${current ? '开' : '关'}${key === 'autoConnect' ? '（下次启动生效）' : ''}`)
  }

  kookOnline (e) { return this.change(e, true) }
  kookOffline (e) { return this.change(e, false) }

  async botList (e) {
    if (!e.isMaster) return false
    const cfg = kook.config()
    if (!cfg.bot.length) return e.reply('目前没有 KOOK 账号，请私聊发送 #KO设置 或在本机 Account.yaml 配置后发送 #KO重连')
    const lines = cfg.bot.map((item, idx) =>
      `${idx + 1}. ${item.name || '未命名'} (${item.uin || '未登录'}) - ${kook.status(item.token)} | 自动连接:${flagText(item.autoConnect, cfg.autoConnect)} 卡片:${flagText(item.sendCard, cfg.sendCard)} 按钮:${flagText(item.sendButton, cfg.sendButton)}`
    )
    const text = `KOOK 账号列表（全局：自动连接=${cfg.autoConnect ? '开' : '关'}，卡片=${cfg.sendCard ? '开' : '关'}，按钮=${cfg.sendButton ? '开' : '关'}）：\n${lines.join('\n')}\n\n共 ${cfg.bot.length} 个账号`
    return sendPrivateList(e, text)
  }

  async change (e, online) {
    if (!e.isMaster) return false
    const { bot } = kook.config()
    if (!bot.length) return e.reply('目前没有 KOOK 账号，请私聊发送 #KO设置 或在本机 Account.yaml 配置')
    const num = /^#KO(?:OK)?(\d+)/i.exec(e.raw_message || e.msg)?.[1]
    const accounts = num ? [bot[Number(num) - 1]] : bot
    if (!accounts[0]) return e.reply(`序号错误，请输入 1-${bot.length}`)
    await Promise.all(accounts.map(i => online ? kook.connect(i.token) : kook.stop(i.token)))
    const latest = kook.config().bot
    return e.reply(accounts.map(i => {
      const item = latest.find(a => a.token === i.token) || i
      return `${bot.indexOf(i) + 1}. ${item.name || '未命名'} (${item.uin || '未登录'}) - ${kook.status(i.token)}`
    }).join('\n'))
  }
}

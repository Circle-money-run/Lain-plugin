import common from '../../../lib/common/common.js'
import { effectiveConfig } from '../lib/config/accounts.js'
import { telegram } from '../adapter/Telegram/index.js'
import { normalizeNetwork, validateToken } from '../adapter/Telegram/protocol.js'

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

export class telegramCfg extends plugin {
  constructor () {
    super({
      name: 'Telegram设置',
      dsc: 'Telegram 适配器设置',
      event: 'message',
      priority: 1,
      rule: [
        {
          reg: /^#TG(?:设置|添加)(.*)$/i,
          fnc: 'tgAdd',
          log: false
        },
        {
          reg: /^#TG删除\s*(\d+)$/i,
          fnc: 'tgDel'
        },
        {
          reg: /^#TG(\d+)?(开启|启用|关闭|禁用|默认)(自动连接|按钮发送)$/i,
          fnc: 'tgToggle'
        },
        {
          reg: /^#TG(强制)?重连$/i,
          fnc: 'tgReconnect'
        },
        {
          reg: /^#TG(\d+)?上线$/i,
          fnc: 'tgOnline'
        },
        {
          reg: /^#TG(\d+)?下线$/i,
          fnc: 'tgOffline'
        },
        {
          reg: /^#TG(?:代理状态|(?:代理|反代)(?!状态).*)$/i,
          fnc: 'network',
          permission: 'master',
          log: false
        },
        {
          reg: /^#TG(?:(状态)?列表|账号)$/i,
          fnc: 'botList'
        }
      ]
    })
  }

  async tgReconnect (e) {
    if (!e.isMaster) return false
    const force = (e.raw_message || e.msg).includes('强制')
    const cfg = telegram.config()
    try { normalizeNetwork(cfg) } catch { return e.reply('Telegram 网络配置无效，请检查本机 Account.yaml') }
    if (!cfg.bot.length) return e.reply('目前没有配置 Telegram 账号')
    await e.reply(`正在${force ? '强制重连全部' : '启动离线/新增'} Telegram 账号...`)
    const { started, failed, skipped, total } = await telegram.reconnect(force)
    if (!started && !failed) return e.reply(`暂无需要重连的 Telegram 账号（在线 ${skipped}/${total}）`)
    return e.reply(`Telegram ${force ? '强制重连' : '重连'}完成：启动 ${started} 个，失败 ${failed} 个${skipped ? `，跳过在线 ${skipped} 个` : ''}`)
  }

  async network (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中管理 Telegram 网络设置')
    const [, command, value] = /^#TG(代理状态|代理|反代)(.*)$/i.exec((e.msg || e.raw_message).trim())
    const cfg = telegram.config()
    if (command === '代理状态') {
      try {
        const settings = normalizeNetwork(cfg)
        const enabled = [
          settings.proxy ? '正向代理' : '',
          settings.reverseProxy ? 'API 反代' : ''
        ].filter(Boolean)
        return e.reply(`Telegram 已配置：${enabled.join('、') || '直连'}，强制重连后生效`)
      } catch {
        return e.reply('Telegram 网络配置无效，请检查本机 Account.yaml')
      }
    }
    const key = command === '代理' ? 'proxy' : 'reverseProxy'
    const address = value.trim()
    try {
      normalizeNetwork({ [key]: address })
      telegram.update(current => { current[key] = address })
    } catch {
      return e.reply('设置失败，请检查地址格式和本机配置文件')
    }
    return e.reply(`Telegram ${command}已${address ? '设置' : '清除'}，发送 #TG强制重连 或重启后生效`)
  }

  async tgAdd (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请私聊机器人执行 #TG设置，或在本机 Account.yaml 配置后发送 #TG重连，勿在群聊发送令牌')
    const token = (e.raw_message || e.msg).replace(/^#TG(?:设置|添加)/i, '').trim()
    if (!token) {
      await e.reply('请发送 Telegram 机器人令牌（格式：<数字>:<密钥>），发送“取消”退出')
      return this.setContext('receiveToken')
    }
    return this.addToken(e, token)
  }

  async receiveToken () {
    this.finish('receiveToken')
    const token = (this.e.raw_message || this.e.msg || '').trim()
    if (!token || token === '取消') return this.reply('已取消添加 Telegram 账号')
    return this.addToken(this.e, token)
  }

  async addToken (e, token) {
    if (!validateToken(token)) return e.reply('Telegram 令牌格式错误，应为 <数字>:<密钥>')
    const existing = telegram.config().bot
    const dupIdx = existing.findIndex(item => item.token === token)
    if (dupIdx !== -1) {
      return e.reply(`该 Telegram 账号已配置（序号 ${dupIdx + 1}），如需上线请发送 #TG${dupIdx + 1}上线`)
    }
    await e.reply('正在验证 Telegram 令牌并尝试连接，请稍候...')
    const ok = await telegram.connect(token)
    if (!ok) {
      await telegram.stop(token)
      return e.reply('Telegram 登录验证失败，未保存配置，请检查令牌及网络/代理')
    }
    const meta = telegram.info(token) || { name: '', uin: '' }
    let index = 0
    telegram.update(cfg => {
      if (cfg.bot.some(item => item.token === token)) return false
      index = cfg.bot.length + 1
      cfg.bot.push({ id: index, name: meta.name, uin: meta.uin, token })
    })
    return e.reply(`Telegram 账号已添加并上线：序号 ${index || existing.length + 1}，${meta.name || 'Telegram'}(${meta.uin || '在线'})`)
  }

  async tgDel (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中删除 Telegram 账号')
    const num = Number(/^#TG删除\s*(\d+)$/i.exec((e.raw_message || e.msg).trim())?.[1])
    const { bot } = telegram.config()
    if (!bot.length) return e.reply('目前没有配置 Telegram 账号')
    if (!num || num < 1 || num > bot.length) return e.reply(`序号错误，请输入 1-${bot.length}，可先发送 #TG账号 查看`)
    const target = bot[num - 1]
    await telegram.stop(target.token)
    telegram.update(cfg => {
      const idx = cfg.bot.findIndex(item => item.token === target.token)
      if (idx === -1) return false
      cfg.bot.splice(idx, 1)
      cfg.bot.forEach((item, i) => { item.id = i + 1 })
    })
    return e.reply(`已下线并删除 Telegram 账号 #${num}：${target.name || '未命名'}(${target.uin || '未登录'})`)
  }

  tgToggle (e) {
    if (!e.isMaster) return false
    const [, idxStr, action, label] = /^#TG(\d+)?(开启|启用|关闭|禁用|默认)(自动连接|按钮发送)$/i.exec((e.raw_message || e.msg).trim())
    const key = label === '按钮发送' ? 'sendButton' : 'autoConnect'
    const isDefault = action === '默认'
    const enabled = /开启|启用/.test(action)

    if (!idxStr) {
      if (isDefault) return e.reply(`全局设置不支持“默认”，请使用 #TG开启${label} / #TG关闭${label}，或指定序号如 #TG1默认${label}`)
      telegram.update(cfg => { cfg[key] = enabled })
      return e.reply(`Telegram 全局${label}已${enabled ? '开启' : '关闭'}${key === 'autoConnect' ? '，下次启动生效' : ''}`)
    }

    const num = Number(idxStr)
    const cfg = telegram.config()
    if (!cfg.bot.length) return e.reply('目前没有配置 Telegram 账号')
    if (!num || num < 1 || num > cfg.bot.length) return e.reply(`序号错误，请输入 1-${cfg.bot.length}`)
    let current = false
    telegram.update(data => {
      const item = data.bot[num - 1]
      if (isDefault) delete item[key]
      else item[key] = enabled
      current = effectiveConfig(data, item)[key]
    })
    return e.reply(`Telegram 账号 #${num} 的${label}${isDefault ? '已恢复跟随全局' : `已${enabled ? '开启' : '关闭'}`}，当前生效：${current ? '开' : '关'}${key === 'autoConnect' ? '（下次启动生效）' : ''}`)
  }

  tgOnline (e) { return this.change(e, true) }
  tgOffline (e) { return this.change(e, false) }

  async botList (e) {
    if (!e.isMaster) return false
    const cfg = telegram.config()
    if (!cfg.bot.length) return e.reply('目前没有 Telegram 账号，请私聊发送 #TG设置 或在本机 Account.yaml 配置后发送 #TG重连')
    const lines = cfg.bot.map((item, idx) =>
      `${idx + 1}. ${item.name || '未命名'} (${item.uin || '未登录'}) - ${telegram.status(item.token)} | 自动连接:${flagText(item.autoConnect, cfg.autoConnect)} 按钮:${flagText(item.sendButton, cfg.sendButton)}`
    )
    const text = `Telegram 账号列表（全局：自动连接=${cfg.autoConnect ? '开' : '关'}，按钮=${cfg.sendButton ? '开' : '关'}）：\n${lines.join('\n')}\n\n共 ${cfg.bot.length} 个账号`
    return sendPrivateList(e, text)
  }

  async change (e, online) {
    if (!e.isMaster) return false
    const { bot } = telegram.config()
    if (!bot.length) return e.reply('目前没有 Telegram 账号，请私聊发送 #TG设置 或在本机 Account.yaml 配置')
    const num = /^#TG(\d+)/i.exec(e.raw_message || e.msg)?.[1]
    const list = num ? [bot[Number(num) - 1]] : bot
    if (!list[0]) return e.reply(`序号错误，请输入 1-${bot.length}`)
    await Promise.all(list.map(item => online ? telegram.connect(item.token) : telegram.stop(item.token)))
    const latest = telegram.config().bot
    return e.reply(list.map(item => {
      const current = latest.find(a => a.token === item.token) || item
      return `${bot.indexOf(item) + 1}. ${current.name || '未命名'} (${current.uin || '未登录'}) - ${telegram.status(item.token)}`
    }).join('\n'))
  }
}

import common from '../../../lib/common/common.js'
import { icqqManager } from '../adapter/ICQQ/index.js'
import { parseAccountSpec, validateUrl } from '../adapter/ICQQ/store.js'

const isPrivateMaster = e => e.isMaster && !e.group_id && !e.guild_id && !e.isGroup && (e.isPrivate || e.message_type === 'private')
const flagText = (val, fallback) => val == null ? `跟随全局(${fallback ? '开' : '关'})` : val ? '开' : '关'
const platformLabel = { 1: '手机', 2: '平板', 3: '手表', 4: 'MacOS', 5: 'iPad', 6: 'aPad' }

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

function findAccount (accounts, target) {
  const raw = String(target ?? '').trim()
  if (!raw) return null
  const byUin = accounts.findIndex(item => item.uin === raw)
  if (byUin !== -1) return { index: byUin, item: accounts[byUin] }
  const idx = Number(raw) - 1
  if (Number.isInteger(idx) && idx >= 0 && idx < accounts.length) return { index: idx, item: accounts[idx] }
  return null
}

export class icqqCfg extends plugin {
  constructor () {
    super({
      name: 'ICQQ设置',
      dsc: '独立 ICQQ 适配器设置',
      event: 'message',
      priority: 1,
      rule: [
        {
          reg: /^#ICQQ(?:设置|添加)(.*)$/i,
          fnc: 'icqqAdd',
          log: false
        },
        {
          reg: /^#ICQQ删除\s*(\d+)$/i,
          fnc: 'icqqDel'
        },
        {
          reg: /^#ICQQ签名(.*)$/i,
          fnc: 'icqqSign',
          log: false
        },
        {
          reg: /^#ICQQ(?:更新|刷新)?白名单$/i,
          fnc: 'icqqWhitelist'
        },
        {
          reg: /^#ICQQ验证\s*(\d+)\s+(.+)$/i,
          fnc: 'icqqVerify'
        },
        {
          reg: /^#ICQQ(\d+)?(开启|启用|关闭|禁用|默认)自动连接$/i,
          fnc: 'icqqToggle'
        },
        {
          reg: /^#ICQQ(强制)?重连$/i,
          fnc: 'icqqReconnect'
        },
        {
          reg: /^#ICQQ(\d+)?上线(?:\s*(\d+))?$/i,
          fnc: 'icqqOnline'
        },
        {
          reg: /^#ICQQ(\d+)?下线(?:\s*(\d+))?$/i,
          fnc: 'icqqOffline'
        },
        {
          reg: /^#ICQQ(?:(状态)?列表|账号)$/i,
          fnc: 'botList'
        }
      ]
    })
  }

  async icqqAdd (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请私聊机器人执行 #ICQQ设置，或在本机 ICQQ.yaml 配置后发送 #ICQQ重连，勿在群聊发送密码')
    const spec = (e.raw_message || e.msg).replace(/^#ICQQ(?:设置|添加)/i, '').trim()
    if (!spec) {
      await e.reply('请按格式发送账号信息：QQ号:密码(留空扫码):设备(1手机/2平板/3手表):版本号:独立签名地址（后两项可省略），发送“取消”退出')
      return this.setContext('receiveAccount')
    }
    return this.addSpec(e, spec)
  }

  async receiveAccount () {
    this.finish('receiveAccount')
    const spec = (this.e.raw_message || this.e.msg || '').trim()
    if (!spec || spec === '取消') return this.reply('已取消添加 ICQQ 账号')
    return this.addSpec(this.e, spec)
  }

  async addSpec (e, spec) {
    let parsed
    try {
      parsed = parseAccountSpec(spec)
      validateUrl(parsed.sign_api_addr, 'ICQQ 独立签名地址')
    } catch (err) {
      return e.reply(err.message)
    }

    const existing = icqqManager.config().accounts
    const dupIdx = existing.findIndex(item => item.uin === parsed.uin)
    if (dupIdx !== -1) {
      return e.reply(`ICQQ 账号 ${parsed.uin} 已配置（序号 ${dupIdx + 1}），如需上线请发送 #ICQQ上线 ${parsed.uin}`)
    }
    if (!icqqManager.hasPackage()) {
      return e.reply('尚未在 plugins/Lain-plugin 目录独立安装 @icqqjs/icqq（不复用本体 icqq），请先按 docs/ICQQ.md 完成安装')
    }

    await e.reply(`正在登录 ICQQ 账号 ${parsed.uin}（${platformLabel[parsed.platform] || parsed.platform}），请按提示完成验证...`)
    const ok = await icqqManager.connect(parsed, { send: msg => e.reply(msg) })
    if (!ok) {
      await icqqManager.stop(parsed.uin)
      return e.reply(`ICQQ 账号 ${parsed.uin} 登录失败，未写入配置`)
    }
    icqqManager.update(cfg => {
      if (cfg.accounts.some(item => item.uin === parsed.uin)) return false
      cfg.accounts.push(parsed)
    })
    const meta = icqqManager.info(parsed.uin)
    return e.reply(`ICQQ 账号已添加并上线：${meta?.nickname || parsed.uin}(${parsed.uin})`)
  }

  async icqqDel (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中删除 ICQQ 账号')
    const raw = /^#ICQQ删除\s*(\d+)$/i.exec((e.raw_message || e.msg).trim())?.[1]
    const { accounts } = icqqManager.config()
    if (!accounts.length) return e.reply('目前没有配置 ICQQ 账号')
    const hit = findAccount(accounts, raw)
    if (!hit) return e.reply(`未找到账号或序号：${raw}，请先发送 #ICQQ账号 查看`)
    await icqqManager.stop(hit.item.uin)
    icqqManager.update(cfg => {
      const idx = cfg.accounts.findIndex(item => item.uin === hit.item.uin)
      if (idx === -1) return false
      cfg.accounts.splice(idx, 1)
    })
    return e.reply(`已下线并删除 ICQQ 账号：${hit.item.uin}`)
  }

  async icqqSign (e) {
    if (!e.isMaster) return false
    if (!isPrivateMaster(e)) return e.reply('请在主人私聊中配置 ICQQ 签名地址')
    const addr = (e.raw_message || e.msg).replace(/^#ICQQ签名/i, '').trim()
    try {
      validateUrl(addr, 'ICQQ 全局签名地址')
      icqqManager.update(cfg => { cfg.sign_api_addr = addr })
    } catch (err) {
      return e.reply(err.message)
    }
    return e.reply(`ICQQ 全局签名地址已${addr ? '设置' : '清除'}，发送 #ICQQ强制重连 或重启后生效`)
  }

  async icqqWhitelist (e) {
    if (!e.isMaster) return false
    const lines = await icqqManager.refreshWhitelist()
    return e.reply(lines.join('\n'))
  }

  icqqVerify (e) {
    if (!e.isMaster) return false
    const [, uin, text] = /^#ICQQ验证\s*(\d+)\s+(.+)$/i.exec((e.raw_message || e.msg).trim())
    const handled = icqqManager.submitVerify(uin, text)
    return e.reply(handled ? `已提交 ICQQ 账号 ${uin} 的验证响应` : `账号 ${uin} 当前没有待处理的验证请求`)
  }

  icqqToggle (e) {
    if (!e.isMaster) return false
    const [, idxStr, action] = /^#ICQQ(\d+)?(开启|启用|关闭|禁用|默认)自动连接$/i.exec((e.raw_message || e.msg).trim())
    const isDefault = action === '默认'
    const enabled = /开启|启用/.test(action)
    if (!idxStr) {
      if (isDefault) return e.reply('全局设置不支持“默认”，请使用 #ICQQ开启自动连接 / #ICQQ关闭自动连接')
      icqqManager.update(cfg => { cfg.autoConnect = enabled })
      return e.reply(`ICQQ 全局自动连接已${enabled ? '开启' : '关闭'}，下次启动生效`)
    }
    const cfg = icqqManager.config()
    const hit = findAccount(cfg.accounts, idxStr)
    if (!hit) return e.reply(`未找到账号或序号：${idxStr}`)
    let current = false
    icqqManager.update(data => {
      const target = data.accounts.find(i => i.uin === hit.item.uin)
      if (!target) return false
      if (isDefault) delete target.autoConnect
      else target.autoConnect = enabled
      current = target.autoConnect ?? data.autoConnect
    })
    return e.reply(`ICQQ 账号 ${hit.item.uin} 的自动连接${isDefault ? '已恢复跟随全局' : `已${enabled ? '开启' : '关闭'}`}，当前生效：${current ? '开' : '关'}（下次启动生效）`)
  }

  async icqqReconnect (e) {
    if (!e.isMaster) return false
    const force = (e.raw_message || e.msg).includes('强制')
    const cfg = icqqManager.config()
    if (!cfg.accounts.length) return e.reply('目前没有配置 ICQQ 账号')
    if (!icqqManager.hasPackage()) return e.reply('尚未在 plugins/Lain-plugin 目录独立安装 @icqqjs/icqq，详见 docs/ICQQ.md')
    await e.reply(`正在${force ? '强制重连全部' : '启动离线/新增'} ICQQ 账号...`)
    const { started, failed, skipped, total } = await icqqManager.reconnect(force, { send: msg => e.reply(msg) })
    if (!started && !failed) return e.reply(`暂无需要重连的 ICQQ 账号（在线 ${skipped}/${total}）`)
    return e.reply(`ICQQ ${force ? '强制重连' : '重连'}完成：启动 ${started} 个，失败 ${failed} 个${skipped ? `，跳过在线 ${skipped} 个` : ''}`)
  }

  icqqOnline (e) { return this.change(e, true) }
  icqqOffline (e) { return this.change(e, false) }

  async change (e, online) {
    if (!e.isMaster) return false
    const { accounts } = icqqManager.config()
    if (!accounts.length) return e.reply('目前没有配置 ICQQ 账号，请私聊发送 #ICQQ设置 或编辑本机 ICQQ.yaml')
    const match = /^#ICQQ(\d+)?(?:上线|下线)(?:\s*(\d+))?$/i.exec((e.raw_message || e.msg).trim())
    const targetRaw = match?.[1] || match?.[2]
    let targets = accounts
    if (targetRaw) {
      const hit = findAccount(accounts, targetRaw)
      if (!hit) return e.reply(`未找到账号或序号：${targetRaw}`)
      targets = [hit.item]
    }
    if (online && !icqqManager.hasPackage()) {
      return e.reply('尚未在 plugins/Lain-plugin 目录独立安装 @icqqjs/icqq，详见 docs/ICQQ.md')
    }
    await Promise.all(targets.map(item => online ? icqqManager.connect(item, { send: msg => e.reply(msg) }) : icqqManager.stop(item.uin)))
    return e.reply(targets.map(item => `${item.uin} - ${icqqManager.status(item.uin)}`).join('\n'))
  }

  async botList (e) {
    if (!e.isMaster) return false
    const cfg = icqqManager.config()
    if (!cfg.accounts.length) return e.reply('目前没有配置 ICQQ 账号，请私聊发送 #ICQQ设置 或在本机 ICQQ.yaml 配置后发送 #ICQQ重连')
    const lines = cfg.accounts.map((item, idx) => {
      const meta = icqqManager.info(item.uin)
      const plat = platformLabel[item.platform] || item.platform
      const ver = meta?.ver || item.ver || '默认'
      return `${idx + 1}. ${meta?.nickname || item.uin} (${item.uin}) - ${icqqManager.status(item.uin)} | ${plat}/${ver} | ${item.password ? '密码' : '扫码'} | 自动连接:${flagText(item.autoConnect, cfg.autoConnect)}`
    })
    const pkgTip = icqqManager.hasPackage() ? '已安装独立包' : '未安装独立 @icqqjs/icqq'
    const text = `ICQQ 账号列表（${pkgTip}，全局自动连接=${cfg.autoConnect ? '开' : '关'}，全局签名=${cfg.sign_api_addr ? '已配置' : '未配置'}）：\n${lines.join('\n')}\n\n共 ${cfg.accounts.length} 个账号`
    return sendPrivateList(e, text)
  }
}

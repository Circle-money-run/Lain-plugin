// 机器人适配器
import YAML from '../model/YamlHandler.js'
import common from '../../../lib/common/common.js'
import Cfg from '../lib/config/config.js'
import { modeFor } from '../adapter/QQBot/markdown.js'
import { forwardMethods, forwardMethodLabel, parseForwardMethod, qqOtherSettings } from '../adapter/QQBot/forwardSettings.js'

const smallCommand = /^#QQ(?:群|Bot|频道)小按钮\s*(?:(\d+)\s*[:：]\s*)?(开|关|默认)\s*$/i
const modeCommand = /^#QQ(?:群|Bot|频道)(?:MD|markdown)\s*(?:(\d+)\s*[:：]\s*)?(auto|raw|template|legacy|[0-4])\s*$/i
const templateCommand = /^#QQ(?:群|Bot|频道)设置(?:MD|markdown)\s*(?:(\d+)\s*[:：]\s*)?(\d{9}_\d{10})\s*$/i
const forwardCommand = /^#QQ(?:群|Bot|频道)(?:设置)?合并转发(.*)$/i
const forwardChoicesText = forwardMethods.map(([key, label]) => `${key}(${label})`).join(' / ')

function markdownMode (markdown = {}) {
  return modeFor(markdown, [], {}) ?? `type ${markdown.type ?? 0}`
}

// Webhook 模式的默认配置值
const DEFAULT_WEBHOOK_PORT = 8080; // 默认 webhook 端口
const DEFAULT_WEBHOOK_PATH = '/qqbot/webhook'; // 选择一个合适的默认路径

export class adapter extends plugin {
  constructor () {
    super({
      name: 'Bot配置',
      dsc: 'QQ频道、QQ群Bot基本配置 (支持websocket/webhook)', // 更新描述
      event: 'message',
      priority: 1,
      rule: [
        {
          reg: forwardCommand,
          fnc: 'forward',
          permission: 'master'
        },
        {
          reg: /^#QQ(群|Bot|频道)设置(QQ图床|前缀|防倒卖(群号)?).+/i,
          fnc: 'other',
          permission: 'master'
        },
        {
          // 更新正则表达式以可能捕获 mode, port, path
          reg: /^#QQ(群|Bot|频道)?设置(?!MD|markdown).+/i,
          fnc: 'bot',
          permission: 'master'
        },
        {
          reg: /^#QQ(群|Bot|频道)账号$/i,
          fnc: 'account',
          permission: 'master'
        },
        {
          reg: /^#QQ(群|Bot|频道)设置(MD|markdown).+/i,
          fnc: 'markdown',
          permission: 'master'
        },
        {
          reg: smallCommand,
          fnc: 'smallButton',
          permission: 'master'
        },
        {
          reg: modeCommand,
          fnc: 'type',
          permission: 'master'
        },
      ]
    })
  }

  /** bot相关配置 */
  async bot () {
    // 默认结构，现在包含 mode, port, path
    let config = {
      model: 0,        // 0: 同时接群和频道, 1: 仅频道, 2: 仅群聊
      appid: '',
      token: '',
      sandbox: false,  // 是否沙箱环境
      allMsg: false,   // 是否接收全量消息
      removeAt: false, // 是否移除@消息（来自SDK文档的默认值，如果需要可以配置）
      secret: '',      // 机器人密钥
      mode: 'websocket', // 默认连接模式
      port: DEFAULT_WEBHOOK_PORT, // 默认 webhook 端口
      path: DEFAULT_WEBHOOK_PATH, // 默认 webhook 路径
      newapi: true,
      intents: [],
      // --- 其他设置 ---
      markdown: {
        id: '',
        type: 0,
        text: 'text_start',
        img_dec: 'img_dec',
        img_url: 'img_url'
      },
      other: {
        Prefix: true,
        forwardMethod: 'compat',
        QQ: '',
        Tips: false,
        'Tips-GroupId': ''
      }
    }

    const msgText = this.e.msg.replace(/^#QQ(群|Bot|频道)?设置/i, '').trim()
    const msg = msgText.replace(/：/g, ':').split(':')
    const cfg = new YAML(lain._pathCfg + '/token.yaml')
    if (msg.length < 4 || !/^[01]$/.test(msg[0]) || !/^[01]$/.test(msg[1]) || !/^\d+$/.test(msg[2])) {
      return this.reply('格式错误，沙盒与公私域应为 0 或 1，AppID 应为完整的纯数字 ID', true)
    }
    const appid = msg[2]

    if (msg.length === 4 && msg[3].toLowerCase() === 'webhook') {
      return this.reply('请提供 AppSecret 后再选择 webhook 模式', true)
    }

    /** 检查配置是否已存在 (删除操作) */
    if (cfg.value('token', appid)) {
      cfg.delVal('token', appid)
      // 强调重启的重要性
      return await this.reply(`已删除 AppID: ${appid} 的配置。\n请【重启】Miao-Yunzai 使配置完全移除！`, true, { at: true })
    }

    /** 添加/配置 Bot */
    config.sandbox = msg[0] == 1
    config.allMsg = msg[1] == 1
    config.appid = appid
    if (msg.length === 4 || msg[4]?.toLowerCase() === 'webhook') msg.splice(3, 0, '')
    config.secret = msg[4]?.trim()
    if (!config.secret) return this.reply('请在本地 token.yaml 中配置 AppSecret', true)

    // 决定模式 (频道/群聊/两者)
    if (/#QQ频道设置/i.test(this.e.msg)) {
      config.model = 1
    } else if (/#QQ群设置/i.test(this.e.msg)) {
      config.model = 2
    } else { // #QQBot设置 或 #QQ设置
      config.model = 0
    }

    const mode = msg[5]?.toLowerCase() || 'websocket'
    if (mode === 'webhook') {
      config.mode = mode
      if (msg[6]) config.port = Number(msg[6])
      if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
        return this.reply('Webhook 端口无效', true)
      }
      if (msg[7]) config.path = '/' + msg[7].trim().replace(/^\/+/, '')
      if (!/^\/[^?#\s]+$/.test(config.path)) return this.reply('Webhook 路径无效', true)
    } else if (mode !== 'websocket') {
      return this.reply('连接模式应为 websocket 或 webhook', true)
    }
    cfg.addVal('token', { [config.appid]: config }, 'object')
    const scene = ['群聊和频道', '频道', '群聊'][config.model]
    await this.reply(`已添加 ${config.appid}（${scene}，${mode}）。请重启或发送 #Lain重连QQBot 启用。`, true)
    return true
  }

  /** QQ群、频道Bot账号列表 */
  async account () {
    let list = []

    let tokenData = Cfg.getToken() // 假设这会返回 yaml 文件中整个 'token' 对象
    let tokens = tokenData ? Object.values(tokenData) : [];

    if (!tokens.length) return await this.reply('当前还没有绑定过账号~', true, { at: true })

    tokens.forEach(i => {
      // 为缺少这些字段的旧配置提供默认值（向后兼容性）
      const mode = i.mode || 'websocket'; // 默认为 websocket
      const port = i.port || DEFAULT_WEBHOOK_PORT; // 默认端口
      const path = i.path || DEFAULT_WEBHOOK_PATH; // 默认路径

      let prefix = '';
      switch (Number(i.model)) {
        case 0: prefix = '全量'; break;
        case 1: prefix = 'QQ频道'; break;
        case 2: prefix = 'QQ群'; break;
        default: prefix = '未指定模式'; break;
      }

      // 基本信息，隐藏 token 和 secret
      let baseInfo = `${prefix}-${i.sandbox ? 1 : 0}:${i.allMsg ? 1 : 0}:${i.appid}:<token隐藏>:${i.secret ? '<secret隐藏>' : '<无secret>'}`

      // 添加连接模式详情
      if (mode === 'webhook') {
          baseInfo += ` (Webhook: 监听端口 ${port}，路径 ${path})`
      } else {
          baseInfo += ` (Websocket)`
      }
      list.push(`${baseInfo}，Markdown 模式: ${markdownMode(i.markdown ?? {})}，小按钮: ${i.smallbtn == null ? '跟随全局' : i.smallbtn ? '开' : '关'}，合并转发: ${forwardMethodLabel(i.other?.forwardMethod)}`)

    })

    const text = `QQ群、频道账号列表：\n${list.join('\n')}\n\n共 ${list.length} 个账号`
    const e = this.e
    try {
      if (e.isPrivate && !e.isGroup) {
        // 使用原私聊会话，避免宿主在发送失败时转发给其他主人。
        if (e.replyNew) await e.replyNew(text)
        else await this.reply(text)
        return true
      }
      // 宿主好友接口会将 ID 转为 Number，不能转换 OpenID 或丢失精度。
      if (e.isGroup && e.self_id && /^[1-9]\d*$/.test(e.user_id) && Number.isSafeInteger(Number(e.user_id))) {
        if (await common.relpyPrivate(e.user_id, text, e.self_id)) return true
      }
    } catch {
      // 不回显发送异常或账号信息。
    }
    await this.reply('私聊发送失败，请直接私聊机器人查看。')
    return true
  }

  async markdown () {
    const match = this.e.msg.match(templateCommand)
    if (!match) return this.reply('格式错误，请使用 #QQBot设置MD [AppID:]模板ID（9位数字_10位数字）', true)
    return this.updateAccount(match, 'template')
  }

  async type () {
    const match = this.e.msg.match(modeCommand)
    if (!match) return this.reply('请使用 #QQBotMD [AppID:]模式（auto、raw、template、legacy 或 0-4）', true)
    return this.updateAccount(match, 'mode')
  }

  async smallButton () {
    const match = this.e.msg.match(smallCommand)
    if (!match) return this.reply('请使用 #QQBot小按钮 [AppID:]开/关/默认', true)
    return this.updateAccount(match, 'smallbtn')
  }

  resolveAccountId (appid) {
    if (appid) return String(appid).trim()
    if (this.e?.adapter === 'QQBot') return String(this.e.self_id || '').trim()
    if (this.e?.adapter === 'QQGuild') return String(this.e.self_id || '').replace(/^qg_/, '').trim()
    return ''
  }

  async forward () {
    const raw = (this.e.msg.match(forwardCommand)?.[1] || '').replace(/：/g, ':').trim()
    let appid = ''
    let value = ''
    if (raw) {
      const colon = raw.indexOf(':')
      if (colon >= 0) {
        appid = raw.slice(0, colon).trim()
        value = raw.slice(colon + 1).trim()
      } else {
        const parts = raw.split(/\s+/).filter(Boolean)
        if (parts.length === 1) {
          if (/^\d+$/.test(parts[0])) appid = parts[0]
          else value = parts[0]
        } else if (parts.length === 2 && /^\d+$/.test(parts[0])) {
          ;[appid, value] = parts
        } else {
          return this.reply(`格式错误，请使用 #QQBot合并转发 [AppID:]<模式>\n可选：${forwardChoicesText}`, true)
        }
      }
    }

    appid = this.resolveAccountId(appid)
    if (!/^\d+$/.test(appid)) {
      return this.reply(`请在参数前指定 AppID，例如 #QQBot合并转发 AppID:image\n可选：${forwardChoicesText}`, true)
    }

    const cfg = new YAML(lain._pathCfg + '/token.yaml')
    const tokens = cfg.get('token')
    if (!tokens) return this.reply('无法加载 token 配置文件。', true)
    if (!Object.hasOwn(tokens, appid) || !tokens[appid]) {
      return this.reply(`不存在 AppID 为 ${appid} 的 Bot 配置!`, true)
    }

    if (!value) {
      const current = forwardMethodLabel(tokens[appid].other?.forwardMethod)
      return this.reply(`AppID ${appid} 当前合并转发：${current}\n切换示例：#QQBot合并转发 image（支持：${forwardChoicesText}，也可直接写 旧版/逐条/合并/长图/链接/卡片）`, true, { at: true })
    }

    const method = parseForwardMethod(value)
    if (!method) {
      return this.reply(`未知的合并转发方式「${value}」\n可选：${forwardChoicesText}（也支持 旧版/逐条/合并/长图/链接/卡片）`, true)
    }

    const nextOther = { ...tokens[appid].other, forwardMethod: method }
    tokens[appid] = { ...tokens[appid], other: nextOther }
    cfg.set('token', tokens)

    for (const id of [appid, `qg_${appid}`]) {
      const bot = globalThis.Bot?.[id]
      if (['QQBot', 'QQGuild'].includes(bot?.adapter) && bot.config) {
        bot.config.other = qqOtherSettings(nextOther)
      }
    }

    return this.reply(`AppID ${appid} 的合并转发已设置为：${forwardMethodLabel(method)}（立即生效）`, true, { at: true })
  }

  async updateAccount ([, appid, value], setting) {
    if (!appid && this.e.adapter === 'QQBot') appid = this.e.self_id
    if (!/^\d+$/.test(appid)) return this.reply('请在参数前指定 AppID，例如 AppID:参数', true)

    const cfg = new YAML(lain._pathCfg + '/token.yaml')
    const tokens = cfg.get('token')
    if (!tokens) return this.reply('无法加载 token 配置文件。', true)
    if (!Object.hasOwn(tokens, appid) || !tokens[appid]) {
      return this.reply(`不存在 AppID 为 ${appid} 的 Bot 配置!`, true)
    }

    if (setting === 'smallbtn') {
      const account = tokens[appid]
      if (value === '默认') delete account.smallbtn
      else account.smallbtn = value === '开'
      cfg.set('token', tokens)
      const enabled = account.smallbtn ?? (cfg.get('smallbtn') === true)
      const mode = value === '默认' ? '已恢复默认（跟随全局）' : '已设置'
      return this.reply(`AppID ${appid} 的小按钮${mode}，当前: ${enabled ? '开' : '关'}`, true, { at: true })
    }

    const setTemplate = setting === 'template'
    const markdown = { ...tokens[appid].markdown }
    if (setTemplate) {
      markdown.id = value
      // 仅旧数字配置沿用设置模板后自动启用类型 1 的行为。
      if (!modeFor(markdown, [], {}) && markdown.type == 0) markdown.type = 1
    } else if (/^[0-4]$/.test(value)) {
      markdown.type = Number(value)
      delete markdown.mode
    } else {
      markdown.mode = value.toLowerCase()
    }
    tokens[appid] = { ...tokens[appid], markdown }
    cfg.set('token', tokens)
    const action = setTemplate ? '模板 ID 已更新' : '模式已更新'
    return this.reply(`AppID ${appid} 的 Markdown ${action}，当前模式: ${markdownMode(markdown)}`, true, { at: true })
  }

  /** 其他设置 (无需为 webhook 支持做更改) */
  async other () {
    // ... (保持现有逻辑，但优化解析和健壮性)
    // 使用正则表达式匹配设置类型和后面的值
    const match = this.e.msg.match(/^#QQ(?:群|Bot|频道)设置(QQ图床|前缀|防倒卖(?:群号)?)(.*)/i);
    if (!match) return await this.reply('无法识别的设置命令格式!', true);

    const settingType = match[1]; // 例如 "QQ图床", "前缀", "防倒卖群号"
    const rawValuePart = match[2].replace(/：/g, ':').trim(); // 类型之后的部分，冒号标准化
    const parts = rawValuePart.split(':'); // 按冒号分割

    const cfg = new YAML(lain._pathCfg + '/token.yaml');
    let val = cfg.get('token');
    if (!val) return await this.reply('无法加载 token 配置文件。', true);

    let self_id = '';      // 目标 Bot AppID
    let valueToSet = '';   // 要设置的值

    // 解析 AppID 和 值
    if (parts.length === 1) { // 格式: #QQ...设置<类型> <值>
        if (this.e?.adapter !== 'QQBot') {
            // 在其他适配器环境，必须指定 AppID
            return await this.reply(`格式错误! 在非QQBot适配器环境下修改配置需要指定AppID: #QQ...设置${settingType} <appid>:<value>`, true);
        }
        // 如果是 QQBot 适配器环境，默认是当前 Bot
        self_id = this.e.self_id;
        valueToSet = parts[0];
        if (!valueToSet) return await this.reply(`格式错误! 未提供要设置的值。`, true);
    } else if (parts.length === 2) { // 格式: #QQ...设置<类型> <appid>:<值>
        self_id = parts[0];
        valueToSet = parts[1];
        if (!self_id || !valueToSet) return await this.reply(`格式错误! AppID 和 值 不能为空。`, true);
         // 简单验证 appid 格式
        if (!/^\d+$/.test(self_id)) {
            return await this.reply('AppID 格式错误，请完整复制开放平台的纯数字 AppID', true);
        }
    } else {
        // 理论上 split(':') 至少产生一个元素，但以防万一
        return await this.reply(`格式错误! 请使用 #QQ...设置${settingType} [appid:]<value>`, true, { at: true });
    }

    // 验证 AppID 是否存在于配置中
    if (!val[self_id]) {
        return await this.reply(`不存在 AppID 为 ${self_id} 的 Bot 配置!`, true, { at: true });
    }

    // 确保 'other' 对象存在
    if (!val[self_id].other) {
        val[self_id].other = {};
    }

    // 应用设置
    let successMsg = `Bot(${self_id}) 配置项 [${settingType}] `;
    try {
        if (settingType.includes('图床')) {
            const qqNum = Number(valueToSet);
            if (isNaN(qqNum) || qqNum <= 10000) return await this.reply('QQ图床设置的QQ号无效 (应为大于10000的数字)!', true);
            val[self_id].other.QQ = qqNum;
            successMsg += `修改为: ${qqNum}`;
        } else if (settingType.includes('前缀')) {
            // 判断开启/关闭，更灵活的方式
            const prefixEnabled = ['开启', 'true', '1', 'on', 'yes'].includes(valueToSet.toLowerCase());
            val[self_id].other.Prefix = prefixEnabled;
            successMsg += `修改为: ${prefixEnabled ? '开启' : '关闭'}`;
        } else if (settingType.includes('防倒卖群号')) { // 这个对应的是配置中的 'Tips-GroupId'
             // 值可以是数字或字符串
             val[self_id].other['Tips-GroupId'] = valueToSet;
             successMsg += `(Tips-GroupId) 修改为: ${valueToSet}`;
        } else if (settingType.includes('防倒卖')) { // 这个对应配置中的 'Tips'，即提示内容
             // 值可以是数字(可能代表开关?)或字符串
             val[self_id].other.Tips = valueToSet;
             successMsg += `(Tips 内容/开关) 修改为: ${valueToSet}`;
        } else {
            // 理论上正则匹配后不会到这里
            return await this.reply('无法识别的设置项类型!', true);
        }

        /** 保存配置 */
        cfg.set('token', val);
        await this.reply(successMsg + ' 成功~', true, { at: true });
    } catch (error) {
        logger.error(`[Bot配置] 修改 other 配置失败 (AppID: ${self_id}): ${error}`);
        await this.reply(`修改配置时发生内部错误: ${error.message}`, true);
    }
    return true;
  }
}

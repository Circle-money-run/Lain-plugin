// 机器人适配器
import YAML from '../model/YamlHandler.js'
import common from '../lib/common/common.js'
import Cfg from '../lib/config/config.js'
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
          reg: /^#QQ(群|Bot|频道)(MD|markdown) ?(\d+:)?[01234]{1}$/i,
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
      newapi: false,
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
    // 允许主人在私聊中查看
    // if (this.e.isGroup) return await this.reply('请私聊查看', true, { at: true })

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
      list.push(baseInfo);

    })

    // 之前的详细 YAML 输出方式对调试有用，但信息太长
    /*
    tokens.forEach(i => {
      list.push(`
${i.appid}:
  model: ${i.model ?? 'N/A'} # 模式
  appid: ${i.appid ?? 'N/A'}
  sandbox: ${i.sandbox ?? false} # 沙箱
  allMsg: ${i.allMsg ?? false} # 全量消息
  token: ${i.token ? '***' : '未设置'} # 隐藏Token
  secret: ${i.secret ? '***' : '未设置'} # 隐藏Secret
  # --- 连接配置 ---
  mode: ${i.mode || 'websocket'} # 连接模式
  port: ${i.port || DEFAULT_WEBHOOK_PORT} # Webhook端口 (如果适用)
  path: ${i.path || DEFAULT_WEBHOOK_PATH} # Webhook路径 (如果适用)
  # --- Markdown ---
  markdown:
    id: ${i.markdown?.id ?? '未设置'} # 模板ID
    type: ${i.markdown?.type ?? 0} # 模板类型
  # --- 其他 ---
  other:
    Prefix: ${i.other?.Prefix ?? true} # 命令前缀
    QQ: ${i.other?.QQ ?? '未设置'} # QQ图床用QQ号
    Tips: ${i.other?.Tips ?? false} # 防倒卖提示内容
    Tips-GroupId: ${i.other ? i.other['Tips-GroupId'] ?? '未设置' : '未设置'} # 防倒卖提示群号`)
    })
    */

    // 使用私聊发送，避免刷屏
    return await common.relpyPrivate(this.e.user_id, `QQ群、频道账号列表：\n${list.join('\n')}\n\n共 ${list.length} 个账号`)
    // 如果你更希望在当前聊天窗口回复，可以使用下面这行
    // return await this.reply(`QQ群、频道账号列表：\n${list.join('\n')}\n\n共 ${list.length} 个账号`);
  }

  /** 设置模板ID (无需为 webhook 支持做更改) */
  async markdown () {
    // ... (保持现有逻辑，但添加一些健壮性检查)
    if (!/\d{9}_\d{10}/.test(this.e.msg) && !/:\d{9}_\d{10}/.test(this.e.msg)) {
       // 同时检查 `appid:markdownid` 的格式
       // 简单的检查，更精确的需要拆分后判断
       if (!this.e.msg.includes(':')) {
            return await this.reply('Markdown ID 格式错误。应为 纯数字ID 或 appid:纯数字ID', true);
       }
    }
    // 进一步处理 msg (下面的代码已包含)

    let msg = this.e.msg.replace(/^#QQ(群|Bot|频道)设置(MD|markdown)/i, '').replace(/：/g, ':').trim().split(':')
    const cfg = new YAML(lain._pathCfg + '/token.yaml')
    let val = cfg.get('token')
    if (!val) return await this.reply('无法加载 token 配置文件。', true);

    let target_appid = '';
    let markdown_id = '';

    // 解析命令参数
    if (msg.length === 1) { // 格式: #QQ...设置MD <markdown_id>
        if (this.e?.adapter !== 'QQBot') return await this.reply('在非QQBot适配器环境下设置当前Bot的MD模板需要指定AppID: #QQ...设置MD <appid>:<markdown_id>', true);
        target_appid = this.e.self_id;
        markdown_id = msg[0];
    } else if (msg.length === 2) { // 格式: #QQ...设置MD <appid>:<markdown_id>
        target_appid = msg[0];
        markdown_id = msg[1];
        // 验证 markdown_id 格式 (简单示例)
        if (!/^\d{9}_\d{10}$/.test(markdown_id)) {
             return await this.reply('Markdown ID 格式错误，应为 9位数字_10位数字', true);
        }
    } else {
        return await this.reply('格式错误! 请使用 #QQ...设置MD [appid:]<markdown_id>', true, { at: true })
    }

    // 检查目标 AppID 是否存在
    if (!val[target_appid]) {
        return await this.reply(`不存在 AppID 为 ${target_appid} 的 Bot 配置!`, true, { at: true })
    }
    // 确保 markdown 对象存在
    if (!val[target_appid].markdown) {
        val[target_appid].markdown = {};
    }

    // 设置 Markdown ID
    val[target_appid].markdown.id = markdown_id;
    // 如果当前类型为 0 (未设置或禁用)，在设置 ID 时自动设为类型 1 (普通文本模板)
    if (val[target_appid].markdown.type == 0) {
        val[target_appid].markdown.type = 1;
    }

    /** 保存配置 */
    cfg.set('token', val)

    return await this.reply(`AppID ${target_appid} 的 Markdown 模板 ID 修改成功~ (当前类型: ${val[target_appid].markdown.type})`, true, { at: true })
  }

  /** 切换模板类型 (无需为 webhook 支持做更改) */
  async type () {
    // ... (保持现有逻辑，但添加一些健壮性检查)
    let msg = this.e.msg.replace(/^#QQ(群|Bot|频道)(MD|markdown)/i, '').replace(/：/g, ':').trim().split(':')
    const cfg = new YAML(lain._pathCfg + '/token.yaml')
    let val = cfg.get('token')
    if (!val) return await this.reply('无法加载 token 配置文件。', true);

    let target_appid = '';
    let md_type_str = '';

    // 解析命令参数
    if (msg.length == 1) { // 格式: #QQ...MD <type>
        if (this.e?.adapter !== 'QQBot') return await this.reply('在非QQBot适配器环境下设置当前Bot的MD类型需要指定AppID: #QQ...MD <appid>:<type>', true);
        target_appid = this.e.self_id;
        md_type_str = msg[0];
    } else if (msg.length == 2) { // 格式: #QQ...MD <appid>:<type>
        target_appid = msg[0];
        md_type_str = msg[1];
    } else {
        return await this.reply('格式错误! 请使用 #QQ...MD [appid:]<type (0-4)>', true, { at: true })
    }

    // 验证类型值
    const md_type = Number(md_type_str);
    if (isNaN(md_type) || md_type < 0 || md_type > 4) {
       return await this.reply('Markdown 类型错误，请输入 0 到 4 之间的数字。\n0: 关闭, 1: 普通文本, 2: 内嵌图文, 3: 独立图文, 4: 纯图片', true, { at: true })
    }

    // 检查目标 AppID 是否存在
    if (!val[target_appid]) {
        return await this.reply(`不存在 AppID 为 ${target_appid} 的 Bot 配置!`, true, { at: true })
    }
    // 确保 markdown 对象存在
    if (!val[target_appid].markdown) {
        val[target_appid].markdown = {};
    }

    // 设置 Markdown 类型
    val[target_appid].markdown.type = md_type;

    /** 保存配置 */
    cfg.set('token', val)

    return await this.reply(`AppID ${target_appid} 的 Markdown 模板类型修改为 ${md_type} 成功~`, true, { at: true })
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

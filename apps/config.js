// 机器人适配器
import YAML from '../model/YamlHandler.js'
import common from '../lib/common/common.js'
import Cfg from '../lib/config/config.js'
// 假设 QQSDK 内部使用了 qq-official-bot 或具有类似的构造函数签名
import QQSDK from '../adapter/QQBot/QQSDK.js' // 假设此路径正确
import QQBot from '../adapter/QQBot/index.js'   // 假设此路径正确
import QQGuild from '../adapter/QQBot/QQGuild.js' // 假设此路径正确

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
          reg: /^#QQ(群|Bot|频道)?账号/i,
          fnc: 'account',
          permission: 'master'
        },
        {
          reg: /^#QQ(群|Bot|频道)设置(MD|markdown).+/i,
          fnc: 'markdown',
          permission: 'master'
        },
        {
          reg: /^#QQ(群|Bot|频道)(MD|markdown) ?(\d{9}:)?[01234]{1}$/i,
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

    // 示例命令结构:
    // Websocket: #QQ群设置 <sandbox>:<allMsg>:<appid>:<token>[:<secret>]
    // Webhook:   #QQ群设置 <sandbox>:<allMsg>:<appid>:<token>:<secret>:webhook[:<port>[:<path>]]
    //            (在此结构中，webhook 模式需要 secret)
    //            (webhook 的 port 和 path 是可选的，如果省略将使用默认值)

    const msgText = this.e.msg.replace(/^#QQ(群|Bot|频道)?设置/i, '').trim()
    const msg = msgText.replace(/：/g, ':').split(':')
    const cfg = new YAML(lain._pathCfg + '/token.yaml')

    /** 基本验证 */
    if (msg.length < 4) return await this.reply('格式错误：至少需要 sandbox:allMsg:appid:token', true, { at: true })
    if (msg[2].length != 9) return await this.reply('appid 格式错误 (应为9位数字)!', true, { at: true })
    const appid = String(msg[2]);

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
    config.token = msg[3]
    config.secret = msg[4] || '' // Secret 在索引 4

    // 决定模式 (频道/群聊/两者)
    if (/#QQ频道设置/i.test(this.e.msg)) {
      config.model = 1
    } else if (/#QQ群设置/i.test(this.e.msg)) {
      config.model = 2
    } else { // #QQBot设置 或 #QQ设置
      config.model = 0
    }

    // --- Webhook 配置 ---
    // 检查第6个参数是否为 'webhook' (索引5)
    if (msg.length >= 6 && msg[5]?.toLowerCase() === 'webhook') {
      if (!config.secret) {
        // Webhook模式强制要求secret
        return await this.reply('格式错误：使用 webhook 模式时必须提供 secret (密钥)。', true, { at: true });
      }
      config.mode = 'webhook';
      // 可选的端口 (索引 6)
      if (msg[6] && !isNaN(parseInt(msg[6]))) {
        config.port = parseInt(msg[6]);
      } else {
          config.port = DEFAULT_WEBHOOK_PORT; // 如果未提供或无效则使用默认值
          logger.info(`[Bot配置] Webhook 端口未指定或无效，使用默认端口: ${config.port}`);
      }
      // 可选的路径 (索引 7)
      if (msg[7] && msg[7].trim()) {
        // 确保路径以 '/' 开头
        config.path = msg[7].trim().startsWith('/') ? msg[7].trim() : '/' + msg[7].trim();
      } else {
          config.path = DEFAULT_WEBHOOK_PATH; // 如果未提供则使用默认值
          logger.info(`[Bot配置] Webhook 路径未指定，使用默认路径: ${config.path}`);
      }
      logger.info(`[Bot配置] 检测到 webhook 配置: AppID=${config.appid}, Port=${config.port}, Path=${config.path}`);
    } else {
      config.mode = 'websocket'; // 显式设置默认值
      // 如果模式不是 webhook，则忽略用于 port/path 的任何额外参数
    }
    // --- Webhook 配置结束 ---

    // 将包含新字段 (mode, port, path) 的 config 对象添加到配置中
    cfg.addVal('token', { [config.appid]: config }, 'object')

    // 构建回复消息
    let replyMsg = `配置添加成功 AppID: ${config.appid}\n`;
    replyMsg += `模式: ${config.model === 0 ? '群聊+频道' : (config.model === 1 ? '频道' : '群聊')}\n`;
    replyMsg += `连接方式: ${config.mode}\n`;
    if (config.mode === 'webhook') {
      replyMsg += `Webhook 端口: ${config.port}\n`;
      replyMsg += `Webhook 路径: ${config.path}\n`;
      // 再次强调重启对于 webhook 的重要性
      replyMsg += `\n【重要提示】使用 webhook 模式需要【重启 Miao-Yunzai】才能使连接生效！请确保防火墙已放行端口 ${config.port}。`;
    } else {
       // Websocket 也建议重启以保证加载
       replyMsg += `\n请【重启】Miao-Yunzai 或等待下次启动以使配置生效。`;
       replyMsg += `\n\n(正在尝试进行 Websocket 连接测试...)`; // 告知用户将尝试实时测试
    }

    await this.reply(replyMsg, true, { at: true })

    // --- 可选：尝试实时连接测试 (主要用于 Websocket) ---
    // 注意：此测试独立于主机器人进程启动运行。
    // 对于 webhook，这实际上不会在全局监听端口。
    // 对于 websocket，它可能会建立一个临时连接。
    if (config.mode === 'websocket') {
        try {
            logger.info(`[Bot配置] 尝试启动临时的 Websocket 连接测试 (AppID: ${config.appid})...`)
            // 将完整的 config (包括 mode) 传递给 QQSDK 构造函数
            const TestSDK = new QQSDK(config);
            await TestSDK.start(); // SDK 内部应处理 mode
            logger.info(`[Bot配置] Websocket 连接测试 (AppID: ${config.appid}) 似乎成功 (但这不代表主进程已连接).`)
            // 如果 SDK 允许，可以添加更详细的检查
            // 例如，连接后检查机器人信息
            // await common.sleep(2000); // 等待连接
            // const botInfo = TestSDK.sdk?.uin ? `测试连接获取 Bot UIN: ${TestSDK.sdk.uin}` : '无法获取 Bot 信息';
            // logger.info(`[Bot配置] ${botInfo}`);
            // 如果有 stop 方法，停止测试连接
            // if (typeof TestSDK.stop === 'function') TestSDK.stop();
        } catch (error) {
            logger.error(`[Bot配置] Websocket 连接测试失败 (AppID: ${config.appid}): ${error?.message || error}`)
            await this.reply(`Websocket 连接测试失败，请检查配置或查看控制台日志。\n错误: ${error?.message || error}`, true);
        }
    }
    // --- 可选实时连接测试结束 ---

    return true; // 表示操作成功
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
        if (!/^\d{9}$/.test(self_id)) {
            return await this.reply(`AppID 格式错误 (应为9位数字): ${self_id}`, true);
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
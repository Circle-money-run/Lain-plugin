import fs from 'node:fs'
import { createHmac, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual as equal } from 'node:util'
import YAML from 'yaml'
import { routes } from '../../adapter/Discord/proxy.js'
import { normalizeNetwork as normalizeTelegramNetwork } from '../../adapter/Telegram/protocol.js'
import { parseAccountSpec, validateIcqqConfig, validateUrl as validateIcqqUrl } from '../../adapter/ICQQ/store.js'
import { groupTipSettings, parseGroupTip } from '../../adapter/QQBot/tips.js'
import { forwardMethods } from '../../adapter/QQBot/forwardSettings.js'
import { parseConfig, updateYamlFile, validateAccount } from './accounts.js'

const require = createRequire(import.meta.url)
const group = label => ({ component: 'SOFT_GROUP_BEGIN', label })
const field = (field, label, defaultValue, bottomHelpMessage, component = 'Input', componentProps = {}) =>
  ({ field, label, defaultValue, bottomHelpMessage, component, componentProps })
const flag = (key, label, help, value = false) => field(key, label, value, help, 'Switch')
const number = (key, label, value, min, max, help) => field(key, label, value, help, 'InputNumber', { min, max, precision: 0 })
const select = (key, label, value, choices, help, props = {}) => field(key, label, value, help, 'Select', {
  ...props,
  options: choices.map(([value, label]) => ({ value, label }))
})

const triState = (key, label, help) => select(key, label, 'inherit', [
  ['inherit', '跟随全局'], ['on', '开启'], ['off', '关闭']
], help)

const platformAccountSchemas = {
  Kook: [
    field('index', '序号', '', '与 #KO账号 序号对应，仅编辑已有账号。', 'Input', { disabled: true }),
    field('name', '名称', '', '首次上线后自动回填。', 'Input', { disabled: true }),
    field('uin', 'UIN', '', '首次上线后自动回填。', 'Input', { disabled: true }),
    triState('autoConnect', '自动连接', '跟随全局会删除账号覆盖，下次启动生效。'),
    triState('sendCard', '卡片发送', '跟随全局会删除账号覆盖，立即生效。'),
    triState('sendButton', '按钮发送', '跟随全局会删除账号覆盖，立即生效。')
  ],
  Discord: [
    field('index', '序号', '', '与 #DC账号 序号对应，仅编辑已有账号。', 'Input', { disabled: true }),
    field('name', '名称', '', '首次上线后自动回填。', 'Input', { disabled: true }),
    field('uin', 'UIN', '', '首次上线后自动回填。', 'Input', { disabled: true }),
    triState('autoConnect', '自动连接', '跟随全局会删除账号覆盖，下次启动生效。'),
    triState('sendButton', '按钮发送', '跟随全局会删除账号覆盖，立即生效。')
  ],
  Telegram: [
    field('index', '序号', '', '与 #TG账号 序号对应，仅编辑已有账号。', 'Input', { disabled: true }),
    field('name', '名称', '', '首次上线后自动回填。', 'Input', { disabled: true }),
    field('uin', 'UIN', '', '首次上线后自动回填。', 'Input', { disabled: true }),
    triState('autoConnect', '自动连接', '跟随全局会删除账号覆盖，下次启动生效。'),
    triState('sendButton', '按钮发送', '跟随全局会删除账号覆盖，立即生效。')
  ],
  ICQQ: [
    field('uin', 'QQ 号', '', '仅编辑已有账号，密码与独立签名请在本机或私聊 #ICQQ设置 管理。', 'Input', { disabled: true }),
    select('platform', '登录设备', 2, [
      [1, '安卓手机'], [2, '安卓平板'], [3, '安卓手表'], [4, 'MacOS'], [5, 'iPad'], [6, 'aPad']
    ], '下次登录或强制重连生效。'),
    field('ver', '协议版本', '', '留空使用默认或 data/device.json 第一项。'),
    triState('autoConnect', '自动连接', '跟随全局会删除账号覆盖，下次启动生效。')
  ]
}

const qqConnection = [
  select('model', '接入场景', 0, [
    [0, '群聊、单聊和频道'], [1, '仅频道和频道私信'], [2, '仅群聊和单聊'], [3, '停用账号']
  ], '停用会保留账号配置。修改连接设置后请发送 #Lain强制重连QQBot 或重启云崽。'),
  select('mode', '连接方式', 'websocket', [['websocket', 'WebSocket'], ['webhook', 'Webhook']], '使用 Webhook 时还需在 QQ 开放平台配置回调地址和订阅事件。'),
  number('port', 'Webhook 端口', 8080, 1, 65535, '本地监听端口，与铃音 HTTP 或 HTTPS 端口相同时复用主服务。'),
  field('path', 'Webhook 路径', '/qqbot/webhook', '以 / 开头，仅填路径，不含域名、空格、查询参数或片段。'),
  flag('sandbox', '沙箱环境', '正式环境请关闭。'),
  flag('allMsg', '私域频道全量消息', '仅限已获私域权限的频道，公域频道请关闭。'),
  flag('newapi', '新版 API 域名', '正式环境使用 api.bot.qq.com。', true),
  number('maxRetry', '重连次数', 10, 0, Number.MAX_SAFE_INTEGER, '仅 WebSocket 使用，0 表示不限次数。'),
  select('intents', '额外事件订阅', [], [
    ['INTERACTION', '互动事件'], ['MESSAGE_AUDIT', '消息审核'], ['OPEN_FORUMS_EVENTS', '公域论坛'],
    ['FORUMS_EVENTS', '私域论坛'], ['AUDIO_ACTIONS', '音频操作'], ['AUDIO_OR_LIVE_CHANNEL_MEMBERS', '语音或直播频道成员'],
    ['GUILDS', '频道变更'], ['GUILD_MEMBERS', '频道成员'], ['GUILD_MESSAGE_REACTIONS', '频道表态'],
    ['PUBLIC_GUILD_MESSAGES', '公域频道消息'], ['GUILD_MESSAGES', '私域频道消息'], ['DIRECT_MESSAGE', '频道私信'],
    ['GROUP_MEMBER', '群成员'], ['GROUP_AT_MESSAGE_CREATE', '群聊 @ 消息'], ['GROUP_MESSAGE_CREATE', '群聊消息'],
    ['C2C_MESSAGE_CREATE', '单聊消息']
  ], '按权限追加 WebSocket 事件。清空后只订阅接入场景自带的事件。', { mode: 'multiple', allowClear: true })
]

const qq = [
  field('appid', 'AppID', '', '仅编辑已有账号。密钥请在本机 token.yaml 管理。', 'Input', { disabled: true }),
  { component: 'Divider', label: '连接与订阅' },
  ...qqConnection,
  { component: 'Divider', label: '按钮与 Markdown' },
  triState('smallbtn', '群聊、单聊小按钮', '跟随全局会删除账号覆盖，单条消息设置仍优先。'),
  select('button.priority', '按钮优先级', 'custom', [
    ['custom', '规则优先'], ['native', '原生优先'], ['merge', '合并（规则在前）'],
    ['customOnly', '仅规则'], ['nativeOnly', '仅原生'], ['off', '关闭']
  ], '群聊和单聊，规则优先时未命中有效按钮仍保留原生按钮。'),
  select('markdown.mode', 'Markdown 模式', 'numeric', [['numeric', '使用数字类型'], ['auto', '自动'], ['raw', '原生'], ['template', '模板'], ['legacy', '旧版']], '优先于数字类型，不修改连接方式。'),
  select('markdown.type', '数字类型', 0, [[0, '关闭'], [1, '全局'], [2, '按规则'], [3, '追加按钮'], [4, '自定义转换']], '切回数字类型时移除字符串模式。'),
  field('markdown.id', '模板 ID', '', '格式为 9 位数字_10 位数字，留空不修改。'),
  field('markdown.text', '文字参数名', 'text_start', '与模板中的文字键一致。'),
  field('markdown.img_dec', '图片尺寸参数名', 'img_dec', '模板中的宽高描述键。'),
  field('markdown.img_url', '图片地址参数名', 'img_url', '模板中的图片链接键。'),
  flag('markdown.guild', '频道原生 Markdown', '仅在已获得频道原生权限时开启。'),
  flag('markdown.inlineButtons', '行内蓝字', '仅转换公开指令，不转换受限或回调按钮。'),
  number('markdown.ackTimeout', '自动回执（毫秒）', 0, 0, 2500, '未响应互动时自动确认；0 关闭，不执行指令。'),
  flag('markdown.media', '优先官方素材', '上传失败时回退图床。'),
  number('markdown.mediaLimit', '素材数量上限', 90, 1, 100, '达到阈值后不再上传，不删除旧素材。'),
  flag('markdown.force_verify_image_resource', '强制校验图片', '写入发出的 Markdown 对象。'),
  { component: 'Divider', label: '消息与群提示' },
  select('other.forwardMethod', '合并转发', 'compat', forwardMethods, '群聊、单聊、频道及频道私信共用，热更新。长图无法生成时改用合并排版。'),
  flag('other.Prefix', '指令前缀转换', '将开头的 / 转为 #。', true),
  number('other.inputNotify', '单聊输入状态（秒）', 30, 0, 60, '收到单聊消息时显示“正在输入”，回复后自动结束。0 关闭。'),
  field('other.QQ', 'QQ 图床账号', '', '可能向随机群发送图片，建议留空。填 0 停用。'),
  field('other.Tips', '防倒卖提示', '关闭', '填“开启”使用内置提示，或填写自定义内容。首次收到群消息时发送，填“关闭”停用。', 'InputTextArea', { rows: 3 }),
  field('other.Tips-GroupId', '提示中的群号', '', '防倒卖提示末尾显示的官方群号，填 0 清除。')
]

const schemas = [
  group('全局与标准输入'),
  flag('Adapter.Stdin.state', '启用标准输入', '启动时接收控制台消息。', true),
  field('Adapter.Stdin.name', '标准输入昵称', '标准输入', '用于昵称和状态显示。'),
  field('other.DelFileCron', '清理临时文件', '0 4 * * *', '单条 Cron 表达式，默认每天凌晨四点。', 'EasyCron'),
  number('other.ImgQuality', '渲染缩放（%）', 100, 50, 200, '调整插件渲染尺寸，不是 JPEG 质量。'),
  flag('other.QQBotdau', 'QQBot 日活统计', '启用 QQBot DAU 统计任务。', true),
  field('other.WhiteLink', '链接白名单', ['https://www.lain.com'], 'HTTP(S) 链接不转二维码。清空列表请在本机操作。', 'GTags', { allowAdd: true, allowDel: true }),
  group('HTTP 与 WebSocket'),
  field('Server.host', '监听地址', '127.0.0.1', '默认仅本机，跨主机请先在本机 Config-Server.yaml 配置 auth 鉴权和防火墙。'),
  number('Server.port', '监听端口', 2955, 1, 65535, 'HTTP 临时文件与 WebSocket 共用，重启生效。'),
  field('Server.baseUrl', '临时文件及转发公网地址', '', '完整 HTTP(S) 地址，优先于下方主机名。转发网页仅支持 HTTPS。留空不清除。'),
  flag('Server.forward.enabled', '启用 QQBot 转发网页', '网页链接与网页卡片共用。需配置 HTTPS 公网地址，持有链接者均可查看聊天记录。'),
  number('Server.forward.ttlHours', '转发网页有效期（小时）', 24, 1, 168, '仅对新生成的链接生效。'),
  field('Server.baseIP', '临时文件主机', '0.0.0.0', '无公网地址时按 HTTP 拼接此 IP 或域名和监听端口。'),
  number('Server.InvalidTime', '临时文件有效期（秒）', 30, 1, 2147483, '临时文件链接的有效时间，到期后同步清理内存与磁盘文件。'),
  number('Server.FileMaxTimes', '临时文件最大访问次数', 0, 0, 100000, '0 表示不限制，仅按有效期自动过期清理。'),
  flag('Server.log.enable', '启用访问日志', '输出 HTTP 与 WebSocket 结构化脱敏访问及生命周期日志。', true),
  select('Server.log.level', '访问日志级别', 'info', [
    ['debug', 'debug'], ['info', 'info'], ['mark', 'mark'], ['warn', 'warn'], ['error', 'error']
  ], '常规 HTTP / WS 访问日志输出级别。'),
  flag('Server.log.pretty', '格式化日志 JSON', '开启后按多行缩进输出 JSON 日志；关闭则输出紧凑单行 JSON。', true),
  flag('Server.https.enable', '启用内置 HTTPS', '启用后共用路由与 WebSocket 升级；证书与私钥路径仅在本机 Config-Server.yaml 管理，重启生效。', false),
  number('Server.https.port', 'HTTPS 监听端口', 2956, 1, 65535, '内置 HTTPS 端口；与 HTTP 端口相同时仅启动 HTTPS，重启生效。'),
  field('Server.Client.qq', '正向连接 QQ', '', '纯数字；与下方地址同时配置才连接。'),
  field('Server.Client.ws', '正向 WS 地址', '', '仅填可信 ws:// 或 wss:// 地址，认证仅在本机配置。'),
  // 锅巴不支持隐藏单个 FormItem；挂在分组标记上只随表单提交版本号，不渲染控件。
  { component: 'SOFT_GROUP_BEGIN', label: 'QQBot', field: 'QQBot.accountVersion' },
  flag('QQBot.smallbtn', '全局小按钮', '群聊、单聊默认值，不影响手工键盘。'),
  field('QQBot.accounts', '按账号配置', [], '删除账号并保存会同时移除该账号的本地密钥，重启云崽后断开连接。仅暂停使用可选择「停用账号」。连接与订阅修改后请发送 #Lain强制重连QQBot，消息设置自动生效。', 'GSubForm', {
    multiple: true, listModalProps: { title: 'QQBot 账号（删除并保存将移除本地配置和密钥）' }, modalProps: { title: 'QQBot 账号配置' }, schemas: qq
  }),
  group('KOOK、Discord 与 Telegram'),
  flag('Kook.autoConnect', 'KOOK 自动连接', '下次启动时登录已配置账号。', true),
  flag('Kook.sendCard', 'KOOK 卡片发送', '用卡片合并文本和媒体。'),
  flag('Kook.sendButton', 'KOOK 发送按钮', '通过卡片发送按钮。'),
  field('Kook.accounts', 'KOOK 按账号配置', [], '按序号编辑已有账号，增删行不会增删机器人。令牌请在本机或私聊 #KO设置 管理。', 'GSubForm', { multiple: true, modalProps: { title: 'KOOK 账号配置' }, schemas: platformAccountSchemas.Kook }),
  flag('Discord.autoConnect', 'Discord 自动连接', '下次启动时登录已配置账号。', true),
  flag('Discord.sendButton', 'Discord 发送按钮', '允许发送按钮组件。'),
  field('Discord.accounts', 'Discord 按账号配置', [], '按序号编辑已有账号，增删行不会增删机器人。令牌请在本机或私聊 #DC设置 管理。', 'GSubForm', { multiple: true, modalProps: { title: 'Discord 账号配置' }, schemas: platformAccountSchemas.Discord }),
  field('Discord.proxy', 'Discord 正向代理', '', 'HTTP(S) 代理，REST 和网关共用。含认证的地址不回显，仅在本机修改。'),
  ...[['api', 'REST'], ['gateway', '网关'], ['cdn', 'CDN'], ['media', '媒体']].map(([key, name]) =>
    field(`Discord.reverseProxy.${key}`, `Discord ${name} 反代`, '', '仅使用可信地址，REST 和网关会传递凭据。留空保留，强制重连生效。')),
  flag('Telegram.autoConnect', 'Telegram 自动连接', '下次启动时登录已配置账号。', true),
  flag('Telegram.sendButton', 'Telegram 发送按钮', '允许发送内联键盘按钮。'),
  field('Telegram.accounts', 'Telegram 按账号配置', [], '按序号编辑已有账号，增删行不会增删机器人。令牌请在本机或私聊 #TG设置 管理。', 'GSubForm', { multiple: true, modalProps: { title: 'Telegram 账号配置' }, schemas: platformAccountSchemas.Telegram }),
  field('Telegram.proxy', 'Telegram 正向代理', '', 'HTTP(S) 代理，含认证的地址不回显，仅在本机修改。'),
  field('Telegram.reverseProxy', 'Telegram API 反代', '', '仅使用可信地址，请求会传递机器人令牌。留空保留，强制重连生效。'),
  number('Telegram.image.width', 'Telegram 图片最大宽度', 1280, 1, 10000, '超过该宽度时自动改以文件形式发送原图。'),
  number('Telegram.image.height', 'Telegram 图片最大高度', 1280, 1, 10000, '超过该高度时自动改以文件形式发送原图。'),
  group('独立 ICQQ（@icqqjs/icqq）'),
  flag('ICQQ.autoConnect', 'ICQQ 自动连接', '下次启动时登录已配置账号（需在插件目录独立安装 @icqqjs/icqq）。', true),
  flag('ICQQ.parallel_load', '并行登录账号', '多账号时是否同时发起登录。'),
  field('ICQQ.sign_api_addr', '全局签名地址', '', 'qsign-device 地址（含 key 的地址不建议暴露给非可信管理员，留空不清除）。'),
  flag('ICQQ.reconnect.enable', '掉线自动重连', '掉线后指数退避自动重连。', true),
  flag('ICQQ.reconnect.kickoff', '被踢自动重连', '被其他设备顶掉时是否自动重连。', true),
  number('ICQQ.reconnect.interval', '重连初始间隔（秒）', 5, 1, 3600, '首次重连等待秒数。'),
  number('ICQQ.reconnect.max_interval', '重连最大间隔（秒）', 300, 1, 86400, '指数退避上限秒数。'),
  number('ICQQ.reconnect.max_attempts', '最大重连次数', 0, 0, 1000, '0 表示不限制。'),
  number('ICQQ.reconnect.notify_interval', '状态通知合并窗口（秒）', 10, 0, 3600, '0 表示不合并。'),
  field('ICQQ.accounts', 'ICQQ 按账号配置', [], '按 QQ 号编辑已有账号，增删行不会增删机器人。密码请在本机 ICQQ.yaml 或私聊 #ICQQ设置 管理。', 'GSubForm', { multiple: true, modalProps: { title: 'ICQQ 账号配置' }, schemas: platformAccountSchemas.ICQQ })
]

const files = { Server: 'Config-Server', Adapter: 'Config-Adapter', other: 'Config-other', QQBot: 'token', Kook: 'Account', Discord: 'Account', Telegram: 'Account', ICQQ: 'ICQQ' }
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const blank = value => value == null || (typeof value === 'string' && !value.trim())
function check (ok) {
  if (!ok) throw new Error('配置项无效')
}

function get (data, key) {
  if (Object.hasOwn(data, key)) return data[key]
  return key.split('.').reduce((obj, k) => object(obj) && Object.hasOwn(obj, k) ? obj[k] : undefined, data)
}

function put (data, key, value) {
  const path = key.split('.')
  const last = path.pop()
  for (const part of path) {
    data = data[part] ??= {}
    check(object(data))
  }
  if (value === undefined) delete data[last]
  else data[last] = value
}

const hasControl = text => Array.from(text).some(char => char.charCodeAt(0) < 32)

function url (text, ws = false) {
  check(typeof text === 'string' && !hasControl(text) && !/[\s\\?#@]/.test(text))
  check((ws ? /^wss?:\/\/[^/]/i : /^https?:\/\/[^/]/i).test(text))
  check(new URL(text).hostname)
}

function normalize ({ field: key, component, componentProps: props }, value) {
  if (component === 'Switch') check(typeof value === 'boolean')
  else if (component === 'InputNumber') {
    if (key === 'other.inputNotify' && typeof value === 'boolean') return value ? 30 : 0
    if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
    check(Number.isInteger(value) && value >= props.min && value <= props.max)
  } else if (component === 'Select' && props.mode === 'multiple') {
    check(Array.isArray(value) && value.every(item => props.options.some(option => option.value === item)))
    return [...new Set(value)]
  } else if (component === 'Select') {
    if (typeof props.options[0].value === 'number' && typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
    check(props.options.some(option => option.value === value))
  } else if (key === 'other.Tips') {
    check([true, false, 0, 1].includes(value) || (typeof value === 'string' && value.length <= 1024 && !hasControl(value.replace(/[\r\n]/g, ''))))
    const tip = parseGroupTip(value)
    return typeof tip === 'string' ? tip : tip ? '开启' : '关闭'
  } else if (key === 'other.WhiteLink') {
    check(Array.isArray(value))
    for (const link of value) url(link)
  } else {
    if (['other.QQ', 'other.Tips-GroupId'].includes(key) && Number.isSafeInteger(value)) value = String(value)
    check(typeof value === 'string' && value.length <= 1024 && !hasControl(value))
    value = value.trim()
    if (key === 'path') check(/^\/(?!\/)[^\\?#\s]+$/.test(value))
    else if (key === 'other.QQ') check(value === '0' || (/^[1-9]\d{4,14}$/.test(value) && Number(value) > 10000))
    else if (key === 'other.Tips-GroupId') check(/^(0|[1-9]\d{0,19})$/.test(value))
    else if (key === 'markdown.id') check(/^\d{9}_\d{10}$/.test(value))
    else if (key === 'Server.host' || key === 'Server.baseIP') {
      check((isIP(value) && (key === 'Server.host' || isIP(value) === 4)) || (key === 'Server.baseIP' && /^\[.*\]$/.test(value) && isIP(value.slice(1, -1)) === 6) ||
        (!/^[\d.]+$/.test(value) && value.length <= 253 && value.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))))
    } else if (key === 'Server.Client.qq') check(/^[1-9]\d{0,19}$/.test(value))
    else if (key === 'Server.Client.ws') url(value, true)
    else if (key === 'Server.baseUrl') url(value)
    else if (key === 'other.DelFileCron') {
      check([5, 6].includes(value.split(/\s+/).length))
      createRequire(require.resolve('node-schedule'))('cron-parser').parseExpression(value)
    } else if (key === 'Discord.proxy') {
      url(value)
      routes({ proxy: value })
    } else if (key.startsWith('Discord.reverseProxy.')) {
      check(!value.includes('@'))
      routes({ reverseProxy: { [key.split('.').pop()]: value } })
    } else if (key === 'Telegram.proxy') {
      url(value)
      normalizeTelegramNetwork({ proxy: value })
    } else if (key === 'Telegram.reverseProxy') {
      check(!value.includes('@'))
      normalizeTelegramNetwork({ reverseProxy: value })
    } else if (key === 'ICQQ.sign_api_addr') {
      check(!value.includes('@'))
      validateIcqqUrl(value, 'ICQQ 全局签名地址')
    }
  }
  return value
}

// 只投影表单声明的字段，避免不同账号共用同一个默认订阅数组。
function display (schema, value) {
  if (!blank(value)) {
    if (schema.component === 'Input' && ['number', 'bigint'].includes(typeof value)) value = String(value)
    try { return normalize(schema, value) } catch {}
  }
  return Array.isArray(schema.defaultValue) ? [...schema.defaultValue] : schema.defaultValue
}

function patch (schema, input, old, apply) {
  const value = get(input, schema.field)
  if (blank(value) || equal(value, display(schema, old))) return
  if (schema.field === 'other.WhiteLink' && Array.isArray(value) && !value.length) return
  const next = normalize(schema, value)
  if (!blank(old) && (schema.field.startsWith('Discord.') || schema.field.startsWith('Telegram.') || ['Server.Client.ws', 'Server.baseUrl', 'other.WhiteLink'].includes(schema.field))) {
    normalize(schema, old)
  }
  if (!equal(next, display(schema, old))) apply(next)
}

function platformAccounts (platform, cfg, input) {
  const list = Array.isArray(cfg?.bot) ? cfg.bot : []
  const subSchemas = platformAccountSchemas[platform].slice(3)
  const rows = []
  const seen = new Set()
  if (input != null) check(Array.isArray(input))
  const source = input ?? list.map((_, idx) => ({ index: String(idx + 1) }))
  for (const item of source) {
    const rawIdx = String(item?.index ?? '').trim()
    check(/^[1-9]\d*$/.test(rawIdx) && !seen.has(rawIdx))
    const idx = Number(rawIdx) - 1
    check(idx >= 0 && idx < list.length)
    seen.add(rawIdx)
    const entry = list[idx]
    const account = typeof entry === 'string'
      ? { id: idx + 1, name: '', uin: '', token: entry }
      : entry
    check(object(account) && typeof account.token === 'string' && account.token.trim())
    const row = {
      index: rawIdx,
      name: account.name || '未命名',
      uin: account.uin || '未登录'
    }
    let changed = false
    for (const schema of subSchemas) {
      const key = schema.field
      const old = typeof account[key] === 'boolean' ? (account[key] ? 'on' : 'off') : 'inherit'
      if (input == null) {
        row[key] = display(schema, old)
      } else {
        patch(schema, item, old, value => {
          changed = true
          if (value === 'inherit') delete account[key]
          else account[key] = value === 'on'
        })
      }
    }
    if (changed && typeof entry === 'string') list[idx] = account
    rows.push(row)
  }
  return rows
}

function icqqAccounts (list, input) {
  const arr = Array.isArray(list) ? list : []
  const subSchemas = platformAccountSchemas.ICQQ.slice(1)
  const rows = []
  const seen = new Set()
  if (input != null) check(Array.isArray(input))
  const normalized = arr.map(entry => parseAccountSpec(entry))
  const byUin = new Map(normalized.map((item, idx) => [item.uin, { idx, item, raw: arr[idx] }]))
  const source = input ?? normalized.map(item => ({ uin: item.uin }))
  for (const item of source) {
    const uin = String(item?.uin ?? '').trim()
    check(/^[1-9]\d{4,14}$/.test(uin) && !seen.has(uin) && byUin.has(uin))
    seen.add(uin)
    const entry = byUin.get(uin)
    const account = typeof entry.raw === 'string' ? { ...entry.item } : entry.raw
    const row = { uin }
    let changed = false
    for (const schema of subSchemas) {
      const key = schema.field
      const old = key === 'autoConnect'
        ? (typeof account[key] === 'boolean' ? (account[key] ? 'on' : 'off') : 'inherit')
        : (account[key] ?? entry.item[key])
      if (input == null) {
        row[key] = display(schema, old)
      } else {
        patch(schema, item, old, value => {
          changed = true
          if (key === 'autoConnect') {
            if (value === 'inherit') delete account[key]
            else account[key] = value === 'on'
          } else {
            account[key] = value
          }
        })
      }
    }
    if (changed && typeof entry.raw === 'string') arr[entry.idx] = account
    rows.push(row)
  }
  return rows
}

class QQConfigError extends Error {}

const versionKey = randomBytes(32)
const accountIds = tokens => Object.keys(tokens ?? {}).filter(id => /^\d+$/.test(id) && object(tokens[id]))
const accountVersion = ids => createHmac('sha256', versionKey).update(JSON.stringify([...ids].sort())).digest('hex')

function accounts (tokens, input, version) {
  const rows = []
  const seen = new Set()
  if (input != null) check(Array.isArray(input))
  const ids = accountIds(tokens)
  const source = input ?? ids.map(appid => ({ appid }))
  for (const item of source) {
    const id = typeof item?.appid === 'number' ? String(item.appid) : item?.appid
    if (typeof id !== 'string' || !/^\d+$/.test(id) || seen.has(id) || !object(tokens?.[id])) {
      throw new QQConfigError('请选择已有的 QQBot 账号，不能新增或重复填写 AppID')
    }
    seen.add(id)
    const account = tokens[id]
    const tips = groupTipSettings(account.other)
    const row = { appid: id }
    for (const schema of qq.slice(1)) {
      const key = schema.field
      if (!key) continue
      let old = get(account, key)
      if (key === 'smallbtn') old = typeof old === 'boolean' ? (old ? 'on' : 'off') : 'inherit'
      if (key === 'other.Tips') old = tips.setting
      if (key === 'other.Tips-GroupId') old = tips.groupNumber
      if (input == null) {
        // 锅巴的账号列表直接按 schema.field 取值，点号键也要原样返回。
        row[key] = display(schema, old)
        continue
      }
      try {
        patch(schema, item, old, value => {
          if (key === 'smallbtn') value = value === 'inherit' ? undefined : value === 'on'
          if (key === 'markdown.mode' && value === 'numeric') value = undefined
          if (key === 'other.Tips') value = parseGroupTip(value)
          if (key === 'other.QQ') value = value === '0' ? undefined : Number(value)
          if (key === 'other.Tips-GroupId' && value === '0') value = ''
          put(account, key, value)
        })
      } catch {
        throw new QQConfigError(`请检查 QQBot 账号 ${id} 的「${schema.label}」`)
      }
    }
    rows.push(row)
  }
  // 只有带当前版本的完整列表才允许删除，旧版表单和局部更新不能隐式删号。
  if (version !== undefined && seen.size < ids.length) {
    if (version !== accountVersion(ids)) {
      throw new QQConfigError('QQBot 账号列表已变更，请刷新锅巴，核对账号后再删除')
    }
    for (const id of ids) {
      if (seen.has(id)) continue
      if (String(tokens[id].appid) !== id) throw new QQConfigError('账号键与 AppID 不一致，请在本机核对后再删除')
      delete tokens[id]
    }
  } else if (input?.length === 0 && ids.length) {
    throw new QQConfigError('缺少 QQBot 账号列表版本，请刷新锅巴后再删除')
  }
  return rows
}

function load (dir) {
  const docs = {}
  for (const name of new Set(Object.values(files))) {
    const file = join(dir, `${name}.yaml`)
    if (name === 'ICQQ' && !fs.existsSync(file)) {
      docs[name] = { file, text: '', data: { accounts: [] }, before: { accounts: [] }, missing: true }
      continue
    }
    const text = fs.readFileSync(file, 'utf8')
    const data = parseConfig(text, name)
    check(object(data))
    docs[name] = { file, text, data, before: structuredClone(data) }
  }
  return docs
}

function form (docs, input) {
  const result = {}
  const server = docs['Config-Server'].data
  const aliases = { 'Server.baseIP': server.host, 'Server.baseUrl': server.url, 'Server.InvalidTime': server.file_to_url_time, 'Adapter.Stdin.state': server.stdin }
  for (const schema of schemas) {
    const key = schema.field
    if (!key) continue
    const [root, ...parts] = key.split('.')
    const name = files[root]
    const data = docs[name].data
    const path = name === 'Account' ? key : parts.join('.')
    if (key === 'QQBot.accountVersion') {
      if (!input) put(result, key, accountVersion(accountIds(data.token)))
      continue
    }
    if (key === 'QQBot.accounts') {
      const list = input && get(input, key)
      if (input && list === undefined) continue
      if (input && !Array.isArray(list)) throw new QQConfigError('QQBot 账号列表无效，请刷新后重试')
      const version = input && get(input, 'QQBot.accountVersion')
      const rows = accounts(data.token, list, version)
      if (!input) put(result, key, rows)
      continue
    }
    if (['Kook.accounts', 'Discord.accounts', 'Telegram.accounts'].includes(key)) {
      const rows = platformAccounts(root, data[root], input && get(input, key))
      if (!input) put(result, key, rows)
      continue
    }
    if (key === 'ICQQ.accounts') {
      const rows = icqqAccounts(data.accounts, input && get(input, key))
      if (!input) put(result, key, rows)
      continue
    }
    const reverse = data.Discord?.reverseProxy
    let old = get(data, path) ?? aliases[key]
    if (key === 'Discord.reverseProxy.api' && typeof reverse === 'string') old = reverse
    if (!input) {
      put(result, key, display(schema, old))
    } else {
      patch(schema, input, old, value => {
        if (key.startsWith('Discord.reverseProxy.') && typeof reverse === 'string') {
          if (parts[1] === 'api') {
            data.Discord.reverseProxy = value
            return
          }
          data.Discord.reverseProxy = reverse ? { api: reverse } : {}
        }
        put(data, path, value)
      })
    }
  }
  return result
}

// 在原 YAML 文档上仅修改变化的叶子，保留注释及未加引号的数字 AppID。
function merge (doc, before, after, path = []) {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (equal(before[key], after[key])) continue
    const map = doc.getIn(path, true)
    const actual = map.items.find(pair => String(pair.key?.value) === key)?.key?.value ?? key
    const next = [...path, actual]
    if (!Object.hasOwn(after, key)) doc.deleteIn(next)
    else if (object(before[key]) && object(after[key])) merge(doc, before[key], after[key], next)
    else doc.setIn(next, after[key])
  }
}

function save (docs) {
  const writes = []
  for (const [name, { data, before, file, text, missing }] of Object.entries(docs)) {
    if (missing || equal(data, before)) continue
    if (name === 'Account') {
      for (const key of ['Kook', 'Discord']) validateAccount(data[key], key)
      if (data.Telegram !== undefined) {
        data.Telegram.bot ??= []
        validateAccount(data.Telegram, 'Telegram')
        normalizeTelegramNetwork(data.Telegram)
      }
      routes(data.Discord)
    }
    if (name === 'ICQQ') {
      validateIcqqConfig(structuredClone(data))
    }
    check(fs.lstatSync(file).isFile())
    const doc = YAML.parseDocument(text, { intAsBigInt: true, prettyErrors: false })
    merge(doc, before, data)
    const next = doc.toString({ lineWidth: 0 })
    check(equal(parseConfig(next, name), data))
    writes.push(() => updateYamlFile(file, current => {
      check(current === text)
      return next
    }))
  }
  for (const write of writes) write()
}

export function createConfigInfo (dir = fileURLToPath(new URL('../../config/config/', import.meta.url))) {
  return {
    schemas,
    getConfigData () {
      try { return form(load(dir)) } catch { throw new Error('读取失败，请在本机检查 Lain 配置文件') }
    },
    setConfigData (input, { Result }) {
      try {
        check(object(input))
        const docs = load(dir)
        form(docs, input)
        const notices = ['保存成功']
        if (!equal(docs.token.data, docs.token.before)) {
          const before = docs.token.before.token ?? {}
          const after = docs.token.data.token ?? {}
          const removed = Object.keys(before).length - Object.keys(after).length
          if (removed) {
            notices.push(`已删除 ${removed} 个 QQBot 账号配置，请重启云崽以断开已删除账号的连接`)
          } else {
            const reconnect = Object.entries(after).some(([id, account]) =>
              qqConnection.some(({ field }) => !equal(account?.[field], before[id]?.[field])))
            notices.push(reconnect ? '请发送 #Lain强制重连QQBot 或重启云崽以应用连接设置' : 'QQBot 消息设置会自动生效')
          }
        }
        if (Object.values(docs).some(doc => doc !== docs.token && !equal(doc.data, doc.before))) {
          notices.push('监听与启动项需重启，Discord/Telegram 代理需重连')
        }
        save(docs)
        return Result.ok({}, notices.join('，'))
      } catch (error) {
        if (error instanceof QQConfigError) return Result.error(error.message)
        return Result.error('保存失败，请检查字段格式、账号和本机配置，刷新后重试')
      }
    }
  }
}

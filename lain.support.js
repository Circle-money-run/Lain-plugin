import { category, categoryRule } from './model/help.js'
import { dauCommand } from './model/dau.js'

const fill = (label, data) => ({ label, data, send: false })
const go = (name, label = name) => ({ label, data: `#Lain${name}帮助`, send: true })
const home = go('', '主帮助')
const version = { label: '版本', data: '#Lain版本', send: true }
const id = { label: '查看ID', data: '#ID', send: true }
const panel = { label: '设置面板', data: '#铃音设置', send: true }
const account = { label: '查看账号', data: '#QQBot账号', send: true }
const statsButton = (label, data) => ({ label, data, send: true })
const parent = { 连接: 'QQBot', MD: 'QQBot', MD模式: 'MD', 小按钮: 'QQBot', 合并转发: 'QQBot', 其他设置: 'QQBot' }

// 仅匹配插件实际处理的结果；具体设置优先于账号接入。
const results = [
  [/^#铃音设置标准输入.*/, '控制台'],
  [/^#铃音设置(?:(?:端口|IP|url|文件过期时间).*)?$/, '全局'],
  [/^#QQ(?:群|Bot|频道)小按钮\s*(?:\d+\s*[:：]\s*)?(?:开|关|默认)\s*$/i, '小按钮'],
  [/^#QQ(?:群|Bot|频道)(?:设置)?合并转发.*$/i, '合并转发'],
  [/^#QQ(?:群|Bot|频道)(?:MD|markdown)\s*(?:\d+\s*[:：]\s*)?[0-4]\s*$/i, 'MD模式'],
  [/^#QQ(?:群|Bot|频道)(?:(?:MD|markdown)\s*(?:\d+\s*[:：]\s*)?(?:auto|raw|template|legacy)\s*|设置(?:MD|markdown).+)$/i, 'MD'],
  [/^#QQ(?:群|Bot|频道)设置(?:QQ图床|前缀|防倒卖).+$/i, '其他设置'],
  [/^#QQ(?:群|Bot|频道)?设置\s*[01][:：]/i, '连接'],
  [/^#(?:Lain|铃音)(?:强制)?重连(?:QQ|群|频道)Bot$/, '连接'],
  [/^#QQ(?:群|Bot|频道)账号$/i, 'QQBot'],
  [/^#KO(?:OK)?(?:(?:设置|添加).*|删除\s*\d+|(?:强制)?重连|\d*(?:开启|启用|关闭|禁用|默认)(?:卡片|按钮)发送|\d*(?:开启|启用|关闭|禁用|默认)自动连接|\d*[上下]线|(?:状态)?列表|账号)$|^#(?:Lain|铃音)(?:强制)?重连(?:KO|KOOK)$/i, 'KOOK'],
  [/^#DC(?:代理.*|反代.*|(?:强制)?重连|账号|(?:设置|添加).*|删除\s*\d+|\d*(?:开启|启用|关闭|禁用|默认)(?:按钮发送|自动连接)|\d*[上下]线|(?:状态)?列表)$|^#(?:Lain|铃音)(?:强制)?重连(?:DC|Discord)$/i, 'Discord'],
  [/^#TG(?:代理.*|反代.*|(?:强制)?重连|账号|(?:设置|添加).*|删除\s*\d+|\d*(?:开启|启用|关闭|禁用|默认)(?:按钮发送|自动连接)|\d*[上下]线|(?:状态)?列表)$|^#(?:Lain|铃音)(?:强制)?重连(?:TG|Telegram)$/i, 'Telegram'],
  [/^#ICQQ(?:(?:设置|添加).*|删除\s*\d+|签名.*|(?:更新|刷新)?白名单|验证\s*\d+\s+.+|(?:强制)?重连|\d*(?:开启|启用|关闭|禁用|默认)自动连接|\d*[上下]线(?:\s*\d+)?|(?:状态)?列表|账号)$|^#(?:Lain|铃音)(?:强制)?重连ICQQ$/i, 'ICQQ'],
  [/^#(?:Lain|铃音)(?:强制)?更新(?:日志)?$/i, '管理'],
  [/^#(?:(?:设置|(?:强制)?(?:删除|取消))主人.*|(?:禁用|启用|恢复)主人)$/, '管理']
]

function platform (prefix, privateChat) {
  const toggle = feature => ['开启', '关闭'].map(op => fill(op + feature, `#${prefix}${op}${feature}`))
  return [
    [
      { label: '查看账号', data: `#${prefix}账号`, send: true },
      fill('重连离线', `#${prefix}重连`),
      fill('强制重连', `#${prefix}强制重连`)
    ],
    privateChat ? [
      fill('添加账号', `#${prefix}设置`),
      fill('按序号删除', `#${prefix}删除 `),
      fill('按序号上线', `#${prefix}1上线`),
      fill('按序号下线', `#${prefix}1下线`)
    ] : [],
    [...toggle('自动连接'), ...toggle('按钮发送')],
    prefix === 'KO'
      ? toggle('卡片发送')
      : privateChat ? [fill('代理状态', `#${prefix}代理状态`), fill('设置代理', `#${prefix}代理 `), fill('设置反代', `#${prefix}反代 `)] : []
  ]
}

function rows (key, e) {
  const privateChat = e.isPrivate && !e.isGroup && !e.group_id && !e.guild_id
  const current = e.adapter === 'QQBot' && /^\d+$/.test(e.self_id)
  const forwardCurrent = current || (e.adapter === 'QQGuild' && /^qg_\d+$/.test(e.self_id))
  // 指定账号的结果页不能把下一次修改悄悄切回当前机器人。
  const explicit =
    e.msg.match(/^#QQ(?:群|Bot|频道)(?:小按钮|(?:设置)?(?:MD|markdown)|设置(?:前缀|QQ图床|防倒卖(?:群号)?))\s*(\d+)\s*[:：]/i)?.[1] ||
    e.msg.match(/^#QQ(?:群|Bot|频道)(?:设置)?合并转发\s*(\d+)(?:\s*[:：]|\s+|$)/i)?.[1]
  const target = explicit ? `${explicit}:` : current ? '' : 'AppID:'
  const forwardTarget = explicit ? `${explicit}:` : forwardCurrent ? '' : 'AppID:'
  const options = (cmd, values) => values.map(value => fill(value, `#QQBot${cmd} ${target}${value}`))
  const accounts = privateChat ? [account] : []
  switch (key) {
    case '全局': return [
      [panel, go('控制台')],
      [fill('IP / 域名', '#铃音设置IP '), fill('端口', '#铃音设置端口 ')],
      [fill('服务 URL', '#铃音设置url '), fill('过期秒数', '#铃音设置文件过期时间 ')]
    ]
    case '控制台': return [
      [panel, go('全局')],
      [fill('开启', '#铃音设置标准输入开启'), fill('关闭', '#铃音设置标准输入关闭'), fill('昵称', '#铃音设置标准输入名称 ')]
    ]
    case 'QQBot': return [
      [...accounts, go('连接')], [go('MD'), go('小按钮'), go('合并转发'), go('其他设置')],
      current && e.bot?.dauEnabled ? [statsButton('今日简报', '#dau'), statsButton('详细图表', '#daupro'), statsButton('账号汇总', '#dau汇总')] : []
    ]
    case '连接': return [accounts, [fill('重连离线', '#Lain重连QQBot'), fill('强制重连', '#Lain强制重连QQBot')]]
    case 'MD': return [
      options('MD', ['auto', 'raw']), options('MD', ['template', 'legacy']),
      [fill('模板ID', `#QQBot设置MD ${target}`), go('MD模式'), ...accounts]
    ]
    case 'MD模式': return [options('MD', ['0', '1', '2']), options('MD', ['3', '4']), accounts]
    case '小按钮': return [options('小按钮', ['开', '关', '默认']), [...accounts, go('MD')]]
    case '合并转发': return [
      [fill('旧版兼容', `#QQBot合并转发 ${forwardTarget}compat`), fill('逐条发送', `#QQBot合并转发 ${forwardTarget}split`), fill('合并排版', `#QQBot合并转发 ${forwardTarget}merge`)],
      [fill('聊天记录长图', `#QQBot合并转发 ${forwardTarget}image`), fill('网页链接', `#QQBot合并转发 ${forwardTarget}url`), fill('网页卡片', `#QQBot合并转发 ${forwardTarget}card`)],
      [{ label: '查看当前', data: explicit ? `#QQBot合并转发 ${explicit}` : forwardCurrent ? '#QQBot合并转发' : '#QQBot合并转发 AppID', send: Boolean(explicit || forwardCurrent) }, ...accounts]
    ]
    case '其他设置': return [
      [fill('开启前缀', `#QQBot设置前缀 ${target}开启`), fill('关闭前缀', `#QQBot设置前缀 ${target}关闭`)],
      privateChat ? ['QQ图床', '防倒卖', '防倒卖群号'].map(name => fill(name, `#QQBot设置${name} ${target}`)) : []
    ]
    case 'KOOK': return platform('KO', privateChat)
    case 'Discord': return platform('DC', privateChat)
    case 'Telegram': return platform('TG', privateChat)
    case 'ICQQ': return [
      [{ label: '查看账号', data: '#ICQQ账号', send: true }, fill('重连离线', '#ICQQ重连'), fill('强制重连', '#ICQQ强制重连')],
      privateChat ? [fill('添加账号', '#ICQQ设置'), fill('删除账号', '#ICQQ删除 '), fill('设置签名', '#ICQQ签名 ')] : [],
      [{ label: '刷新白名单', data: '#ICQQ白名单', send: true }, fill('设备验证', '#ICQQ验证 ')],
      [fill('开启自动连接', '#ICQQ开启自动连接'), fill('关闭自动连接', '#ICQQ关闭自动连接')]
    ]
    case '管理': return [
      [version, { label: '更新日志', data: '#铃音更新日志', send: true }],
      [fill('更新插件', '#铃音更新'), fill('设置主人', '#设置主人')]
    ]
  }
}

// 普通指令默认公开，指定用户等权限由各按钮显式声明。
function keyboard (lines) {
  return Bot.Button(lines.filter(line => line.length))
}

export default class Button {
  constructor () {
    this.plugin = {
      name: 'Lain-plugin', dsc: '铃音插件', priority: 99,
      rule: [
        { reg: /^#(?:我的|当前)?(?:id|信息)$/i, fnc: 'Id' },
        { reg: /^#(?:Lain|铃音)(?:帮助|版本)$/i, fnc: 'menu' },
        { reg: dauCommand, fnc: 'stats' },
        { reg: categoryRule, fnc: 'page', permission: 'master' },
        ...results.map(([reg]) => ({ reg, fnc: 'page', permission: 'master' }))
      ]
    }
  }

  Id (e) {
    if (!e.user_id) return false
    const ids = [['群聊', e.isPrivate ? null : e.group_id], ['用户', e.user_id], ['频道', e.guild_id], ['子频道', e.channel_id]]
      .filter(([, value]) => value).map(([name, value]) => ({ ...fill(`${name}ID`, String(value)), reply: true, list: [e.user_id] }))
    return keyboard([ids, [home, version]])
  }

  menu (e) {
    const lines = [[id, /版本$/.test(e.msg) ? home : version]]
    if (e.isMaster) lines.push([go('全局'), go('控制台'), go('管理')], [go('QQBot'), go('KOOK'), go('Discord'), go('Telegram'), go('ICQQ')])
    return keyboard(lines)
  }

  stats (e) {
    const match = e.msg.match(dauCommand)
    if (!match) return false
    const [, pro, target] = match
    const nav = [home, ...(e.isMaster ? [go('QQBot', 'QQBot 帮助')] : [])]
    const all = target === '汇总' || target === '全部'
    const other = target && target !== String(e.self_id)
    if (e.bot?.dauEnabled === false || (other && !e.isMaster)) return keyboard([nav])
    const suffix = all ? '汇总' : target ? ` ${target}` : ''
    const command = pro ? '#daupro' : '#dau'
    const actions = [
      statsButton(pro ? '查看简报' : '详细图表', (pro ? '#dau' : '#daupro') + suffix),
      statsButton('刷新', command + suffix)
    ]
    if (e.isMaster && !all) actions.push(statsButton('账号汇总', command + '汇总'))
    if (other) nav.unshift(statsButton('当前账号', command))
    return keyboard([actions, nav])
  }

  page (e) {
    // QQBot 直接调用方法，不依赖规则元数据鉴权。
    if (!e.isMaster) return false
    const key = category(e.msg) || results.find(([reg]) => reg.test(e.msg))?.[1]
    if (!key) return false
    const nav = [home]
    if (parent[key]) nav.unshift(go(parent[key], `返回${parent[key]}`))
    if (!categoryRule.test(e.msg)) nav.unshift(go(key, `${key}帮助`))
    return keyboard([...rows(key, e), nav])
  }
}

export const helpCfg = {
  "themeSet": false,
  "title": "铃音帮助",
  "subTitle": "Miao-Yunzai & Lain-plugin",
  "colWidth": 265,
  "theme": "all",
  "themeExclude": [
    "default"
  ],
  "colCount": 3,
  "bgBlur": true
}
// 分类名同时用于文字帮助、图片入口和按钮路由。
export const pages = {
  全局: ['#铃音设置 查看面板；#铃音设置IP 地址、#铃音设置url 完整网址（二选一）', '#铃音设置端口 数字、#铃音设置文件过期时间 秒数；服务变更需重启'],
  控制台: ['#铃音设置标准输入 开启/关闭', '#铃音设置标准输入名称 昵称；控制台未启动时保存供下次使用'],
  QQBot: ['私聊 #QQBot账号 查看账号、连接方式、MD 和小按钮设置', '#Lain连接帮助 · #LainMD帮助 · #Lain小按钮帮助 · #Lain其他设置帮助', '#dau / #daupro 查看统计和月度图表，兼容 #QQBotDAU / #QQBotDAUpro；主人可追加 AppID 或使用 #dau汇总'],
  连接: ['在本机 token.yaml 配置账号：model 0 群和频道、1 仅频道、2 群和单聊。勿在聊天发送密钥，重复添加会删除账号。', '#Lain重连QQBot 启动离线账号；#Lain强制重连QQBot 会中断现有连接'],
  MD: ['#QQBotMD [AppID:]auto/raw/template/legacy', '#QQBot设置MD [AppID:]模板ID（9位数字_10位数字）', '#Lain数字模式帮助 查看旧模式；当前 QQBot 可省略 AppID，其他入口需填写'],
  数字模式: ['#QQBotMD [AppID:]数字 会清除字符串模式', '0 关闭、1 全局、2 按规则、3 追加按钮、4 自定义；关闭后可能不再显示键盘'],
  小按钮: ['#QQBot小按钮 [AppID:]开/关/默认；默认跟随全局', '仅影响群聊和单聊键盘，不启用 MD。当前 QQBot 可省略 AppID'],
  其他设置: ['#QQBot设置前缀 [AppID:]开启/关闭', '#QQBot设置QQ图床 [AppID:]QQ号（可能向随机群发图）', '#QQBot设置防倒卖 [AppID:]内容、#QQBot设置防倒卖群号 [AppID:]群号'],
  KOOK: ['#KO账号（兼容 #KOOK，群聊自动转私聊）；#KO重连 / #KO强制重连；私聊 #KO设置 添加、#KO删除序号 删除', '#KO[序号]开启/关闭/默认 自动连接、按钮发送或卡片发送；也可在锅巴按账号编辑'],
  Discord: ['#DC账号（群聊自动转私聊）；#DC重连 / #DC强制重连；私聊 #DC设置 添加、#DC删除序号 删除', '#DC代理状态；私聊 #DC代理 或 #DC反代 加地址设置，留空清除，#DC强制重连生效', '#DC[序号]开启/关闭/默认 自动连接或按钮发送；也可在锅巴按账号编辑'],
  Telegram: ['#TG账号（群聊自动转私聊）；#TG重连 / #TG强制重连；私聊 #TG设置 添加、#TG删除序号 删除', '#TG代理状态；私聊 #TG代理 或 #TG反代 加地址设置，留空清除，#TG强制重连生效', '#TG[序号]开启/关闭/默认 自动连接或按钮发送；也可在锅巴按账号编辑'],
  ICQQ: ['#ICQQ账号（独立 @icqqjs/icqq，不复用本体）；#ICQQ重连 / #ICQQ强制重连；私聊 #ICQQ设置 添加、#ICQQ删除 删除', '私聊 #ICQQ签名 地址；#ICQQ白名单 刷新全量命令白名单；#ICQQ验证 QQ号 继续登录'],
  管理: ['#铃音更新日志 查看记录；#铃音更新 可能重启，强制更新会丢弃本地修改', '#设置主人 后直接追加用户 ID 或 @目标；#删除主人 需指定目标；#禁用主人 后用 #恢复主人 恢复']
}
export const categoryRule = new RegExp(`^#(?:Lain|铃音)(${Object.keys(pages).join('|')})帮助$`, 'i')
export function category (msg) {
  const name = msg.match(categoryRule)?.[1]?.toLowerCase()
  return Object.keys(pages).find(key => key.toLowerCase() === name)
}

export const helpList = [
  {
    group: '铃音 · 常用命令',
    list: [
      { icon: 26, title: '#Lain帮助', desc: '也可使用 #铃音帮助' },
      { icon: 24, title: '#Lain版本', desc: '查看版本与变更' },
      { icon: 7, title: '#ID', desc: '查看个人与当前会话 ID' }
    ]
  },
  {
    group: '主人菜单 · 输入分类命令查看用法', auth: 'master',
    list: Object.entries(pages).map(([name, lines], i) => ({
      icon: i + 1, title: `#Lain${name}帮助`, desc: lines[0]
    }))
  }
]
export const style = {
  fontColor: '#ceb78b',
  fontShadow: 'none',
  descColor: '#eee',
  contBgColor: 'rgba(6, 21, 31, .5)',
  contBgBlur: 3,
  headerBgColor: 'rgba(6, 21, 31, .4)',
  rowBgColor1: 'rgba(6, 21, 31, .2)',
  rowBgColor2: 'rgba(6, 21, 31, .35)'
}
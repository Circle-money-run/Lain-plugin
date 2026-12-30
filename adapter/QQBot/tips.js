export function parseGroupTip (value) {
  if (typeof value !== 'string') return value === true || value === 1
  const text = value.trim()
  if (!text || /^(关闭?|false|off|0)$/i.test(text)) return false
  if (/^(开启?|true|on|1)$/i.test(text)) return true
  return text
}

// 旧版全局设置只在账号未配置时生效，显式关闭或清空群号必须能覆盖全局值。
export function groupTipSettings (other) {
  const legacy = globalThis.Bot?.lain?.cfg
  return {
    setting: parseGroupTip(other?.Tips ?? legacy?.QQBotTips),
    groupNumber: other?.['Tips-GroupId'] ?? legacy?.QQBotGroupId
  }
}

export function groupTipMessage (setting, nickname, groupNumber) {
  const name = `「${nickname}」`
  const message = setting === true
    ? [
        '温馨提示：',
        `感谢使用${name}，本Bot完全开源免费~\n`,
        '请各位尊重Yunzai本体及其插件开发者们的努力~',
        '如果本Bot是付费入群,请立刻退款举报！！！\n',
        '来自：Lain-plugin防倒卖崽提示，本提示仅在首次入群后触发~'
      ].join('\n')
    : setting
  return groupNumber ? `${message}\n\n如有疑问，请添加${name}官方群: ${groupNumber}~` : message
}

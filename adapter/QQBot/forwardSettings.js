export const forwardMethods = [['compat', '旧版兼容'], ['split', '逐条发送'], ['merge', '合并排版'], ['image', '聊天记录长图']]

export function forwardMethod (value) {
  return forwardMethods.some(([method]) => method === value) ? value : 'compat'
}

export function qqOtherSettings (other) {
  return { Prefix: true, inputNotify: true, ...other, forwardMethod: forwardMethod(other?.forwardMethod) }
}

export const forwardMethods = [['compat', '旧版兼容'], ['split', '逐条发送'], ['merge', '合并排版'], ['image', '聊天记录长图']]

const forwardMethodAliases = new Map([
  ['compat', 'compat'],
  ['旧版', 'compat'],
  ['旧版兼容', 'compat'],
  ['兼容', 'compat'],
  ['默认', 'compat'],
  ['split', 'split'],
  ['逐条', 'split'],
  ['逐条发送', 'split'],
  ['拆分', 'split'],
  ['merge', 'merge'],
  ['合并', 'merge'],
  ['合并排版', 'merge'],
  ['排版', 'merge'],
  ['image', 'image'],
  ['长图', 'image'],
  ['图片', 'image'],
  ['聊天记录', 'image'],
  ['聊天记录长图', 'image']
])

export function forwardMethod (value) {
  return forwardMethods.some(([method]) => method === value) ? value : 'compat'
}

export function parseForwardMethod (value) {
  if (typeof value !== 'string') return undefined
  return forwardMethodAliases.get(value.trim().toLowerCase())
}

export function forwardMethodLabel (value) {
  const key = forwardMethod(value)
  const entry = forwardMethods.find(([method]) => method === key)
  return entry ? `${entry[1]}(${entry[0]})` : key
}

export function qqOtherSettings (other) {
  return { Prefix: true, inputNotify: true, ...other, forwardMethod: forwardMethod(other?.forwardMethod) }
}

import { isPublicImageUrl } from './media.js'

export const forwardMethods = [['compat', '旧版兼容'], ['split', '逐条发送'], ['merge', '合并排版'], ['image', '聊天记录长图'], ['url', '网页链接'], ['card', '网页卡片']]

export function forwardBaseUrl (value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!/^https:\/\/[^/]/i.test(raw) || /[\s\\?#@]/.test(raw) || !isPublicImageUrl(raw)) return ''
  const base = new URL(raw)
  if (!/[.:]/.test(base.hostname)) return ''
  return base.href.replace(/\/+$/, '')
}

export function forwardTtlHours (value) {
  const hours = Number(value)
  return Number.isInteger(hours) && hours >= 1 && hours <= 168 ? hours : 24
}

export function getForwardSettings (server = {}) {
  const baseUrl = forwardBaseUrl(server.baseUrl)
  return { enabled: server.forward?.enabled === true && Boolean(baseUrl), baseUrl, ttlHours: forwardTtlHours(server.forward?.ttlHours) }
}

export function redactForwardLinks (value) {
  return typeof value === 'string' ? value.replace(/(\/forward\/)[A-Za-z0-9_-]{43}/gi, '$1[id]') : value
}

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
  ['聊天记录长图', 'image'],
  ['url', 'url'],
  ['链接', 'url'],
  ['网页链接', 'url'],
  ['card', 'card'],
  ['卡片', 'card'],
  ['网页卡片', 'card']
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

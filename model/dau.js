import fs from 'node:fs'
import { join } from 'node:path'

export const dauCommand = /^#(?:QQBot)?dau(pro)?\s*(\d+|汇总|全部)?\s*$/i
const pending = 'QQBotDAU:v2:pending'
const initialized = new Map()
const dayMs = 86400000
const directory = () => join(process.cwd(), 'data', 'QQBotDAU')
const dateRE = /^\d{4}-\d{2}-\d{2}$/
const totals = ['msg_count', 'send_count', 'command_count', 'group_msg_count', 'private_msg_count', 'group_send_count', 'private_send_count']

export function getNowDate (now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10)
}

function dayKeys (id, date) {
  if (!/^\d+$/.test(id) || !dateRE.test(date)) throw new Error('无效的 QQBot 账号或统计日期')
  const member = `${id}:${date}`
  const counts = `QQBotDAU:v2:${member}`
  const start = Date.parse(`${date}T00:00:00+08:00`)
  return {
    counts, users: `${counts}:users`, groups: `${counts}:groups`, interactions: `${counts}:interactions`,
    member, start, expiry: (start + 8 * dayMs) / 1000
  }
}

// 老版的三个键在当日零点过期，可能仅有下行计数。重连或并发初始化只能导入一次。
const initialize = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
local legacy = redis.call('GET', KEYS[5])
local day = legacy and cjson.decode(legacy) or {}
local incoming = 0
local outgoing = 0
if not day.time or day.time == ARGV[1] then
  incoming = tonumber(redis.call('GET', KEYS[6])) or tonumber(day.msg_count) or 0
  outgoing = tonumber(redis.call('GET', KEYS[7])) or tonumber(day.send_count) or 0
  for id in pairs(day.user_cache or {}) do redis.call('SADD', KEYS[2], id) end
  for id in pairs(day.group_cache or {}) do redis.call('SADD', KEYS[3], id) end
end
redis.call('HSET', KEYS[1], 'msg_count', incoming, 'send_count', outgoing, 'partial', (incoming + outgoing > 0) and 1 or 0)
for i=1,3 do redis.call('EXPIREAT', KEYS[i], ARGV[2]) end
redis.call('ZADD', KEYS[4], ARGV[3], ARGV[4])
return 1
`

function prepare (id, date, keys) {
  const current = initialized.get(id)
  if (current?.date === date) return current.ready
  if (date !== getNowDate()) return
  const ready = redis.eval(initialize, {
    keys: [keys.counts, keys.users, keys.groups, pending, `QQBotDAU:${id}`, `QQBotDAU:msg_count:${id}`, `QQBotDAU:send_count:${id}`],
    arguments: [date, String(keys.expiry), String(keys.start), keys.member]
  }).catch(error => {
    if (initialized.get(id)?.ready === ready) initialized.delete(id)
    throw error
  })
  initialized.set(id, { date, ready })
  return ready
}

export async function recordDAU (appid, type, { user, group, command } = {}, now = new Date()) {
  const id = String(appid)
  const date = getNowDate(now)
  const keys = dayKeys(id, date)
  if (keys.expiry * 1000 <= Date.now()) return
  await prepare(id, date, keys)
  const tx = redis.multi()
  if (type === 'reply') {
    if (user) tx.sAdd(keys.interactions, String(user)).expireAt(keys.interactions, keys.expiry)
    if (command) tx.hIncrBy(keys.counts, 'command_count', 1)
  } else {
    const hour = (now.getUTCHours() + 8) % 24
    const metric = type === 'receive' ? 'msg' : 'send'
    tx.hIncrBy(keys.counts, `${metric}_count`, 1)
      .hIncrBy(keys.counts, `${group ? 'group' : 'private'}_${metric}_count`, 1)
      .hIncrBy(keys.counts, `${metric}:${hour}`, 1)
    if (type === 'receive') {
      if (user) tx.sAdd(keys.users, String(user)).expireAt(keys.users, keys.expiry)
      if (group) tx.sAdd(keys.groups, String(group)).expireAt(keys.groups, keys.expiry)
    }
  }
  await tx.hIncrBy(keys.counts, 'version', 1).expireAt(keys.counts, keys.expiry)
    .zAdd(pending, { score: keys.start, value: keys.member }).exec()
}

async function snapshot (keys, time) {
  const [counts, user_count, group_count, interaction_count] = await redis.multi()
    .hGetAll(keys.counts).sCard(keys.users).sCard(keys.groups).sCard(keys.interactions).exec()
  if (!Object.keys(counts).length) return null
  const hours = metric => Array.from({ length: 24 }, (_, i) => Number(counts[`${metric}:${i}`]) || 0)
  const record = { time, user_count, group_count, interaction_count, hourly: hours('msg'), send_hourly: hours('send') }
  for (const key of totals) record[key] = Number(counts[key]) || 0
  if (counts.partial === '1') record.partial = true
  return { record, version: counts.version || '0' }
}

export async function readDAU (appid, date = getNowDate()) {
  const id = String(appid)
  const keys = dayKeys(id, date)
  await prepare(id, date, keys)
  const data = await snapshot(keys, date)
  if (!data) {
    initialized.delete(id)
    throw new Error('QQBot 当日统计尚未初始化')
  }
  return data.record
}

function readMonth (file) {
  if (!fs.existsSync(file)) return []
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!Array.isArray(rows) || rows.some(row => !dateRE.test(row?.time))) throw new Error('无效的 QQBot DAU 归档')
  return rows
}

export function readHistory (appid, base = directory()) {
  const id = String(appid)
  if (!/^\d+$/.test(id)) throw new Error('无效的 QQBot 账号')
  const dir = join(base, id)
  if (!fs.existsSync(dir)) return []
  const byDate = new Map()
  for (const file of fs.readdirSync(dir).filter(name => /^\d{4}-\d{2}\.json$/.test(name))) {
    for (const row of readMonth(join(dir, file))) byDate.set(row.time, row)
  }
  return [...byDate.values()].sort((a, b) => a.time.localeCompare(b.time))
}

function archive (id, record, base) {
  const dir = join(base, id)
  const file = join(dir, `${record.time.slice(0, 7)}.json`)
  const rows = readMonth(file).filter(row => row.time !== record.time)
  rows.push(record)
  rows.sort((a, b) => a.time.localeCompare(b.time))
  fs.mkdirSync(dir, { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(rows, null, '\t'), { mode: 0o600 })
  fs.renameSync(temp, file)
}

// 快照后若又有跨日回复写入，保留待归档标记，下次用新快照替换同一天。
const acknowledge = `
if (redis.call('HGET', KEYS[1], 'version') or '0') == ARGV[1] then
  redis.call('ZREM', KEYS[2], ARGV[2])
end
`

async function flush (today, base) {
  const start = Date.parse(`${today}T00:00:00+08:00`)
  const days = await redis.zRangeByScore(pending, 0, start - 1)
  let archived = 0
  for (const member of days) {
    const [id, date] = member.split(':')
    try {
      const keys = dayKeys(id, date)
      const data = await snapshot(keys, date)
      if (data) {
        archive(id, data.record, base)
        archived++
      } else {
        logger.warn('[Lain-plugin] 待归档的 QQBot DAU 已过期')
      }
      await redis.eval(acknowledge, { keys: [keys.counts, pending], arguments: [data?.version || '0', member] })
    } catch (error) {
      logger.error('[Lain-plugin] QQBot DAU 归档失败，保留待归档标记', error.message)
    }
  }
  return archived
}

let flushing
export function archivePending (today = getNowDate(), base = directory()) {
  flushing ??= flush(today, base).finally(() => { flushing = null })
  return flushing
}

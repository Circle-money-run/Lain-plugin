import fs from 'node:fs'
import { join } from 'node:path'
import moment from 'moment'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const METRIC_KEYS = ['user_count', 'group_count', 'msg_count', 'send_count']

export function getNowDate (now = new Date()) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
  const [{ value: month }, , { value: day }, , { value: year }] = dtf.formatToParts(now)
  return `${year}-${month}-${day}`
}

export function secondsUntilMidnight (now = new Date()) {
  const today = getNowDate(now)
  const nextMidnightMs = new Date(`${today}T23:59:59+08:00`).getTime() + 1000
  return Math.max(1, Math.ceil((nextMidnightMs - now.getTime()) / 1000))
}

export function createEmptyDAU (time = getNowDate()) {
  return {
    user_count: 0,
    group_count: 0,
    msg_count: 0,
    send_count: 0,
    user_cache: {},
    group_cache: {},
    time
  }
}

function readMonthFile (filePath) {
  if (!fs.existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function archiveDAUEntry (uin, entry, baseDir = join(process.cwd(), 'data', 'QQBotDAU')) {
  const id = String(uin ?? '').trim()
  if (!id || !entry || typeof entry !== 'object') return false
  const time = typeof entry.time === 'string' ? entry.time.trim() : ''
  if (!DATE_RE.test(time)) return false

  const record = {
    user_count: Number(entry.user_count) || 0,
    group_count: Number(entry.group_count) || 0,
    msg_count: Number(entry.msg_count) || 0,
    send_count: Number(entry.send_count) || 0,
    time
  }

  const userDir = join(baseDir, id)
  fs.mkdirSync(userDir, { recursive: true })
  const yearMonth = time.slice(0, 7)
  const filePath = join(userDir, `${yearMonth}.json`)
  const list = readMonthFile(filePath).filter(item => item && typeof item === 'object' && DATE_RE.test(item.time))
  const idx = list.findIndex(item => item.time === time)
  if (idx >= 0) list[idx] = record
  else list.push(record)
  list.sort((a, b) => a.time.localeCompare(b.time))
  fs.writeFileSync(filePath, JSON.stringify(list, null, '\t'), 'utf8')
  return true
}

export function archiveStaleDAU (dauMap = globalThis.lain?.DAU, baseDir = join(process.cwd(), 'data', 'QQBotDAU'), today = getNowDate()) {
  if (!dauMap || typeof dauMap !== 'object') return 0
  let count = 0
  for (const key of Object.keys(dauMap)) {
    const entry = dauMap[key]
    if (!entry?.time || entry.time >= today) continue
    try {
      if (archiveDAUEntry(key, entry, baseDir)) {
        delete dauMap[key]
        count++
      }
    } catch (error) {
      globalThis.logger?.error?.('保存DAU数据出错,key: ' + key, error)
    }
  }
  return count
}

export function loadYesterdayDAU (uin, today = getNowDate(), baseDir = join(process.cwd(), 'data', 'QQBotDAU')) {
  const id = String(uin ?? '').trim()
  if (!id) return null
  const yesterday = moment(today, 'YYYY-MM-DD').subtract(1, 'days')
  const yDate = yesterday.format('YYYY-MM-DD')
  const yMonth = yesterday.format('YYYY-MM')
  const list = readMonthFile(join(baseDir, id, `${yMonth}.json`))
  return list.find(v => v?.time === yDate) || null
}

export function computeAverageDAU (uin, today = getNowDate(), baseDir = join(process.cwd(), 'data', 'QQBotDAU')) {
  const id = String(uin ?? '').trim()
  const avg = { user_count: 0, group_count: 0, msg_count: 0, send_count: 0 }
  if (!id) return { dayCount: 0, avg }

  const curMonth = today.slice(0, 7)
  const prevMonth = moment(curMonth, 'YYYY-MM').subtract(1, 'months').format('YYYY-MM')
  const byDate = new Map()
  for (const ym of [curMonth, prevMonth]) {
    for (const item of readMonthFile(join(baseDir, id, `${ym}.json`))) {
      if (item && typeof item === 'object' && DATE_RE.test(item.time) && item.time < today) {
        byDate.set(item.time, item)
      }
    }
  }

  const recent = [...byDate.values()]
    .sort((a, b) => b.time.localeCompare(a.time))
    .slice(0, 30)

  const dayCount = recent.length
  if (dayCount > 0) {
    for (const key of METRIC_KEYS) {
      const sum = recent.reduce((acc, item) => acc + (Number(item[key]) || 0), 0)
      avg[key] = Math.floor(sum / dayCount)
    }
  }

  return { dayCount, avg }
}

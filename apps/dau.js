import fs from 'node:fs'
import { join } from 'node:path'
import schedule from 'node-schedule'
import _ from 'lodash'
import Cfg from '../lib/config/config.js'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import {
  archiveStaleDAU,
  computeAverageDAU,
  createEmptyDAU,
  getNowDate,
  loadYesterdayDAU
} from '../model/dau.js'

let dauScheduleRegistered = false
function ensureDAUSchedule () {
  if (dauScheduleRegistered) return
  dauScheduleRegistered = true
  const rule = new schedule.RecurrenceRule()
  rule.tz = 'Asia/Shanghai'
  rule.hour = 0
  rule.minute = 0
  rule.second = 0
  schedule.scheduleJob(rule, () => {
    if (Cfg.Other.QQBotdau) archiveStaleDAU()
  })
}

export class QQBotDAU extends plugin {
  constructor () {
    super({
      name: 'DAU',
      event: 'message',
      priority: 100,
      rule: [
        {
          reg: /^#QQBotDAU(pro)?/i,
          fnc: 'DAUStat'
        }
      ]
    })
    ensureDAUSchedule()
  }

  async DAUStat () {
    const pro = /^#QQBotDAUpro/i.test(this.e.msg.trim())
    const explicitUin = this.e.msg.replace(/^#QQBotDAU(pro)?/i, '').trim()
    const uin = String(explicitUin || this.e.self_id)
    if (!Cfg.Other.QQBotdau) {
      await this.reply('当前未开启 QQBot DAU 统计，请在 Config-other.yaml 中开启 QQBotdau', true)
      return true
    }

    const today = getNowDate()
    if (!lain.DAU) lain.DAU = {}
    if (lain.DAU[uin]?.time && lain.DAU[uin].time < today) {
      archiveStaleDAU()
      lain.DAU[uin] = await this.getDAU(uin)
    } else if (!lain.DAU[uin] && (this.e.adapter === 'QQBot' || Bot[uin]?.adapter === 'QQBot')) {
      lain.DAU[uin] = await this.getDAU(uin)
    }

    const dau = lain.DAU[uin]
    if (!dau) {
      await this.reply(`未找到账号 ${uin} 的 QQBot DAU 数据，请确认 AppID 或在 QQBot 会话中使用`, true)
      return true
    }

    const msg = [
      dau.time,
      `上行消息量: ${dau.msg_count}`,
      `下行消息量: ${dau.send_count}`,
      `上行消息人数: ${dau.user_count}`,
      `上行消息群数: ${dau.group_count}`,
      ''
    ]

    const baseDir = join(process.cwd(), 'data', 'QQBotDAU')
    const path = join(baseDir, uin)

    // 昨日 DAU
    const yesterday = loadYesterdayDAU(uin, today, baseDir)
    if (yesterday) {
      msg.push(
        yesterday.time,
        `上行消息量: ${yesterday.msg_count}`,
        `下行消息量: ${yesterday.send_count}`,
        `上行消息人数: ${yesterday.user_count}`,
        `上行消息群数: ${yesterday.group_count}`,
        ''
      )
    }

    const { dayCount, avg: totalDAU } = computeAverageDAU(uin, today, baseDir)
    if (dayCount > 0) {
      msg.push(
        `最近${numToChinese[dayCount] || dayCount}天平均DAU`,
        `上行消息量: ${totalDAU.msg_count}`,
        `下行消息量: ${totalDAU.send_count}`,
        `上行消息人数: ${totalDAU.user_count}`,
        `上行消息群数: ${totalDAU.group_count}`
      )
    } else {
      msg.push('暂无历史归档数据（次日零点后统计平均DAU）')
    }

    if (pro) {
      const monthRaw = {}
      if (fs.existsSync(path)) {
        const files = fs.readdirSync(path).filter(f => f.endsWith('.json')).sort()
        for (const file of files) {
          try {
            const parsed = JSON.parse(fs.readFileSync(join(path, file), 'utf8'))
            if (Array.isArray(parsed) && parsed.length) {
              monthRaw[file.replace('.json', '')] = parsed
            }
          } catch {}
        }
      }

      // 将当日实时 DAU 合并到对应月份，保证首日（尚无历史归档文件）也能正常出图
      const curMonth = String(dau.time || today).slice(0, 7)
      const todayEntry = {
        user_count: Number(dau.user_count) || 0,
        group_count: Number(dau.group_count) || 0,
        msg_count: Number(dau.msg_count) || 0,
        send_count: Number(dau.send_count) || 0,
        time: dau.time || today
      }
      const existing = Array.isArray(monthRaw[curMonth]) ? monthRaw[curMonth].filter(item => item?.time !== todayEntry.time) : []
      existing.push(todayEntry)
      existing.sort((a, b) => String(a.time).localeCompare(String(b.time)))
      monthRaw[curMonth] = existing

      const data = {}
      _.each(monthRaw, (v, k) => {
        const coldata = []
        const linedata = []
        _.each(v, day => {
          coldata.push(
            { name: '上行消息人数', count: Number(day.user_count) || 0, time: day.time },
            { name: '上行消息群数', count: Number(day.group_count) || 0, time: day.time }
          )
          linedata.push(
            { linename: '上行消息量', linecount: Number(day.msg_count) || 0, time: day.time },
            { linename: '下行消息量', linecount: Number(day.send_count) || 0, time: day.time }
          )
        })
        data[k] = [linedata, coldata]
      })

      totalDAU.days = numToChinese[dayCount] || dayCount
      totalDAU.title = dayCount > 0 ? `最近${totalDAU.days}日平均DAU` : '暂无历史平均DAU'
      const renderdata = {
        saveId: uin,
        daus: JSON.stringify(data),
        totalDAU,
        todayDAU: dau,
        monthly: _.keys(data).sort().reverse(),
        nickname: Bot[uin]?.nickname || uin,
        avatar: Bot[uin]?.avatar || '',
        tplFile: `${process.cwd()}/plugins/Lain-plugin/resources/DAU/index.html`,
        pluResPath: `${process.cwd()}/plugins/Lain-plugin/resources/DAU`,
        _res_Path: `${process.cwd()}/plugins/genshin/resources/`
      }
      try {
        const img = await puppeteer.screenshot('DAU', renderdata)
        if (img) {
          await this.reply(img)
          return true
        }
      } catch (error) {
        logger.error('[Lain-plugin] 渲染 QQBotDAUpro 图表失败：', error?.message || error)
      }
      await this.reply(`图表渲染失败，已回退文本统计：\n${msg.join('\n')}`, true)
      return true
    }

    await this.reply(msg.join('\n'), true)
    return true
  }

  async getDAU (uin = this.e.self_id) {
    const id = String(uin)
    const time = getNowDate()
    const msg_count = Number(await redis.get(`QQBotDAU:msg_count:${id}`)) || 0
    const send_count = Number(await redis.get(`QQBotDAU:send_count:${id}`)) || 0
    let data = await redis.get(`QQBotDAU:${id}`)
    if (data) {
      data = JSON.parse(data)
      if (!data.time || data.time === time) {
        data.msg_count = msg_count
        data.send_count = send_count
        data.time = time
        return data
      }
    }
    return createEmptyDAU(time)
  }

  getNowDate () {
    return getNowDate()
  }

  Task () {
    archiveStaleDAU()
  }
}

const numToChinese = {
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '七',
  8: '八',
  9: '九',
  10: '十',
  11: '十一',
  12: '十二',
  13: '十三',
  14: '十四',
  15: '十五',
  16: '十六',
  17: '十七',
  18: '十八',
  19: '十九',
  20: '二十',
  21: '二十一',
  22: '二十二',
  23: '二十三',
  24: '二十四',
  25: '二十五',
  26: '二十六',
  27: '二十七',
  28: '二十八',
  29: '二十九',
  30: '三十'
}

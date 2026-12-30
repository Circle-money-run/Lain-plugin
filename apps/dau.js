import schedule from 'node-schedule'
import Cfg from '../lib/config/config.js'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import { archivePending, dauCommand, getNowDate, readDAU, readHistory } from '../model/dau.js'
import { buildDAUReport } from '../model/dauReport.js'
import { command, modeFor } from '../adapter/QQBot/markdown.js'

function onlineAccounts () {
  return [...new Set(Bot.adapter.map(String))].filter(id => /^\d+$/.test(id) && Bot[id]?.adapter === 'QQBot')
}

async function rollover () {
  if (!Cfg.Other.QQBotdau) return
  try {
    await archivePending()
    const today = getNowDate()
    await Promise.all(onlineAccounts().map(id => readDAU(id, today)))
  } catch (error) {
    logger.error('[Lain-plugin] QQBot DAU 初始化或补归档失败', error.message)
  }
}

function chartData (report, id, title) {
  const data = {}
  const todayDAU = report.days.at(-1)
  const hourly = todayDAU.hourly.flatMap((count, i) => {
    const time = String(i).padStart(2, '0') + ':00'
    return [
      { time, name: '上行消息', count },
      { time, name: '下行消息', count: todayDAU.send_hourly[i] }
    ]
  })
  for (const day of report.days) {
    const month = day.time.slice(0, 7)
    const [messages, contacts] = data[month] ??= [[], []]
    messages.push(
      { linename: '上行消息量', linecount: day.msg_count, time: day.time },
      { linename: '下行消息量', linecount: day.send_count, time: day.time }
    )
    contacts.push(
      { name: '上行消息人数', count: day.user_count, time: day.time },
      { name: '上行消息群数', count: day.group_count, time: day.time }
    )
  }
  const pluResPath = process.cwd() + '/plugins/Lain-plugin/resources/DAU'
  return {
    saveId: id || 'all', nickname: title, avatar: id ? Bot[id]?.avatar || '' : '',
    totalDAU: report.totalDAU, todayDAU, hourly: JSON.stringify(hourly),
    monthly: Object.keys(data).sort().reverse(), daus: JSON.stringify(data),
    tplFile: pluResPath + '/index.html', pluResPath,
    _res_Path: process.cwd() + '/plugins/genshin/resources/'
  }
}

let job
export class QQBotDAU extends plugin {
  constructor () {
    super({
      name: 'DAU', event: 'message', priority: 100,
      rule: [{ reg: dauCommand, fnc: 'DAUStat' }]
    })
    if (!job) {
      job = schedule.scheduleJob({ tz: 'Asia/Shanghai', hour: 0, minute: 0, second: 0 }, rollover)
      void rollover()
    }
  }

  async DAUStat () {
    const match = this.e.msg.trim().match(dauCommand)
    if (!match) return false
    const [, pro, target] = match
    if (!Cfg.Other.QQBotdau) return this.reply('请在 Config-other.yaml 中开启 QQBotdau', true)
    const all = target === '汇总' || target === '全部'
    const current = this.e.adapter === 'QQBot' ? String(this.e.self_id) : ''
    if (!target && !current) return this.reply('请在 QQBot 会话中查询，或由主人使用 #dau AppID', true)
    if (!this.e.isMaster && (all || (target && target !== current))) {
      return this.reply('只有主人可以跨账号查询或汇总 DAU', true)
    }
    const id = all ? null : target || current
    const ids = all ? onlineAccounts() : [id]
    if (!ids.length || (id && Bot[id]?.adapter !== 'QQBot')) return this.reply('未找到在线的 QQBot 账号', true)
    const title = all ? 'QQBot 汇总（' + ids.length + ' 个账号）' : Bot[id].nickname || id
    let report
    try {
      const today = getNowDate()
      await archivePending(today)
      const accounts = await Promise.all(ids.map(async id => ({
        current: await readDAU(id, today), history: readHistory(id)
      })))
      report = buildDAUReport(today, accounts, title)
    } catch (error) {
      logger.error('[Lain-plugin] 读取 QQBot DAU 失败', error.message)
      return this.reply('读取统计失败，请检查 Redis 和 DAU 历史归档', true)
    }
    if (pro) {
      let image
      try {
        image = await puppeteer.screenshot('DAU', chartData(report, id, title))
      } catch (error) {
        logger.error('[Lain-plugin] 渲染 QQBotDAUpro 图表失败', error.message)
      }
      if (image) return this.reply(image)
      return this.reply('图表渲染失败，已回退文本统计：\n' + report.text, true)
    }
    const chart = all ? '#daupro汇总' : target ? `#daupro ${target}` : '#daupro'
    const fallbackText = `${report.text}\n\n发送 ${chart} 查看详细图表`
    const mode = modeFor(this.e.bot?.config?.markdown || {}, null, this.e)
    if (current && (mode === 'auto' || mode === 'raw')) {
      const scene = this.e.group_id ? 'group' : 'private'
      const suffix = all ? '汇总' : target ? ` ${target}` : ''
      const content = this.e.bot?.config?.button?.priority === 'off' ? report.markdown
        : `${report.markdown}\n\n***\n\n${command('详细图表', chart, false, false, scene)} ｜ ${command('刷新', '#dau' + suffix, false, false, scene)}`
      return this.reply({ type: 'markdown', markdownMode: 'raw', content, fallbackText }, true)
    }
    return this.reply(fallbackText, true)
  }
}

const metrics = ['user_count', 'group_count', 'msg_count', 'send_count']
const dailyMetrics = [...metrics, 'interaction_count', 'command_count',
  'group_msg_count', 'private_msg_count', 'group_send_count', 'private_send_count']

function sum (rows, keys = metrics) {
  const result = {}
  for (const key of keys) {
    result[key] = rows.reduce((total, row) => total + (Number(row[key]) || 0), 0)
  }
  return result
}

function average (history, since, days) {
  const rows = history.filter(day => day.time >= since)
  const avg = sum(rows)
  if (rows.length) {
    for (const key of metrics) avg[key] = Number((avg[key] / rows.length).toFixed(1))
  }
  return { avg, complete: rows.length === days }
}

function reportMarkdown (lines) {
  const title = lines[0].replace(/[\r\n]+/g, ' ').replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char])
    .replace(/[\\`*_~\[\]!#|]/g, '\\$&')
  let comparison = false
  const body = lines.slice(2).flatMap(line => {
    const heading = /^\n━━ (.+) ━━$/.exec(line)
    if (heading) {
      comparison = heading[1] === '昨日对比'
      return comparison ? [`\n## ${heading[1]}\n`, '| 指标 | 昨日 → 今日 |', '| --- | --- |'] : [`\n## ${heading[1]}\n`]
    }
    const [label, value] = line.split('　')
    return comparison ? `| ${label} | ${value} |` : `- ${label}：**${value}**`
  })
  return [`# ${title}`, '', `> ${lines[1]} · 北京时间`, ...body].join('\n')
}

export function buildDAUReport (today, accounts, title) {
  const current = accounts.map(account => account.current)
  const dau = { time: today, ...sum(current, dailyMetrics) }
  for (const key of ['hourly', 'send_hourly']) {
    dau[key] = Array.from({ length: 24 }, (_, i) => current.reduce((n, row) => n + (Number(row[key]?.[i]) || 0), 0))
  }

  // 先按日期汇总，再按有记录的自然日计算均值；今日只取实时数据。
  const byDate = new Map()
  for (const { history } of accounts) {
    for (const row of history) {
      if (row.time >= today) continue
      if (!byDate.has(row.time)) byDate.set(row.time, [])
      byDate.get(row.time).push(row)
    }
  }
  const history = [...byDate.keys()].sort().map(time => ({ time, ...sum(byDate.get(time)) }))
  const daysAgo = n => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10)
  const yesterday = history.find(day => day.time === daysAgo(1))
  const week = average(history, daysAgo(7), 7)
  const month = average(history, daysAgo(30), 30)
  const days = [...history, dau]
  const best = days.reduce((a, b) => a.user_count >= b.user_count ? a : b)
  const total = sum(days)

  dau.partial = current.some(row => row.partial)
  const lines = [
    `${title} · 每日数据统计`, today,
    '\n━━ 今日概览 ━━',
    `活跃用户　${dau.user_count} 人`,
    `活跃群聊　${dau.group_count} 个`,
    `互动用户　${dau.interaction_count} 人`,
    `有效指令　${dau.command_count} 次`,
    '\n━━ 消息统计 ━━',
    `上行消息　${dau.msg_count} 条`,
    `下行消息　${dau.send_count} 条`,
    `消息总量　${dau.msg_count + dau.send_count} 条`
  ]
  if (!dau.partial && dau.group_msg_count + dau.private_msg_count === dau.msg_count &&
      dau.group_send_count + dau.private_send_count === dau.send_count && dau.msg_count + dau.send_count > 0) {
    lines.push(`群聊合计　${dau.group_msg_count + dau.group_send_count} 条`,
      `私聊合计　${dau.private_msg_count + dau.private_send_count} 条`)
  }
  if (yesterday) {
    lines.push(
      '\n━━ 昨日对比 ━━',
      `活跃用户　${yesterday.user_count} → ${dau.user_count}`,
      `活跃群聊　${yesterday.group_count} → ${dau.group_count}`,
      `上行消息　${yesterday.msg_count} → ${dau.msg_count}`,
      `下行消息　${yesterday.send_count} → ${dau.send_count}`
    )
  }
  lines.push(
    '\n━━ 历史记录 ━━',
    `累计统计　${days.length} 天`,
    `累计上行　${total.msg_count} 条`,
    `累计下行　${total.send_count} 条`,
    `最高日活　${best.user_count} 人`,
    `记录日期　${best.time}`
  )
  if (week.complete) lines.push(`近 7 天日均活跃　${week.avg.user_count} 人`)
  if (month.complete) lines.push(`近 30 天日均活跃　${month.avg.user_count} 人`)

  const totalDAU = month.complete ? { ...month.avg, title: '近 30 天日均' }
    : week.complete ? { ...week.avg, title: '近 7 天日均' }
      : yesterday ? { ...yesterday, title: '昨日统计' } : null
  return {
    text: lines.join('\n'),
    markdown: reportMarkdown(lines),
    days,
    totalDAU
  }
}

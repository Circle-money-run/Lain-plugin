import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function readPackage (root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) || {}
  } catch {
    console.warn('[Lain] 无法读取版本信息，请检查 package.json')
    return {}
  }
}

// 先转义日志内容，仅允许由此处生成的高亮标签。
function formatLine (text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\(\[[\da-f]+\]\([^)]+\)\)/gi, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]|shamrock|QQBot|QQGuild|ComWechat|WeXin|stdin|fix[：:]|feat[：:]|ⁿᵉʷ/gi,
      (match, code, bold, label) => {
        if (match === 'ⁿᵉʷ') return '<span class="new"></span>'
        if (bold || label) return `<span class="strong">${bold || label}</span>`
        return `<span class="cmd">${code || match}</span>`
      })
}

export function parseChangelog (text, versionCount = 5) {
  const sections = []
  let section, group
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const heading = /^#{1,3}\s+\[?(未发布|unreleased|v?\d+(?:\.\d+)+(?:[-+~][\w.+~-]+)?)\]?(?:\([^)]*\))?(?:\s+.*)?$/i.exec(line)
    if (heading) {
      section = { version: heading[1].replace(/^v/i, ''), logs: [] }
      group = null
    } else if (/^#{1,2}\s/.test(line)) {
      section = null
    } else if (section && /^###\s+/.test(line)) {
      group = { title: line.slice(3).trim(), logs: [] }
    } else if (section && /^[-*]\s+\S/.test(line)) {
      if (!section.logs.length) {
        if (sections.length >= versionCount) break
        sections.push(section)
      }
      group ??= { title: '', logs: [] }
      if (!group.logs.length) section.logs.push(group)
      group.logs.push(formatLine(line.slice(1).trim()))
    }
  }
  return sections
}

function readLogFile (root, versionCount = 5) {
  const version = readPackage(root).version
  const currentVersion = typeof version === 'string' && /^[\w.+~-]+$/.test(version) ? version : '未知'
  try {
    const text = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
    return { currentVersion, changelogs: parseChangelog(text, versionCount) }
  } catch {
    console.warn('[Lain] 更新日志读取失败，请检查 CHANGELOG.md')
    return { currentVersion, changelogs: [] }
  }
}

const host = readPackage(process.cwd())
const { currentVersion, changelogs } = readLogFile(fileURLToPath(new URL('../', import.meta.url)))

export default {
  isMiao: Boolean(host.dependencies?.sequelize),
  version: currentVersion,
  yunzai: host.version,
  changelogs,
  readLogFile
}

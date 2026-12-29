import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import template from 'art-template'
import Version, { parseChangelog } from './model/version.js'
import pkg from './package.json' with { type: 'json' }

const file = path => fileURLToPath(new URL(path, import.meta.url))
const render = changelogs => template(file('resources/help/version-info.html'), {
  currentVersion: Version.version, changelogs, name: 'Lain', sys: {},
  elemLayout: file('resources/common/layout/elem.html')
})

test('真实插件版本与更新日志可通过实际布局渲染', () => {
  assert.equal(Version.version, pkg.version)
  const html = render(Version.changelogs.slice(0, 2))
  assert.ok(html.includes(`当前版本 ${pkg.version}`))
  assert.match(html, /Account.yaml/)
  assert.match(html, /ICQQ多开/)
})

test('未发布、无分组列表、链接标题、末段和数量限制', () => {
  const source = `### 前言
- 忽略
## 未发布
### <script>标题</script>
- <img src=x> **重点**
## [1.7.2](url) (2024-09-21)
* 修复
## v1.6.0
- 末条`
  const logs = parseChangelog(source.replaceAll('\n', '\r\n'))
  assert.deepEqual(logs.map(x => x.version), ['未发布', '1.7.2', '1.6.0'])
  assert.equal(logs.at(-1).logs[0].logs[0], '末条')
  for (const limit of [0, 1, 2]) assert.deepEqual(parseChangelog(source, limit), logs.slice(0, limit))
  const html = render(logs)
  assert.doesNotMatch(html, /<script>|<img|当前版本 未发布/)
  assert.match(html, /<span class="strong">重点<\/span>/)
})

test('空日志仍显示插件版本', () => {
  const html = render(parseChangelog('## 未发布'))
  assert.ok(html.includes(`当前版本 ${pkg.version}`))
  assert.match(html, /暂无更新日志/)
})

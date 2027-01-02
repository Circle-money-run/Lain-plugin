import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import YAML from 'yaml'
import { supportGuoba } from '../guoba.support.js'
import { createConfigInfo } from '../lib/config/guoba.js'

const Result = {
  ok: (data, message) => ({ ok: true, message }),
  error: message => ({ ok: false, message })
}

const sample = `smallbtn: true
token:
  102030405: # 保留未加引号的账号和注释
    appid: 102030405
    secret: fixture-only
    token: old-fixture
    model: "2"
    smallbtn: false
    intents: [INTERACTION]
    markdown:
      mode: auto
      type: 2
    other:
      inputNotify: 17
      reserved: keep
  "102030406":
    appid: "102030406"
    other:
      inputNotify: false
`

function panel (context, text = sample) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'lain-guoba-'))
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.cpSync(new URL('../config/defSet/', import.meta.url), dir, { recursive: true })
  const path = join(dir, 'token.yaml')
  fs.writeFileSync(path, text)
  const info = createConfigInfo(dir)
  const read = () => fs.readFileSync(path, 'utf8')
  const save = data => info.setConfigData(data, { Result })
  return { path, read, save, load: info.getConfigData, account: () => YAML.parse(read()).token['102030405'] }
}

test('锅巴子表单按 AppID 回填，完整提交不会改写旧配置或回显密钥', context => {
  const { load, read, save } = panel(context)
  const { schemas } = supportGuoba().configInfo
  const form = schemas.find(item => item.field === 'QQBot.accounts')
  assert.equal(form.component, 'GSubForm')
  const data = load()
  const [first, second] = data.QQBot.accounts
  assert.deepEqual(Object.keys(first), form.componentProps.schemas.map(item => item.field).filter(Boolean))
  assert.equal(first.appid, '102030405')
  assert.equal(first.model, 2)
  assert.equal(first['markdown.mode'], 'auto')
  assert.equal(first['other.inputNotify'], 17)
  assert.equal(second['other.inputNotify'], 0)
  assert.equal(second.mode, 'websocket')
  assert.equal(second.port, 8080)
  assert.equal(second.path, '/qqbot/webhook')
  assert.equal(second.newapi, true)
  assert.equal(second.maxRetry, 10)
  assert.doesNotMatch(JSON.stringify(data.QQBot), /secret|fixture|reserved|token/)
  assert.equal(save(data).ok, true)
  assert.equal(read(), sample)
})

test('多个账号的空订阅互不影响，修改后按锅巴的 JSON 提交格式回读', context => {
  const { load, save } = panel(context, sample.replace('    intents: [INTERACTION]\n', ''))
  const data = load()
  data.QQBot.accounts[0].intents.push('INTERACTION')
  assert.deepEqual(data.QQBot.accounts[1].intents, [])
  assert.deepEqual(load().QQBot.accounts[0].intents, [])
  assert.equal(save(JSON.parse(JSON.stringify(data))).ok, true)
  assert.deepEqual(load().QQBot.accounts.map(row => row.intents), [['INTERACTION'], []])
})

test('修改连接设置，按账号合并并保留未知字段、注释及另一个账号', context => {
  const { load, read, save, account } = panel(context)
  const data = load()
  const connection = { model: 1, mode: 'webhook', path: '/bot/callback', allMsg: true, sandbox: true, newapi: false, maxRetry: 0 }
  Object.assign(data.QQBot.accounts[0], {
    ...connection,
    port: '2955',
    intents: ['INTERACTION', 'MESSAGE_AUDIT', 'INTERACTION'],
    secret: 'ignored',
    token: 'ignored',
    reserved: 'ignored'
  })
  data.QQBot.accounts.reverse()
  const result = save(data)
  assert.equal(result.ok, true, result.message)
  assert.match(result.message, /#Lain强制重连QQBot/)
  const before = YAML.parse(sample)
  assert.deepEqual(account(), {
    ...before.token['102030405'],
    ...connection,
    port: 2955,
    intents: ['INTERACTION', 'MESSAGE_AUDIT']
  })
  assert.match(read(), /102030405:\s+# 保留/)
  assert.deepEqual(YAML.parse(read()).token['102030406'], before.token['102030406'])
  assert.equal(save({ 'QQBot.accounts': [{ appid: '102030405', intents: [], model: 3 }] }).ok, true)
  assert.deepEqual(account().intents, [])
  assert.equal(load().QQBot.accounts[0].model, 3)
})

test('兼容点号键、嵌套对象和旧开关，保存消息设置无需重连', context => {
  const { save, account, load } = panel(context)
  const edit = fields => save({ QQBot: { accounts: [{ appid: '102030405', ...fields }] } })
  const result = edit({
    smallbtn: 'inherit',
    'markdown.mode': 'numeric',
    'markdown.type': 4,
    other: { Prefix: false, inputNotify: 60, QQ: '123456', Tips: '免费使用\n请勿付费', 'Tips-GroupId': '1234567' }
  })
  assert.equal(result.ok, true, result.message)
  assert.doesNotMatch(result.message, /强制重连QQBot/)
  assert.equal(Object.hasOwn(account(), 'smallbtn'), false)
  assert.deepEqual(account().markdown, { type: 4 })
  assert.deepEqual(account().other, {
    reserved: 'keep', Prefix: false, inputNotify: 60, QQ: 123456, Tips: '免费使用\n请勿付费', 'Tips-GroupId': '1234567'
  })
  assert.equal(edit({ 'other.QQ': '0', 'other.Tips': '开启', 'other.Tips-GroupId': '0', 'other.inputNotify': false }).ok, true)
  assert.equal(account().other.QQ, undefined)
  assert.equal(account().other.Tips, true)
  assert.equal(account().other['Tips-GroupId'], '')
  assert.equal(account().other.inputNotify, 0)
  assert.equal(edit({ 'other.Tips': '关闭', 'other.inputNotify': true }).ok, true)
  assert.equal(account().other.Tips, false)
  assert.equal(load().QQBot.accounts[0]['other.inputNotify'], 30)
})

test('合并转发默认不写入旧配置，按账号保存且不要求重连', context => {
  const { load, read, save, account } = panel(context)
  const key = 'other.forwardMethod'
  const initial = load()
  assert.deepEqual(initial.QQBot.accounts.map(row => row[key]), ['compat', 'compat'])
  assert.equal(save(initial).ok, true)
  assert.equal(read(), sample)
  const edit = mode => save({ 'QQBot.accounts': [{ appid: '102030405', [key]: mode }] })
  const result = edit('image')
  assert.equal(result.ok, true, result.message)
  assert.doesNotMatch(result.message, /强制重连/)
  assert.equal(account().other.forwardMethod, 'image')
  assert.deepEqual(load().QQBot.accounts.map(row => row[key]), ['image', 'compat'])
  const previous = read()
  assert.equal(edit('card').ok, true)
  assert.equal(account().other.forwardMethod, 'card')
  const afterCard = read()
  assert.equal(edit('url').ok, true)
  assert.equal(account().other.forwardMethod, 'url')
  const afterUrl = read()
  assert.equal(edit('link').ok, false)
  assert.equal(read(), afterUrl)
  assert.notEqual(previous, afterCard)
})

test('锅巴可设置转发网页，默认关闭且拒绝字符串开关与无效有效期', context => {
  const { path, load, save } = panel(context)
  const serverPath = join(dirname(path), 'Config-Server.yaml')
  const before = fs.readFileSync(serverPath, 'utf8')
  assert.equal(load().Server.forward.enabled, false)
  assert.equal(load().Server.forward.ttlHours, 24)
  assert.equal(save({ 'Server.forward.enabled': 'true' }).ok, false)
  assert.equal(save({ 'Server.forward.ttlHours': 169 }).ok, false)
  assert.equal(fs.readFileSync(serverPath, 'utf8'), before)
  assert.equal(save({ Server: { baseUrl: 'https://bot.example.test', forward: { enabled: true, ttlHours: 48 } } }).ok, true)
  assert.deepEqual(load().Server.forward, { enabled: true, ttlHours: 48 })
  assert.equal(save({ 'Server.forward.enabled': false }).ok, true)
  assert.deepEqual(load().Server.forward, { enabled: false, ttlHours: 48 })
})

test('保存转发方式后，配置监听同时热更新 QQBot 和 QQGuild', { timeout: 10000 }, async context => {
  const root = fs.mkdtempSync(join(tmpdir(), 'lain-reload-'))
  const pluginConfig = join(root, 'plugins/Lain-plugin/config')
  const dir = join(pluginConfig, 'config')
  fs.cpSync(new URL('../config/defSet/', import.meta.url), dir, { recursive: true })
  fs.mkdirSync(join(pluginConfig, 'defSet'))
  fs.copyFileSync(join(dir, 'token.yaml'), join(pluginConfig, 'defSet/token.yaml'))
  fs.writeFileSync(join(dir, 'token.yaml'), sample)
  const cwd = process.cwd()
  const previousBot = globalThis.Bot
  const previousLogger = globalThis.logger
  const stub = source => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true })
  const hooks = registerHooks({
    resolve (name, parent, next) {
      if (parent.parentURL?.endsWith('/lib/config/config.js?forward-test')) {
        if (name === './accounts.js') return stub('export const accounts = { file: "unused-account", init () {} }')
        if (name.endsWith('/ICQQ/store.js')) return stub('export const icqqStore = { file: "unused-icqq", init () {} }')
        if (name === '../common/common.js') return stub('export default {}')
      }
      return next(name, parent)
    }
  })
  let cfg
  try {
    process.chdir(root)
    const qq = { adapter: 'QQBot', config: {} }
    const guild = { adapter: 'QQGuild', config: {} }
    const other = { adapter: 'QQBot', config: {} }
    globalThis.Bot = { 102030405: qq, qg_102030405: guild, 102030406: other }
    let reloaded
    globalThis.logger = { mark: () => queueMicrotask(() => reloaded?.()), error: context.mock.fn() }
    cfg = (await import('../lib/config/config.js?forward-test')).default
    cfg.change_token()
    assert.equal(qq.config.other.forwardMethod, 'compat')
    assert.equal(guild.config.other.forwardMethod, 'compat')
    await once(cfg.watcher['config.token'], 'ready')
    const updated = new Promise(resolve => { reloaded = resolve })
    const info = createConfigInfo(dir)
    const result = info.setConfigData({ 'QQBot.accounts': [{ appid: '102030405', 'other.forwardMethod': 'merge' }] }, { Result })
    assert.equal(result.ok, true, result.message)
    await Promise.race([updated, new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('token.yaml 未触发热更新')), 6000)
      context.after(() => clearTimeout(timer))
    })])
    assert.equal(globalThis.logger.error.mock.callCount(), 0)
    assert.equal(qq.config.other.forwardMethod, 'merge')
    assert.equal(guild.config.other.forwardMethod, 'merge')
    assert.equal(other.config.other.forwardMethod, 'compat')
  } finally {
    await Promise.all(Object.values(cfg?.watcher ?? {}).map(watcher => watcher.close?.()))
    hooks.deregister()
    process.chdir(cwd)
    globalThis.Bot = previousBot
    globalThis.logger = previousLogger
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('拒绝未知账号、重复行和无效参数，校验失败时整份表单均不落盘', context => {
  const { save, read, load } = panel(context)
  const appid = '102030405'
  for (const fields of [
    { appid: '404' }, { path: 'https://example.org/path' }, { path: '/a?b' }, { path: '/a b' },
    { port: 0 }, { port: 65536 }, { port: 1.5 }, { mode: 'http' }, { model: 4 }, { sandbox: 'false' },
    { intents: 'INTERACTION' }, { intents: ['INVALID'] }, { maxRetry: -1 },
    { 'other.inputNotify': 61 }, { 'other.Tips-GroupId': 'abc' }, { 'other.QQ': '10000' }
  ]) {
    const result = save({ 'QQBot.smallbtn': false, 'QQBot.accounts': [{ appid, ...fields }] })
    assert.equal(result.ok, false, JSON.stringify(fields))
    assert.doesNotMatch(result.message, /fixture/)
    assert.equal(read(), sample)
  }
  assert.equal(save({ 'QQBot.accounts': [{ appid }, { appid }] }).ok, false)
  assert.match(save({ 'QQBot.accounts': [] }).message, /刷新/)
  assert.equal(load().QQBot.accounts.length, 2)
  assert.equal(read(), sample)
  assert.deepEqual(panel(context, 'token:\n').load().QQBot.accounts, [])
})

test('锅巴删除一行并修改保留账号，刷新后仅保留未删除的账号、密钥和注释', context => {
  const { load, read, save, account } = panel(context)
  const data = load()
  data.QQBot.accounts.pop()
  data.QQBot.accounts[0].port = 8081
  const result = save(JSON.parse(JSON.stringify(data)))
  assert.equal(result.ok, true, result.message)
  assert.match(result.message, /已删除 1 个 QQBot.*重启/)
  assert.doesNotMatch(result.message, /自动生效|强制重连/)
  assert.deepEqual(load().QQBot.accounts.map(row => row.appid), ['102030405'])
  assert.deepEqual(account(), { ...YAML.parse(sample).token['102030405'], port: 8081 })
  assert.match(read(), /# 保留未加引号的账号和注释/)
  assert.doesNotMatch(read(), /102030406|accountVersion/)
})

test('锅巴点号键提交可删除数字键账号和最后一行，清空后可再次保存', context => {
  const { load, read, save } = panel(context)
  const removeFirst = () => {
    const { accounts, accountVersion } = load().QQBot
    return save({ 'QQBot.accounts': accounts.slice(1), 'QQBot.accountVersion': accountVersion })
  }
  assert.equal(removeFirst().ok, true)
  assert.doesNotMatch(read(), /102030405|fixture/)
  assert.deepEqual(load().QQBot.accounts.map(row => row.appid), ['102030406'])
  assert.equal(removeFirst().ok, true)
  assert.deepEqual(YAML.parse(read()), { smallbtn: true, token: {} })
  assert.deepEqual(load().QQBot.accounts, [])
  assert.equal(save(load()).ok, true)
})

test('同一锅巴页面可连续修改设置、删除账号后继续修改剩余账号', context => {
  const { load, save, account } = panel(context)
  const data = load()
  const row = data.QQBot.accounts[0]
  row.port = 9100
  assert.equal(save(data).ok, true)
  assert.equal(account().port, 9100)
  row['other.forwardMethod'] = 'image'
  assert.equal(save(data).ok, true)
  assert.equal(account().other.forwardMethod, 'image')
  data.QQBot.accounts.pop()
  assert.equal(save(data).ok, true)
  row.port = 9200
  assert.equal(save(data).ok, true)
  assert.equal(account().port, 9200)
  assert.equal(load().QQBot.accounts.length, 1)
})

test('局部提交、缺少列表和无效行不会误删，旧页面不能删除新增账号', context => {
  const { load, read, save, path } = panel(context)
  const stale = load()
  stale.QQBot.accounts[0].port = 9100
  const invalid = load()
  invalid.QQBot.accounts.pop()
  invalid.QQBot.accounts[0].port = -1
  assert.equal(save(invalid).ok, false)
  assert.equal(save({ QQBot: { accountVersion: stale.QQBot.accountVersion } }).ok, true)
  assert.equal(save({ QQBot: { ...stale.QQBot, accounts: null } }).ok, false)
  assert.equal(read(), sample)
  fs.appendFileSync(path, '  102030407:\n    appid: 102030407\n')
  const latest = read()
  for (const accounts of [stale.QQBot.accounts, []]) {
    const result = save({ QQBot: { ...stale.QQBot, accounts } })
    assert.equal(result.ok, false)
    assert.match(result.message, /账号列表已变更.*刷新/)
    assert.equal(read(), latest)
  }
  assert.equal(load().QQBot.accounts.length, 3)
})

test('版本号挂在 QQBot 分组标记上，不渲染输入框，按锅巴嵌套提交后可删除账号', context => {
  const { schemas } = supportGuoba().configInfo
  assert.deepEqual(schemas.filter(item => item.field === 'QQBot.accountVersion'), [
    { component: 'SOFT_GROUP_BEGIN', label: 'QQBot', field: 'QQBot.accountVersion' }
  ])
  const { load, read, save } = panel(context)
  const data = load()
  assert.equal(typeof data.QQBot.accountVersion, 'string')
  // 模拟 SchemaForm.collect() 的嵌套对象与 PluginController.flattenConfigData()
  const model = { QQBot: { accounts: data.QQBot.accounts.slice(1), accountVersion: data.QQBot.accountVersion } }
  const flat = {}
  for (const item of schemas) {
    if (item.field === 'QQBot.accounts') flat[item.field] = model.QQBot.accounts
    if (item.field === 'QQBot.accountVersion') flat[item.field] = model.QQBot.accountVersion
  }
  const result = save(flat)
  assert.equal(result.ok, true, result.message)
  assert.match(result.message, /已删除 1 个/)
  assert.doesNotMatch(read(), /accountVersion|102030405/)
  assert.match(read(), /102030406/)
})

test('批量移除只删除面板展示的账号，保留其他配置', context => {
  const { load, read, save } = panel(context, sample + '  local-name:\n    appid: "102030407"\n')
  const data = load()
  data.QQBot.accounts = []
  const result = save(data)
  assert.equal(result.ok, true, result.message)
  assert.match(result.message, /已删除 2 个/)
  assert.deepEqual(YAML.parse(read()).token, { 'local-name': { appid: '102030407' } })
})

test('锅巴按旧版全局设置回填群提示，单个账号可独立关闭并清除群号', context => {
  globalThis.Bot = { lain: { cfg: { QQBotTips: true, QQBotGroupId: 1234567 } } }
  context.after(() => { delete globalThis.Bot })
  const { save, load, read, account } = panel(context)
  const data = load()
  const [row] = data.QQBot.accounts
  assert.equal(row['other.Tips'], '开启')
  assert.equal(row['other.Tips-GroupId'], '1234567')
  assert.equal(save(data).ok, true)
  assert.equal(read(), sample)
  row['other.Tips'] = '关闭'
  row['other.Tips-GroupId'] = '0'
  assert.equal(save(data).ok, true)
  assert.equal(account().other.Tips, false)
  assert.equal(account().other['Tips-GroupId'], '')
  assert.deepEqual(load().QQBot.accounts.map(row => row['other.Tips']), ['关闭', '开启'])
})

async function loadQQBot (context, config, sdk) {
  const stub = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
  const hooks = registerHooks({
    resolve (name, parent, next) {
      if (name.endsWith('/config/config.js')) return stub('export default { Other: {}, bot: {} }')
      if (name.endsWith('/common/common.js')) return stub('export default { info () {}, recvMsg: async () => {} }')
      if (name === './plugins.js') return stub('export default {}')
      return next(name, parent)
    }
  })
  context.after(() => {
    hooks.deregister()
    delete globalThis.Bot
    delete globalThis.lain
    delete globalThis.redis
  })
  const { default: QQBot } = await import('../adapter/QQBot/index.js')
  const bot = new QQBot({ config, ...sdk })
  globalThis.Bot = { [bot.id]: { config, nickname: '测试', adapter: 'QQBot', gml: new Map() }, lain: { cfg: { QQBotTips: true } } }
  globalThis.lain = { info () {}, warn () {} }
  globalThis.redis = new Map()
  bot.cacheContact = bot.ensureGroupRole = async () => {}
  return bot
}

test('QQBot 收到群消息时使用锅巴保存的提示，同一群只发一次，关闭后不发', async context => {
  const { save, account } = panel(context)
  const edit = tip => save({ 'QQBot.accounts': [{ appid: '102030405', 'other.Tips': tip, 'other.Tips-GroupId': '1234567' }] })
  assert.equal(edit('欢迎使用').ok, true)
  const sent = []
  const config = account()
  const bot = await loadQQBot(context, config, { sendGroupMessage: async (...args) => sent.push(args) })
  const receive = group => bot.message({ group_id: group, message_id: 'msg', user_id: 'user', message: [] }, true)
  await Promise.all([receive('first'), receive('first')])
  await receive('first')
  assert.deepEqual(sent, [['first', '欢迎使用\n\n如有疑问，请添加「测试」官方群: 1234567~', { id: 'msg' }]])
  assert.equal(edit('关闭').ok, true)
  config.other = account().other
  await receive('second')
  assert.equal(sent.length, 1)
})

test('群提示失败不会中断消息处理，下条群消息可以重试', async context => {
  const { account } = panel(context)
  const sent = []
  const bot = await loadQQBot(context, account(), {
    async sendGroupMessage (...args) {
      if (sent.push(args) === 1) throw new Error('模拟发送失败')
    }
  })
  const receive = id => bot.message({ group_id: 'first', id, user_id: 'user', message: [] }, true)
  assert.equal((await receive('a')).message_id, 'a')
  await receive('b')
  await receive('c')
  assert.equal(sent.length, 2)
  assert.match(sent[1][1], /感谢使用「测试」/)
  assert.deepEqual(sent[1][2], { id: 'b' })
})

test('单聊输入时长和前缀设置用于实际消息处理，关闭后不再发输入状态', async context => {
  const { account, save } = panel(context)
  const notify = []
  const bot = await loadQQBot(context, account(), { sendFriendInputNotify: async (...args) => notify.push(args) })
  const receive = () => bot.message({ id: 'msg', user_id: 'user', message: [{ type: 'text', text: '/测试' }] })
  const edit = (inputNotify, Prefix) => {
    assert.equal(save({ 'QQBot.accounts': [{ appid: '102030405', other: { inputNotify, Prefix } }] }).ok, true)
    bot.config.other = { Prefix: true, ...account().other }
  }
  edit(9, true)
  assert.equal((await receive()).message[0].text, '#测试')
  edit(0, false)
  assert.equal((await receive()).message[0].text, '/测试')
  assert.deepEqual(notify, [['user', 1, 9, 'msg']])
})

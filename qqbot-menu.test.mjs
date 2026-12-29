import * as buttonPolicy from './adapter/QQBot/buttons.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import _ from 'lodash'
import * as markdown from './adapter/QQBot/markdown.js'
import Button from './lain.support.js'
import * as model from './model/help.js'
import { buttons, sceneButtons } from './adapter/QQBot/buttons.js'

// 复用实际 app 构造器，隔离宿主、配置复制、定时任务和登录。
function load (name) {
  const source = readFileSync(new URL(`./apps/${name}.js`, import.meta.url), 'utf8')
    .replace(/^(?:import .*|export \{.*\})$/gm, '').replace('export class', 'class')
  const clazz = source.match(/class (\w+) extends plugin/)[1]
  return runInNewContext(`${source}\nnew ${clazz}()`, {
    ...model, _, Render: { render: (_, data) => data },
    path: { join: () => '' }, process: { cwd: () => '' }, fs: { existsSync: () => true },
    schedule: { scheduleJob () {} }, plugin: class { constructor ({ rule }) { this.rule = rule } }
  })
}
const apps = ['help', 'admin', 'config', 'index', 'master', 'reconnect', 'dau', 'kook', 'discord', 'login', 'shamrock'].map(load)
const match = msg => apps.flatMap(app => app.rule).find(r => new RegExp(r.reg).test(msg))
globalThis.Bot = { Button: buttons }
globalThis.lain = { DAU: { 123: {} } }
const module = new Button()
const base = { user_id: '123-openid', self_id: '123', adapter: 'QQBot', isMaster: true, isPrivate: true }
function menu (msg, overrides = {}) {
  const e = { ...base, msg, ...overrides }
  // 与 QQBot 一样直接分派，不依赖规则元数据拦截非主人。
  for (const rule of module.plugin.rule) {
    if (!new RegExp(rule.reg).test(msg)) continue
    const output = module[rule.fnc](e)
    if (!output) continue
    assert.ok(output.length <= 5, msg)
    return output.flatMap(row => {
      assert.ok(row.buttons.length && row.buttons.length <= 5)
      return sceneButtons(row, e.isGroup ? 'group' : 'private').buttons.map(({ action, render_data }) => {
        assert.ok(render_data.label)
        const personal = ['群聊ID', '用户ID', '频道ID', '子频道ID'].includes(render_data.label)
        assert.deepEqual(action.permission, personal ? { type: 0, specify_user_ids: ['openid'] } : { type: 2 }, action.data)
        return action
      })
    })
  }
  return []
}
const data = (...args) => menu(...args).map(a => a.data)
const guest = { isMaster: false }
const group = { isPrivate: false, isGroup: true, group_id: '123-group' }

test('两套别名与主帮助图片按主人权限分流，未知分类不接管', async () => {
  const app = apps[0]
  for (const isMaster of [false, true]) {
    const e = { isMaster, msg: '#Lain帮助', reply (x) { this.result = x } }
    await app.help(e)
    assert.equal(e.result.helpGroup.length, isMaster ? 2 : 1)
    assert.deepEqual(data('#铃音帮助', e), data('#Lain帮助', e))
  }
  assert.deepEqual(data('#Lain帮助', guest), ['#ID', '#Lain版本'])
  assert.deepEqual(data('#Lain版本', guest), ['#ID', '#Lain帮助'])
  for (const bad of ['#铃音未知帮助', '#QQBot测试', '#ID123', '#dc开启卡片发送']) assert.deepEqual(data(bad), [])
  assert.equal(match('#铃音未知帮助'), undefined)
})

test('遍历主菜单和全部分类，校验真实 app、返回链与按键权限', async () => {
  const seen = new Set(['#Lain帮助'])
  for (const msg of seen) {
    const actions = menu(msg)
    assert.ok(actions.length, msg)
    if (msg !== '#Lain帮助') {
      assert.equal(match(msg).permission, 'master')
      assert.deepEqual(menu(msg, guest), [])
      const alias = msg.replace('Lain', '铃音')
      assert.deepEqual(menu(alias), actions)
      const e = { ...base, msg: alias, reply: value => value }
      assert.match(await apps[0].categoryHelp(e), /返回 #Lain帮助/)
      assert.equal(await apps[0].categoryHelp({ ...e, ...guest }), false)
      assert.ok(data(msg).includes('#Lain帮助'))
    }
    for (const { data: cmd, enter } of actions) {
      if (cmd.endsWith('帮助')) seen.add(cmd)
      if (enter) assert.match(cmd, /^#(?:Lain.*帮助|Lain版本|ID|QQBot账号|铃音设置|铃音更新日志|(?:kook|dc)状态列表)$/)
      let actual = cmd.replace('序号', '1')
      if (cmd.endsWith(' ')) actual += cmd.includes('设置MD') ? '123456789_1234567890' : '12345'
      const rule = match(actual)
      assert.ok(rule, cmd)
      assert.ok(apps.some(app => typeof app[rule.fnc] === 'function'), rule.fnc)
      if (!cmd.endsWith('帮助')) assert.ok(data(actual).includes('#Lain帮助'), actual)
      assert.doesNotMatch(cmd, /删除|重启|强制更新|token|secret|undefined|[()]/i)
    }
  }
  assert.deepEqual(seen, new Set(['#Lain帮助', ...Object.keys(model.pages).map(k => `#Lain${k}帮助`)]))
  for (const page of ['连接', 'MD', '小按钮', '其他设置']) assert.ok(data(`#Lain${page}帮助`).includes('#LainQQBot帮助'))
  assert.ok(data('#Lain数字模式帮助').includes('#LainMD帮助'))
})

test('模式、小按钮、模板与其他设置正确绑定并保留显式账号', () => {
  for (const [key, cmd, values, fnc] of [
    ['MD', 'MD', ['auto', 'raw', 'template', 'legacy'], 'type'],
    ['数字模式', 'MD', [0, 1, 2, 3, 4], 'type'],
    ['小按钮', '小按钮', ['开', '关', '默认'], 'smallButton']
  ]) {
    for (const value of values) {
      const input = `#QQBot${cmd} ${value}`
      const page = `#Lain${key}帮助`
      assert.ok(menu(page).some(a => a.data === input && !a.enter))
      assert.equal(match(input).fnc, fnc)
      assert.equal(match(input).permission, 'master')
      assert.ok(data(input).includes(page))
      assert.deepEqual(data(input, guest), [])
      assert.ok(data(page, { adapter: 'QQGuild' }).includes(`#QQBot${cmd} AppID:${value}`))
      assert.ok(data(`#QQ群${cmd} 456：${value}`).includes(`#QQBot${cmd} 456:${value}`))
    }
  }
  assert.ok(data('#QQ频道设置markdown 456:123456789_1234567890').includes('#QQBotMD 456:auto'))
  assert.ok(data('#Lain其他设置帮助').includes('#QQBot设置QQ图床 '))
  assert.equal(match('#QQBot设置QQ图床 12345').fnc, 'other')
})

test('群聊仅填入，不提供私聊账号与状态入口；ID 不伪造群号', () => {
  for (const key of ['', ...Object.keys(model.pages)]) {
    for (const action of menu(`#Lain${key}帮助`, group)) {
      assert.equal(action.enter, false)
      assert.doesNotMatch(action.data, /账号|状态列表|序号|图床/)
    }
  }
  assert.ok(data('#LainQQBot帮助').includes('#QQBot账号'))
  assert.ok(data('#QQBot账号').includes('#LainQQBot帮助'))
  assert.ok(data('#我的ID', group).includes('123-group'))
  assert.deepEqual(data('#ID', { user_id: undefined }), [])
  assert.ok(data('#Lain帮助', { user_id: undefined }).includes('#LainQQBot帮助'))
  assert.deepEqual(data('#当前信息', guest), ['123-openid', '#Lain帮助', '#Lain版本'])
  assert.deepEqual(data('#QQBotDAUpro', guest), ['#Lain帮助'])
  assert.ok(!data('#LainQQBot帮助', { self_id: '456' }).includes('#QQBotDAU'))
})

test('结果菜单回到对应分类，主人权限不可绕过，不反射凭证', () => {
  for (const [msg, key] of [
    ['#铃音设置标准输入名称测试', '控制台'], ['#铃音设置IP localhost', '全局'],
    ['#QQ频道设置0:0:123:privatekey', '连接'], ['#Lain强制重连QQBot', '连接'],
    ['#QQBot设置防倒卖群号 123:456', '其他设置'], ['#QQBot账号', 'QQBot'],
    ['#kook设置privatekey', 'KOOK'], ['#dc设置privatekey', 'Discord'],
    ['#铃音更新日志', '管理'], ['#设置主人', '管理'], ['#取消主人123', '管理']
  ]) {
    assert.ok(match(msg), msg)
    assert.ok(data(msg).includes(`#Lain${key}帮助`), msg)
    assert.deepEqual(data(msg, guest), [])
    assert.doesNotMatch(JSON.stringify(menu(msg)), /privatekey/)
  }
})

test('实际 QQBot 分发与原生 Markdown：inlineButtons 仅转换公开指令', async () => {
  const source = readFileSync(new URL('./adapter/QQBot/index.js', import.meta.url), 'utf8')
    .replace(/^(?:import .*|export \{.*\})$/gm, '').replace('export default class', 'class')
  const common = { info () {}, array: data => [data].flat(), MsgTotal: async () => {}, error: (_, err) => { throw err } }
  const Adapter = runInNewContext(`${source}\nadapterQQBot`, {
    Bot, common, lain: {}, Button: [module], ...buttonPolicy, ...markdown
  })
  const config = { appid: '123', markdown: { mode: 'raw', inlineButtons: false } }
  const client = new Adapter({ config })
  const e = { ...base, ...group, bot: { config }, msg: '#LainMD帮助' }
  const { Pieces } = await client.getQQBot([{ type: 'text', text: 'MD' }], e)
  const actions = Pieces.flat().filter(i => i.type === 'button').flatMap(row => row.buttons.map(b => b.action))
  assert.ok(actions.some(a => a.data === '#QQBotMD auto'))
  assert.ok(actions.every(a => !a.enter && a.permission.type === 2))
  config.markdown.inlineButtons = true
  const render = async msg => (await client.getQQBot([{ type: 'text', text: 'test' }], { ...e, msg })).Pieces.flat()
  const inline = await render(e.msg)
  assert.ok(!inline.some(i => i.type === 'button'))
  const content = inline.find(i => i.type === 'markdown').content
  for (const cmd of ['#QQBotMD auto', '#Lain数字模式帮助', '#LainQQBot帮助', '#Lain帮助']) {
    assert.ok(content.includes(`<qqbot-cmd-input text="${encodeURIComponent(cmd)}"`), cmd)
  }
  const mixed = await render('#ID')
  const ids = mixed.filter(i => i.type === 'button').flatMap(row => row.buttons.map(b => b.action))
  assert.deepEqual(ids.map(a => a.data), ['123-group', '123-openid'])
  for (const action of ids) assert.deepEqual(action.permission, { type: 0, specify_user_ids: ['openid'] })
  assert.doesNotMatch(mixed.find(i => i.type === 'markdown').content, /123-group|123-openid/)
  assert.equal(await client.button({ ...e, ...guest }), false)
})

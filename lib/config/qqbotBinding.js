import fs from 'node:fs'
import Yaml from 'yaml'
import { updateYamlFile } from './accounts.js'

function tokenDocument (text) {
  const doc = Yaml.parseDocument(text ?? 'token: {}\n')
  const config = doc.toJS()
  if (doc.errors.length || doc.warnings.length || !Yaml.isMap(doc.contents) || !Object.hasOwn(config, 'token') ||
      (config.token !== null && !Yaml.isMap(doc.get('token', true)))) throw new Error('token.yaml 格式无效')
  for (const entry of doc.get('token', true)?.items ?? []) {
    const appid = Yaml.isMap(entry.value) && entry.value.get('appid')
    if (!['string', 'number'].includes(typeof appid) || !String(appid).trim()) throw new Error('token.yaml 账号格式无效')
  }
  return doc
}

function entryFor (doc, appid) {
  const keys = doc.get('token', true)?.items ?? []
  const matches = keys.filter(({ value }) => Yaml.isMap(value) && String(value.get('appid')) === appid)
  if (matches.length > 1) throw new Error('token.yaml 存在重复 AppID')
  return matches[0]
}

export function readQQBotBinding (file, appid) {
  const entry = entryFor(tokenDocument(fs.readFileSync(file, 'utf8')), appid)
  return entry?.value.toJSON()
}

export function saveQQBotBinding (file, { appid, secret }, previous) {
  if (!/^\d+$/.test(appid) || typeof secret !== 'string' || !secret.trim()) throw new Error('缺少有效的 QQBot 凭证')
  let account
  updateYamlFile(file, text => {
    const doc = tokenDocument(text)
    const entry = entryFor(doc, appid)
    const current = entry?.value.toJSON()
    if (!!current !== !!previous || current?.secret !== previous?.secret || current?.newapi !== previous?.newapi) {
      throw new Error('QQBot 凭证配置已变更')
    }
    if (entry) {
      entry.value.set('secret', secret)
      account = entry.value.toJSON()
    } else {
      if (doc.hasIn(['token', appid])) throw new Error('QQBot 配置键与现有账号冲突')
      account = { appid, secret, model: 2, sandbox: false, mode: 'websocket', newapi: true }
      const token = doc.contents.items.find(item => item.key?.value === 'token')
      if (Yaml.isMap(token.value)) token.value.set(appid, doc.createNode(account))
      else token.value = doc.createNode({ [appid]: account })
    }
    return doc.toString()
  })
  return account
}

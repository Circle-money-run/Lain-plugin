import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AccountStore } from './lib/config/accounts.js'

function fixture (t) {
  const dir = mkdtempSync(join(tmpdir(), 'lain-account-'))
  t.after(() => rmSync(dir, { recursive: true }))
  return new AccountStore(join(dir, 'Account.yaml'))
}

test('initialization ignores legacy accounts and malformed legacy files without modifying them', t => {
  const store = fixture(t)
  const kook = join(store.file, '..', 'Kook.yaml')
  const dc = join(store.file, '..', 'Discord.yaml')
  writeFileSync(kook, 'bot: [{token: first}]')
  writeFileSync(dc, 'bot: [')
  store.init()
  assert.equal(readFileSync(kook, 'utf8'), 'bot: [{token: first}]')
  assert.equal(readFileSync(dc, 'utf8'), 'bot: [')
  assert.deepEqual(store.read('Kook').bot, [])
  assert.deepEqual(store.read('Discord').bot, [])
  if (process.platform !== 'win32') assert.equal(statSync(store.file).mode & 0o077, 0)
  store.update('Kook', cfg => { cfg.bot.push({ token: 'new' }) })
  const before = readFileSync(store.file, 'utf8')
  store.init()
  assert.equal(readFileSync(store.file, 'utf8'), before)
})

test('independent writers retain each other’s updates', t => {
  const store = fixture(t)
  store.init()
  const other = new AccountStore(store.file)
  assert.equal(store.read('Kook').autoConnect, true)
  assert.equal(other.read('Discord').autoConnect, false)
  other.update('Discord', cfg => { cfg.bot.push({ token: 'third' }) })
  store.update('Kook', cfg => { cfg.sendButton = true })
  other.update('Discord', cfg => { cfg.bot[0].name = 'example' })
  assert.equal(other.read('Kook').sendButton, true)
  assert.equal(store.read('Discord').bot[0].name, 'example')
  assert.equal(store.read('Discord').sendButton, false)
})

test('invalid updates do not overwrite accounts', t => {
  const store = fixture(t)
  store.init()
  const before = readFileSync(store.file, 'utf8')
  assert.throws(() => store.update('Discord', cfg => { cfg.bot.push({ token: '' }) }))
  assert.equal(readFileSync(store.file, 'utf8'), before)
  assert.equal(existsSync(`${store.file}.lock`), false)
})

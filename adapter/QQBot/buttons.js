import { AsyncLocalStorage } from 'node:async_hooks'

// icqq treats an unknown nested array as an exclusive segment, dropping the image.
// Keep the host's empty result outside QQ SDK event handlers, including concurrent replies.
const qqEvents = new AsyncLocalStorage()
export function withQQButtons (handler, data) {
  return qqEvents.run(true, handler, data)
}

function segmentButton (...rows) {
  if (!qqEvents.getStore()) return ''
  if (typeof rows[1] === 'number') return buttons(rows[0], rows[1])
  if (rows.length === 1 && Array.isArray(rows[0]?.[0])) return buttons(rows[0])
  return buttons(rows)
}

export function installButton (segment) {
  if (!segment) return
  const descriptor = Object.getOwnPropertyDescriptor(segment, 'button')
  if (!descriptor && 'button' in segment) return
  if (descriptor && !descriptor.writable) return
  const current = descriptor?.value
  // Match only literal no-argument stubs. Never probe another plugin by calling it.
  if (current != null) {
    if (typeof current !== 'function') return
    const source = Function.prototype.toString.call(current)
    if (!/^(?:\(\s*\)\s*=>\s*(?:""|'')|(?:\(\s*\)\s*=>|function\s*\(\s*\))\s*\{\s*(?:return\s*(?:""|'')\s*;?\s*)?\})$/.test(source)) return
  }
  Reflect.set(segment, 'button', segmentButton)
}

function permission (i) {
  const value = i.permission
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value }
  if (i.admin || value === 'admin') return { type: 1 }
  const users = value === 'xxx' ? [] : typeof value === 'string' || Array.isArray(value) ? value : i.list
  if (users != null) return { type: 0, specify_user_ids: [users].flat().map(id => String(id).replace(/^\d+-/, '')) }
  if (i.role) return { type: 3, specify_role_ids: [i.role].flat() }
  return { type: typeof value === 'number' ? value : 2 }
}

function makeButton (i, index) {
  const label = i.text ?? i.label ?? i.link ?? i.input ?? i.callback ?? i.data
  const render_data = { label, visited_label: i.visited_label ?? i.clicked_text ?? label, style: i.style, ...i.QQBot?.render_data }
  const style = render_data.style === '' ? 1 : Number(render_data.style ?? 1)
  render_data.style = [0, 1, 3, 4].includes(style) ? style : 1
  const action = {
    type: i.type ?? (i.link ? 0 : i.toCallback ? 1 : 2),
    reply: i.reply ?? false, permission: permission(i),
    data: i.data ?? i.input ?? i.callback ?? i.link ?? label,
    enter: i.send ?? i.enter ?? ('callback' in i),
    unsupport_tips: i.tips || 'err'
  }
  if (i.modal || i.content || i.confirm_text || i.cancel_text) {
    const modal = i.modal || i
    action.modal = {
      content: typeof modal === 'string' ? modal : modal.content || '是否确认操作?',
      confirm_text: modal.confirm_text || '是', cancel_text: modal.cancel_text || '否'
    }
  }
  if (i.anchor != null) action.anchor = i.anchor
  Object.assign(action, i.QQBot?.action)
  const button = { id: String(i.id ?? index), render_data, action }
  const group = i.group_id ?? i.QQBot?.group_id
  if (group != null) button.group_id = group
  return button
}

export function buttons (list, line = 3) {
  const rows = []
  let row = [], index = 0
  const flush = () => {
    if (row.length) rows.push({ type: 'button', buttons: row })
    row = []
  }
  for (const item of list) {
    if (Array.isArray(item)) {
      flush()
      row = item.map(i => makeButton(i, index++))
      flush()
    } else {
      row.push(makeButton(item, index++))
      if (row.length >= line) flush()
    }
  }
  flush()
  return rows
}

export function sceneButtons (item, scene) {
  if (scene === 'private') return item
  const clean = button => {
    const copy = { ...button, action: { ...button.action } }
    delete copy.anchor
    delete copy.action.anchor
    if (Number(copy.action.type) === 2) copy.action.enter = false
    return copy
  }
  if (item.type === 'button') return item.buttons ? { ...item, buttons: [item.buttons].flat().map(clean) } : clean(item)
  if (item.type !== 'keyboard' || !Array.isArray(item.content?.rows)) return item
  const rows = item.content.rows.map(row => ({ ...row, buttons: row.buttons.map(clean) }))
  return { ...item, content: { ...item.content, rows } }
}

// Unknown permissions, callbacks, modal confirmations and anchors stay on the keyboard.
export function publicCommand ({ action, render_data }) {
  const p = action?.permission
  return action?.type === 2 && p?.type === 2 && !p.specify_user_ids?.length && !p.specify_role_ids?.length &&
    !action.modal && action.anchor == null && typeof action.data === 'string' && render_data?.label
}

// chokidar 的 add 顺序不确定；用户目录先于各插件自带的支持文件。
export function compareRules (a, b) {
  const rank = p => /(?:^|\/)plugins\/button\//.test(p._path) ? 0 : 1
  return rank(a.plugin) - rank(b.plugin) || Number(a.plugin.priority ?? 100) - Number(b.plugin.priority ?? 100) ||
    String(a.plugin._path).localeCompare(String(b.plugin._path))
}

export const isButton = item => item?.type === 'button' || item?.type === 'keyboard'

function valid (button) {
  const action = button?.action
  return !!button?.render_data?.label && [0, 1, 2].includes(action?.type) && typeof action.data === 'string' && !!action.data.trim()
}

// 规则只能提供键盘，不能用空行、正文或其他消息段吞掉后续匹配。
export function menuRows (value) {
  const result = []
  for (const item of [value].flat(Infinity)) {
    if (!isButton(item)) continue
    if (item.type === 'keyboard') {
      if (String(item.id ?? '').trim()) return [item]
      if (!Array.isArray(item.content?.rows)) continue
      const rows = item.content.rows.flatMap(row => {
        const buttons = Array.isArray(row?.buttons) ? row.buttons.filter(valid) : []
        return buttons.length ? [{ ...row, buttons }] : []
      })
      if (rows.length) return [{ ...item, content: { ...item.content, rows } }]
    } else {
      const { type, ...single } = item
      const buttons = [item.buttons ?? single].flat().filter(valid)
      if (buttons.length) result.push({ type, buttons })
    }
  }
  return result
}

function canonical (value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]))
}

function actionKey (button) {
  const action = { ...button.action }
  delete action.unsupport_tips
  action.enter ??= false
  action.reply ??= false
  if (action.permission) {
    action.permission = { ...action.permission }
    for (const key of ['specify_user_ids', 'specify_role_ids']) {
      const ids = action.permission[key]
      if (Array.isArray(ids)) action.permission[key] = [...new Set(ids.map(String))].sort()
    }
  }
  return JSON.stringify(canonical([action, button.anchor, button.group_id]))
}

function mergeMenus (custom, native, scene) {
  const items = [...custom, ...native].map(i => sceneButtons(i, scene))
  // Sender 只能携带一个 keyboard，模板 ID 的行不可读取。
  if (items.some(i => i.type === 'keyboard' && i.id != null)) return custom.length ? custom : native
  const manual = items.find(i => i.type === 'keyboard')
  const seen = new Set(), ids = new Set(), rows = []
  let serial = 0
  for (const item of items) {
    for (const row of item.content?.rows ?? [item]) {
      const buttons = []
      for (const button of row.buttons) {
        const key = actionKey(button)
        if (seen.has(key)) continue
        seen.add(key)
        let id = String(button.id ?? '')
        while (!id || ids.has(id)) id = String(serial++)
        ids.add(id)
        buttons.push({ ...button, id })
      }
      for (let n = 0; n < buttons.length; n += 5) rows.push({ buttons: buttons.slice(n, n + 5) })
    }
  }
  if (rows.length > 5) {
    const all = rows.flatMap(row => row.buttons).slice(0, 25)
    rows.length = 0
    for (let n = 0; n < all.length; n += 5) rows.push({ buttons: all.slice(n, n + 5) })
  }
  return manual ? [{ ...manual, content: { ...manual.content, rows } }] : rows.map(row => ({ type: 'button', ...row }))
}

export async function selectMenu (priority, explicit, rules, scene) {
  if (priority === 'off') return []
  const native = menuRows(explicit)
  const empty = explicit.find(i => i.type === 'keyboard' && i.content?.rows?.length === 0)
  if (!native.length && empty) native.push(empty)
  if (priority === 'nativeOnly' || (priority === 'native' && native.length)) return native
  const custom = menuRows(await rules())
  if (priority === 'customOnly') return custom
  if (priority === 'merge' && (custom.length || native.length)) {
    return mergeMenus(custom, native, scene)
  }
  return custom.length ? custom : native
}

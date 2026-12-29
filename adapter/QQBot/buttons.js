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

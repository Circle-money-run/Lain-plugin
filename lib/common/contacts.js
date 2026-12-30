const published = new WeakMap()

function records (account) {
  if (!published.has(account)) {
    published.set(account, { gl: new Map(), fl: new Map(), gml: new Map() })
  }
  return published.get(account)
}

export function publishContact (account, type, id, info) {
  const shared = Bot[type]
  if (!shared) return
  const owned = records(account)[type]
  if (shared.has(id) && shared.get(id) !== owned.get(id)) return
  const value = type === 'gml' || info.uin === account.uin ? info : { ...info, uin: account.uin }
  shared.set(id, value)
  owned.set(id, value)
}

export function releaseContact (account, type, id) {
  const owned = published.get(account)?.[type]
  if (!owned?.has(id)) return
  const original = owned.get(id)
  owned.delete(id)
  const shared = Bot[type]
  if (shared?.get(id) !== original) return
  shared.delete(id)
  for (const uin of Bot.adapter || []) {
    const next = Bot[uin]
    if (!next || next === account) continue
    const replacement = next[type]?.get?.(id)
    if (!replacement || next.stat?.online === false) continue
    publishContact(next, type, id, replacement)
    break
  }
}

export function syncContacts (account) {
  for (const [type, owned] of Object.entries(records(account))) {
    const current = account[type]
    for (const id of owned.keys()) {
      if (!current?.has(id)) releaseContact(account, type, id)
    }
    for (const [id, info] of current || []) publishContact(account, type, id, info)
  }
}

export function releaseContacts (account) {
  const tables = published.get(account)
  if (!tables) return
  for (const [type, owned] of Object.entries(tables)) {
    for (const id of owned.keys()) releaseContact(account, type, id)
  }
  published.delete(account)
}

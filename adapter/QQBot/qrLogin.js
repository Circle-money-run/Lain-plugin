import { createDecipheriv, randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const portal = 'https://q.qq.com'

async function post (url, body, signal, fetcher, headers = {}) {
  const timeout = AbortSignal.timeout(10000)
  const response = await fetcher(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  })
  if (!response.ok) throw new Error('QQ 平台请求失败')
  return response.json()
}

async function portalCall (path, body, signal, fetcher) {
  const result = await post(portal + path, body, signal, fetcher, { 'X-Source': 'openclaw' })
  if (result?.retcode !== 0 || !result.data) throw new Error('QQ 平台未接受扫码请求')
  return result.data
}

export async function createBindTask (signal, fetcher = fetch) {
  const key = randomBytes(32)
  try {
    const { task_id: id } = await portalCall('/lite/create_bind_task', { key: key.toString('base64') }, signal, fetcher)
    if (typeof id !== 'string' || !id.trim()) throw new Error('QQ 平台未返回任务 ID')
    const url = new URL('/qqbot/openclaw/connect.html', portal)
    url.search = new URLSearchParams({ task_id: id, _wv: '2', source: 'openclaw' })
    return { id, key, url: url.href }
  } catch (error) {
    key.fill(0)
    throw error
  }
}

export async function waitForBinding (task, signal, { fetcher = fetch, interval = 2000 } = {}) {
  while (true) {
    await wait(interval, undefined, { signal })
    const data = await portalCall('/lite/poll_bind_result', { task_id: task.id }, signal, fetcher)
    if (Number(data.status) === 3) return null
    if (Number(data.status) !== 2) continue
    const appid = String(data.bot_appid ?? '')
    const encrypted = Buffer.from(data.bot_encrypt_secret || '', 'base64')
    if (!/^\d+$/.test(appid) || encrypted.length <= 28) throw new Error('扫码绑定结果无效')
    const decipher = createDecipheriv('aes-256-gcm', task.key, encrypted.subarray(0, 12))
    decipher.setAuthTag(encrypted.subarray(-16))
    const secret = decipher.update(encrypted.subarray(12, -16), undefined, 'utf8') + decipher.final('utf8')
    if (!secret.trim()) throw new Error('扫码绑定未返回密钥')
    return { appid, secret }
  }
}

export async function verifyBinding ({ appid, secret, newapi }, fetcher = fetch) {
  const host = newapi === false ? 'https://bots.qq.com' : 'https://api.bot.qq.com'
  const result = await post(host + '/app/getAppAccessToken', { appId: appid, clientSecret: secret }, undefined, fetcher)
  if (typeof result?.access_token !== 'string' || !result.access_token) throw new Error('QQ 平台未接受新凭证')
}

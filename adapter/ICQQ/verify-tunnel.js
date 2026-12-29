import { WebSocket } from 'ws'

export function toWsEndpoint (httpBase, pathname) {
  const u = new URL(String(httpBase || '').replace(/\/+$/, '') + pathname)
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
  return u.toString()
}

export function buildBotDeviceInfo (bot, override = null) {
  try {
    const d = bot?.device
    if (!d && !override) return null
    const guidRaw = override?.guid || d?.guid
    const guid = Buffer.isBuffer(guidRaw)
      ? guidRaw.toString('hex')
      : typeof guidRaw === 'string'
        ? guidRaw
        : ''
    const qimei36 = String(override?.qimei36 || d?.qImei36 || '')
    const qimei = String(override?.qimei || qimei36 || d?.qImei16 || '')
    const subappid = String(override?.subappid || bot?.apk?.subid || '')
    const isLinux = Number(bot?.apk?.login_platform) === 7 || bot?.apk?.display === 'Linux'
    const isMac = Number(bot?.apk?.login_platform) === 5 || bot?.apk?.display === 'Mac' || bot?.apk?.display === 'iMac'
    const rawBrand = String(override?.brand || d?.brand || '')
    const rawModel = String(override?.model || d?.model || '')
    if (isLinux) {
      const brand = rawBrand || 'Linux'
      const model = rawModel || 'ubuntu-desktop'
      return {
        guid,
        qimei,
        qimei36,
        subappid,
        platform: 'Linux',
        brand,
        model,
        bssid: '',
        devInfo: `${brand} ${model}`.trim(),
        sysVersion: String(override?.sysVersion || '6.8.0-x86_64')
      }
    }
    if (isMac) {
      const isIMac = bot?.apk?.display === 'iMac'
      const brand = rawBrand || 'Apple'
      const model = rawModel || (isIMac ? 'Mac15,5' : 'Mac15,3')
      return {
        guid,
        qimei,
        qimei36,
        subappid,
        platform: isIMac ? 'iMac' : 'Mac',
        brand,
        model,
        bssid: '',
        devInfo: `${brand} ${model}`.trim(),
        sysVersion: String(override?.sysVersion || '15.1')
      }
    }
    const brand = rawBrand || 'Xiaomi'
    const model = rawModel || '23127PN0CC'
    const sysVersion = String(override?.sysVersion || d?.version?.sdk || '34')
    return {
      guid,
      qimei,
      qimei36,
      subappid,
      platform: 'Android',
      brand,
      model,
      bssid: '',
      devInfo: `${brand} ${model}`.trim(),
      sysVersion
    }
  } catch {
    return null
  }
}

export async function forwardTunnelFetch (reqPayload, fetchImpl = fetch) {
  const { url, bodyBase64, body, method = 'GET', headers = {} } = reqPayload || {}
  const reqBody =
    typeof bodyBase64 === 'string' && bodyBase64.length > 0
      ? Buffer.from(bodyBase64, 'base64')
      : body !== undefined
        ? body
        : undefined
  const res = await fetchImpl(url, {
    method,
    headers,
    ...(reqBody !== undefined && method !== 'GET' && method !== 'HEAD' ? { body: reqBody } : {}),
    redirect: 'manual',
    signal: AbortSignal.timeout(18000)
  })
  const outHeaders = Object.fromEntries(res.headers.entries())
  if (typeof res.headers.getSetCookie === 'function') {
    const setCookies = res.headers.getSetCookie()
    if (setCookies.length) outHeaders['set-cookie'] = setCookies
  }
  const buf = Buffer.from(await res.arrayBuffer())
  return {
    status: res.status,
    result: buf.toString('base64'),
    headers: outHeaders
  }
}

export async function openVerifyTunnel ({
  verifyBase,
  sid,
  id,
  wsOpts,
  WebSocketImpl = WebSocket,
  fetchImpl = fetch,
  connectTimeoutMs = 5000,
  onDisconnect = null
} = {}) {
  if (!verifyBase || !sid || !id) {
    throw new Error('缺少验证 WS 出口隧道参数 (verifyBase/sid/id)')
  }
  if (!WebSocketImpl) {
    throw new Error('当前环境缺少 ws 模块，无法建立验证 WS 出口隧道')
  }
  let ws
  let pingTimer
  let closed = false
  let ready = false
  let disconnectNotified = false

  const close = () => {
    if (closed) return
    closed = true
    clearInterval(pingTimer)
    if (ws) {
      try {
        if (ws.readyState === 0 || ws.readyState === 1) ws.close(1000, 'done')
      } catch {
        try {
          ws.terminate?.()
        } catch {}
      }
    }
  }

  const wsUrl =
    toWsEndpoint(verifyBase, '/ws/tunnel') +
    `?sid=${encodeURIComponent(sid)}&key=${encodeURIComponent(id)}`
  try {
    ws = wsOpts ? new WebSocketImpl(wsUrl, wsOpts) : new WebSocketImpl(wsUrl)
  } catch (err) {
    throw new Error(`初始化验证 WS 出口隧道失败: ${err?.message || err}`)
  }

  await new Promise((resolve, reject) => {
    let settled = false
    const settleOk = () => {
      if (settled) return
      settled = true
      ready = true
      clearTimeout(timer)
      pingTimer = setInterval(() => {
        if (!closed && ws.readyState === 1) {
          try {
            ws.send(JSON.stringify({ type: 'ping' }))
          } catch {}
        }
      }, 20000)
      pingTimer.unref?.()
      resolve()
    }
    const settleErr = err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      close()
      reject(err instanceof Error ? err : new Error(String(err || 'ws tunnel error')))
    }

    const timer = setTimeout(() => {
      settleErr(new Error(`验证 WS 出口隧道连接/握手超时 (${connectTimeoutMs}ms)`))
    }, connectTimeoutMs)
    timer.unref?.()

    ws.on('error', err => {
      const msg = err?.message || '连接异常'
      if (!settled) {
        settleErr(new Error(`验证 WS 出口隧道连接失败: ${msg}`))
      } else if (!closed && !disconnectNotified) {
        disconnectNotified = true
        clearInterval(pingTimer)
        try {
          onDisconnect?.(msg)
        } catch {}
      }
    })

    ws.on('close', (code, reasonBuf) => {
      clearInterval(pingTimer)
      const reasonText = Buffer.isBuffer(reasonBuf) ? reasonBuf.toString('utf8') : String(reasonBuf || '')
      const detail = reasonText ? `code=${code} ${reasonText}` : `code=${code ?? 'closed'}`
      if (!settled) {
        settleErr(new Error(`验证 WS 出口隧道在握手完成前关闭 (${detail})`))
      } else if (!closed && !disconnectNotified) {
        disconnectNotified = true
        try {
          onDisconnect?.(detail)
        } catch {}
      }
    })

    ws.on('message', async raw => {
      if (closed) return
      let msg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'ready') {
        settleOk()
        return
      }
      if (!ready) return
      if (msg.type !== 'handle' || msg.id === undefined) return
      try {
        const payload = await forwardTunnelFetch(msg.payload, fetchImpl)
        if (!closed && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'handle', id: msg.id, payload }))
        }
      } catch (err) {
        if (!closed && ws.readyState === 1) {
          try {
            ws.send(
              JSON.stringify({
                type: 'handle',
                id: msg.id,
                payload: { error: err?.message || 'fetch failed' }
              })
            )
          } catch {}
        }
      }
    })
  })

  return close
}

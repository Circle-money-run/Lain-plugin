import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { setupReconnect } from './reconnect.js'
import { DEFAULT_VERIFY, normalizeVerifyConfig } from './store.js'
import {
  buildBotDeviceInfo,
  forwardTunnelFetch,
  openVerifyTunnel,
  toWsEndpoint
} from './verify-tunnel.js'

function submitSliderTicket (bot, ticket) {
  if (ticket && typeof ticket === 'object') {
    const t = String(ticket.ticket || '').trim()
    const r = String(ticket.randstr || '').trim()
    if (bot.submitSlider.length >= 2 && r) return bot.submitSlider(t, r)
    return bot.submitSlider(r ? `${t},${r}` : t)
  }
  const str = String(ticket || '').trim()
  if (bot.submitSlider.length >= 2 && str.includes(',')) {
    const commaIdx = str.indexOf(',')
    const t = str.slice(0, commaIdx).trim()
    const r = str.slice(commaIdx + 1).trim()
    if (t && r) return bot.submitSlider(t, r)
  }
  return bot.submitSlider(str)
}

async function buildQrImageSegment (url) {
  if (!url) return null
  try {
    const mod = await import('qrcode')
    const QRCode = mod.default || mod
    const buf = await QRCode.toBuffer(String(url), { width: 260, margin: 2 })
    return { type: 'image', file: buf }
  } catch {
    return null
  }
}

export function setupLogin (bot, {
  id,
  password,
  config,
  send,
  notify,
  waitVerify,
  logger,
  dataDir,
  onOnline,
  onOffline,
  onLoginError,
  isCurrent,
  fetchImpl = fetch,
  WebSocketImpl = WebSocket
}) {
  const retry = `发送 #ICQQ上线 ${id} 重新登录`
  const verifyHint = `发送 #ICQQ验证 ${id} `
  const verifyCfg = normalizeVerifyConfig(config?.verify || DEFAULT_VERIFY, config?.captcha_url)
  const verifyBase = verifyCfg.endpoint
  const verifyMode = verifyCfg.mode
  const verifyKey = verifyMode === 'key' ? verifyCfg.key : ''

  const verifyHeaders = () => ({
    'Content-Type': 'application/json',
    ...(verifyMode === 'key' && verifyKey ? { Authorization: 'Bearer ' + verifyKey } : {})
  })
  const verifyWsOpts = () => (
    verifyMode === 'key' && verifyKey
      ? { headers: { Authorization: 'Bearer ' + verifyKey } }
      : undefined
  )
  const verifyReady = () => Boolean(verifyBase && (verifyMode === 'public' || verifyKey))
  const verifyMissingTip = () =>
    !verifyBase
      ? '未配置 verify.endpoint'
      : verifyMode === 'key' && !verifyKey
        ? '当前为 key 模式但未配置 verify.key'
        : ''
  const isNtMode = () => Boolean(bot.useNTLogin || bot.sig?.nt_challenge || bot.sig?.nt_captcha)
  const verifyMeta = () => ({
    client: 'Lain-plugin',
    verifyMode,
    platform: bot.config?.platform,
    ver: bot.apk?.ver || bot.config?.ver || '',
    loginMode: isNtMode() ? 'nt' : 'legacy'
  })

  const reconnect = setupReconnect(bot, {
    id,
    password,
    notify,
    options: config.reconnect,
    log: (level, ...msg) => logger?.[level]?.(...msg)
  })

  const emitText = msg => {
    if (typeof send === 'function') return Promise.resolve(send(msg)).catch(() => {})
    logger?.mark?.(Array.isArray(msg) ? msg.filter(i => typeof i === 'string').join('\n') : String(msg))
  }

  let sliderSeq = 0
  let authSeq = 0

  bot.on('system.login.qrcode', async data => {
    reconnect.verifying()
    const qrPath = path.join(dataDir, 'qrcode.png')
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(qrPath, data.image)
      logger?.mark?.(`扫码登录二维码已保存：${qrPath}`)
    } catch {}
    await emitText([`[ICQQ:${id}] 请使用手机 QQ 扫码登录`, { type: 'image', file: data.image }])
    for (let poll = 0; poll < 60; poll++) {
      await sleep(3000)
      if (!isCurrent() || bot.isOnline?.()) return
      try {
        const { retcode, uin } = await bot.queryQrcodeResult()
        if (!isCurrent() || bot.isOnline?.()) return
        if (retcode === 0) {
          if (uin && Number(uin) !== Number(id)) {
            return emitText(`[ICQQ:${id}] 扫码账号(${uin})与配置账号(${id})不一致，已取消登录`)
          }
          return bot.qrcodeLogin()
        }
        if (retcode === 17) return emitText(`[ICQQ:${id}] 二维码已过期，${retry}`)
        if (retcode === 54) return emitText(`[ICQQ:${id}] 登录已取消，${retry}`)
      } catch {
        return
      }
    }
    return emitText(`[ICQQ:${id}] 二维码等待扫码超时，${retry}`)
  })

  bot.on('system.login.slider', async data => {
    reconnect.verifying()
    const seq = ++sliderSeq
    const fnc = {}
    let tunnelError = null
    const sliderApi = `${verifyBase}/captcha/slider?key=${encodeURIComponent(id)}`
    const ensureVerifyReady = async () => {
      if (!verifyReady()) {
        await emitText(`[ICQQ:${id}] ${verifyMissingTip()}（请在 ICQQ.yaml 的 verify 中配置）`)
        return false
      }
      return true
    }

    const registerTunnelSlider = async () => {
      if (!(await ensureVerifyReady())) return false
      let regRes
      let reg
      try {
        regRes = await fetchImpl(sliderApi, {
          method: 'POST',
          headers: verifyHeaders(),
          body: JSON.stringify({ url: data.url, requireTunnel: true, ...verifyMeta() })
        })
        reg = await regRes.json().catch(() => ({}))
      } catch (err) {
        logger?.error?.('连接验证服务失败', err?.message || err)
        await emitText(`[ICQQ:${id}] 连接验证服务失败：${err?.message || err}，${retry}`)
        return false
      }
      if (!regRes.ok || !reg?.ok) {
        await emitText(`[ICQQ:${id}] 注册滑块验证失败：${reg?.message || `HTTP ${regRes.status}`}，${retry}`)
        return false
      }
      const sliderSid = reg.sid || ''
      if (!sliderSid) {
        await emitText(`[ICQQ:${id}] 验证服务未返回会话 ID，已停止验证以防 IP 不一致，${retry}`)
        return false
      }
      try {
        fnc.close = await openVerifyTunnel({
          verifyBase,
          sid: sliderSid,
          id,
          wsOpts: verifyWsOpts(),
          WebSocketImpl,
          fetchImpl,
          onDisconnect: reason => {
            tunnelError = new Error(`验证 WS 出口隧道已断开 (${reason})`)
          }
        })
      } catch (err) {
        logger?.error?.('建立滑块验证 WS 出口隧道失败', err?.message || err)
        await emitText(`[ICQQ:${id}] 建立验证 WS 出口隧道失败（已停止验证以防 IP 不一致）：${err?.message || err}`)
        return false
      }
      const pageUrl = `${verifyBase}${reg.verifyPath || `/captcha/slider?key=${encodeURIComponent(id)}`}`
      await emitText(`[ICQQ:${id}] 请打开下方链接完成安全验证\n${pageUrl}`)
      fnc.ticket = async () => {
        const r = await fetchImpl(sliderApi, {
          method: 'POST',
          headers: verifyHeaders(),
          body: JSON.stringify({ submit: id, sid: sliderSid })
        })
        const res = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(res?.message || `轮询失败 (${r.status})`)
        if (res.state === 'expired' || res.state === 'closed') {
          throw new Error('验证会话已超时或被关闭')
        }
        return res.data?.ticket
      }
      return true
    }

    if (isNtMode()) {
      if (!(await registerTunnelSlider())) return
    } else {
      await emitText(
        `[ICQQ:${id}] 请选择安全验证方式\n` +
        'Bot 与浏览器处于同一网络下推荐网页，否则网页反代\n\n' +
        `网页反代验证：${verifyHint}网页反代\n` +
        `网页验证：${verifyHint}网页\n` +
        `短链验证：${verifyHint}请求码\n` +
        `手动验证：${verifyHint}<ticket>\n` +
        data.url
      )
      const msg = await waitVerify()
      if (!isCurrent() || seq !== sliderSeq) return

      switch (msg) {
        case '网页反代': {
          if (!(await ensureVerifyReady())) return
          const wsUrl = toWsEndpoint(verifyBase, `/captcha/slider?key=${encodeURIComponent(id)}`)
          const wsOpts = verifyWsOpts()
          const ws = wsOpts ? new WebSocketImpl(wsUrl, wsOpts) : new WebSocketImpl(wsUrl)
          const wsSend = payload => {
            logger?.debug?.(`发送 ${sliderApi}`, payload)
            ws.send(JSON.stringify(payload))
          }
          let ticket
          fnc.ticket = () => {
            if (ticket instanceof Error) throw ticket
            return ticket
          }
          fnc.close = () => ws.terminate()
          ws.on('close', () => {
            logger?.debug?.(`连接关闭 ${sliderApi}`)
            ticket ??= new Error(`连接关闭 ${sliderApi}`)
          })
          ws.on('error', err => {
            logger?.debug?.(`连接错误 ${sliderApi}`, err?.message || err)
            ticket ??= new Error(`连接错误 ${sliderApi}`)
            fnc.close()
          })
          ws.on('open', () => {
            wsSend({ type: 'register', payload: { url: data.url, ...verifyMeta() } })
            void emitText(`[ICQQ:${id}] 请打开链接完成安全验证：\n${sliderApi}`)
          })
          ws.on('message', async raw => {
            try {
              const packet = JSON.parse(raw.toString())
              logger?.debug?.(`收到 ${sliderApi}`, packet)
              if (packet.type === 'ticket') {
                ticket = packet.payload?.ticket
                fnc.close()
              } else if (packet.type === 'handle') {
                packet.payload = await forwardTunnelFetch(packet.payload, fetchImpl)
                wsSend(packet)
              }
            } catch (err) {
              logger?.error?.('网页反代消息处理失败', err?.message || err)
            }
          })
          break
        }
        case '网页':
        case '请求码': {
          if (!(await registerTunnelSlider())) return
          break
        }
        default:
          return submitSliderTicket(bot, msg)
      }
    }

    try {
      for (let i = 0; i < 60 && seq === sliderSeq; i++) {
        if (tunnelError) throw tunnelError
        await sleep(3000)
        if (!isCurrent() || seq !== sliderSeq) return
        if (tunnelError) throw tunnelError
        const ticket = await fnc.ticket()
        if (ticket) {
          fnc.close?.()
          return await submitSliderTicket(bot, ticket)
        }
      }
    } catch (err) {
      if (seq !== sliderSeq) return
      logger?.error?.('滑动验证错误', err?.message || err)
      return emitText(`[ICQQ:${id}] 安全验证中断：${err?.message || '未知错误'}，${retry}`)
    } finally {
      fnc.close?.()
    }
    if (seq === sliderSeq) {
      return emitText(`[ICQQ:${id}] 安全验证超时，${retry}`)
    }
  })

  const runAuthVerify = async ({ subKind = 'auth', rawUrl = '', deviceOverride = null }) => {
    reconnect.verifying()
    const seq = ++authSeq
    const isDevice = subKind === 'device'
    const title = isDevice ? '设备锁验证' : '安全验证'
    const authApi = `${verifyBase}/captcha/auth?key=${encodeURIComponent(id)}`
    let displayUrl = ''
    let authSid = ''

    if (verifyReady()) {
      try {
        const regRes = await fetchImpl(authApi, {
          method: 'POST',
          headers: verifyHeaders(),
          body: JSON.stringify({
            register: true,
            url: rawUrl || '',
            subKind,
            device: buildBotDeviceInfo(bot, deviceOverride),
            ...verifyMeta()
          })
        })
        const reg = await regRes.json().catch(() => ({}))
        if (regRes.ok && reg.authPath) {
          displayUrl = `${verifyBase}${reg.authPath}`
          authSid = reg.sid || ''
        } else if (regRes.status === 429) {
          return emitText(`[ICQQ:${id}] ${reg?.message || '安全验证触发频率熔断保护，请改用扫码登录或稍后再试'}`)
        } else {
          logger?.warn?.(`注册${title}会话失败`, regRes.status, reg)
        }
      } catch (err) {
        logger?.warn?.(`注册${title}会话失败`, err?.message || err)
      }
    }

    const allowSms = isDevice && !isNtMode() && typeof bot.sendSmsCode === 'function'
    const smsLine = allowSms ? `短信验证：${verifyHint}短信\n` : ''
    if (rawUrl) {
      const qrImg = await buildQrImageSegment(rawUrl)
      const text =
        `[ICQQ:${id}] 触发${title}（请在手机 QQ 内扫码打开）\n` +
        smsLine +
        `请使用手机 QQ 扫描二维码，或复制链接在 QQ 内打开完成验证；完成后${authSid ? '点击网页「已通过验证」或' : ''}${verifyHint}继续登录\n` +
        (displayUrl ? `核验页面（含二维码/继续登录）：${displayUrl}\n` : '') +
        `原始链接：${rawUrl}`
      await emitText(qrImg ? [text, qrImg] : text)
    } else {
      await emitText(
        `[ICQQ:${id}] 触发${title}\n` +
        smsLine +
        `请在手机 QQ 内完成验证，完成后${authSid ? '点击网页「已通过验证」或' : ''}${verifyHint}继续登录` +
        (displayUrl ? `\n核验页面：${displayUrl}` : '')
      )
    }

    let done = false
    const resumeLogin = () => (isDevice ? bot.login() : bot.login(id, password))

    const manualLoop = (async () => {
      while (!done && isCurrent() && seq === authSeq) {
        const msg = String((await waitVerify()) ?? '').trim()
        if (done || !isCurrent() || seq !== authSeq) return
        if (allowSms && msg === '短信') {
          bot.sendSmsCode()
          await emitText(`[ICQQ:${id}] 短信已发送，请${verifyHint}<验证码>`)
          const code = String((await waitVerify()) ?? '').trim()
          if (done || !isCurrent() || seq !== authSeq) return
          done = true
          return bot.submitSmsCode(code)
        }
        if (msg === '继续登录') {
          done = true
          return resumeLogin()
        }
      }
    })()

    if (!authSid) return manualLoop

    const pollLoop = (async () => {
      for (let i = 0; i < 100 && !done && isCurrent() && seq === authSeq; i++) {
        await sleep(3000)
        if (done || !isCurrent() || seq !== authSeq) return
        try {
          const r = await fetchImpl(authApi, {
            method: 'POST',
            headers: verifyHeaders(),
            body: JSON.stringify({ submit: id, sid: authSid })
          })
          const res = await r.json().catch(() => ({}))
          if (res.confirmed || res.state === 'verified') {
            done = true
            await emitText(`[ICQQ:${id}] 已收到网页验证确认，正在继续登录...`)
            return resumeLogin()
          }
          if (res.state === 'expired' || res.state === 'closed') return
        } catch {}
      }
    })()

    return Promise.race([manualLoop, pollLoop])
  }

  bot.on('system.login.device', async data => {
    return runAuthVerify({ subKind: 'device', rawUrl: data?.url || '' })
  })

  bot.on('system.login.auth', async data => {
    return runAuthVerify({ subKind: 'auth', rawUrl: data?.url || '', deviceOverride: data?.device || null })
  })

  bot.on('system.login.error', data => {
    if (!isCurrent()) return
    onLoginError?.()
    const wasOnline = bot.isOnline()
    if (!reconnect.fail(data)) return
    if (wasOnline && !bot.isOnline()) onOffline?.()
    notify?.({ type: 'login_error', id, code: data.code, message: data.message })
  })

  bot.on('system.offline', data => {
    const state = reconnect.offline(data.message)
    if (!isCurrent()) return
    onOffline?.()
    if (state === 'auto' || state === 'manual') {
      notify?.({ type: 'offline', id, detail: data.message, auto: state === 'auto' })
    }
  })

  bot.on('system.online', () => {
    if (!isCurrent()) return
    bot.logger = logger
    if (onOnline?.() !== false) reconnect.online()
  })

  return reconnect
}

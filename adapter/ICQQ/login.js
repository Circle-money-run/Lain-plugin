import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { setupReconnect } from './reconnect.js'
import { DEFAULT_CAPTCHA_URL } from './store.js'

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
  isCurrent
}) {
  const retry = `发送 #ICQQ上线 ${id} 重新登录`
  const captchaUrl = String(config.captcha_url || DEFAULT_CAPTCHA_URL).replace(/\/+$/, '')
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

  bot.on('system.login.qrcode', async data => {
    reconnect.verifying()
    const qrPath = path.join(dataDir, 'qrcode.png')
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(qrPath, data.image)
      logger?.mark?.(`扫码登录二维码已保存：${qrPath}`)
    } catch {}
    await emitText([`[ICQQ:${id}] 请使用手机 QQ 扫码登录`, { type: 'image', file: data.image }])
    for (;;) {
      await sleep(3000)
      if (!isCurrent()) return
      try {
        const { retcode } = await bot.queryQrcodeResult()
        if (retcode === 0) return bot.qrcodeLogin()
        if (retcode === 17) return emitText(`[ICQQ:${id}] 二维码已过期，${retry}`)
        if (retcode === 54) return emitText(`[ICQQ:${id}] 登录已取消，${retry}`)
      } catch {
        return
      }
    }
  })

  bot.on('system.login.slider', async data => {
    reconnect.verifying()
    const api = `${captchaUrl}/?uin=${id}`
    try {
      await (await fetch(api)).json()
    } catch (err) {
      logger?.error?.('验证码注册错误', err?.message || err)
      return emitText(`[ICQQ:${id}] 滑动验证注册失败，${retry}`)
    }

    const params = new URL(data.url).searchParams
    const url = new URL(captchaUrl)
    for (const key of ['aid', 'login_appid', 'sid']) url.searchParams.set(key, params.get(key) || '')
    url.searchParams.set('uin', id)
    await emitText(`[ICQQ:${id}] 请打开下方链接完成滑动验证\n${url}`)

    try {
      for (let i = 0; i < 60; i++) {
        await sleep(3000)
        if (!isCurrent()) return
        const res = await (await fetch(api, { method: 'POST' })).json()
        if (res.status === 'ready') {
          const ticket = res.result?.ticket
          const randstr = res.result?.randstr ?? res.result?.randStr
          const sid = res.result?.sid
          const nt = bot.sig?.nt_challenge || bot.sig?.nt_captcha
          if (ticket && (!nt || randstr)) return await bot.submitSlider(ticket, randstr, sid)
        }
      }
    } catch (err) {
      logger?.error?.('滑动验证请求错误', err?.message || err)
      return emitText(`[ICQQ:${id}] 滑动验证错误，${retry}`)
    }
    return emitText(`[ICQQ:${id}] 滑动验证超时，${retry}`)
  })

  bot.on('system.login.device', async data => {
    reconnect.verifying()
    await emitText(
      `[ICQQ:${id}] 触发设备锁验证\n` +
      `请在 QQ 内点击下方链接完成验证（复制到浏览器无效），完成后发送 #ICQQ验证 ${id} 继续登录\n\n` +
      data.url
    )
    for (;;) {
      const reply = await waitVerify()
      if (!isCurrent()) return
      if (reply === '继续登录') return bot.login()
    }
  })

  bot.on('system.login.auth', async data => {
    reconnect.verifying()
    const api = `${captchaUrl}/attack?uin=${id}`
    try {
      const res = await (
        await fetch(api, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        })
      ).json()
      if (res.status !== 'registered') throw new Error(res.error || '注册失败')
    } catch (err) {
      logger?.error?.('登录验证注册错误', err?.message || err)
      return emitText(`[ICQQ:${id}] 登录验证错误，${retry}`)
    }

    await emitText(`[ICQQ:${id}] 请打开下方链接完成登录验证\n${api}`)
    try {
      for (let i = 0; i < 60; i++) {
        await sleep(5000)
        if (!isCurrent()) return
        const res = await (await fetch(api, { method: 'POST' })).json()
        if (res.status === 'ready') return bot.login(id, password)
      }
    } catch (err) {
      logger?.error?.('登录验证请求错误', err?.message || err)
      return emitText(`[ICQQ:${id}] 登录验证错误，${retry}`)
    }
    return emitText(`[ICQQ:${id}] 登录验证超时，${retry}`)
  })

  bot.on('system.login.error', data => {
    if (!isCurrent()) return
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
    onOnline?.()
    reconnect.online()
  })

  return reconnect
}

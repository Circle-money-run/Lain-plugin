import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { setupReconnect } from './reconnect.js'

const NT_SLIDER_API = 'https://captcha-nt-api.928100.xyz'
const NT_SLIDER_PAGE = 'https://CapNT.928100.xyz'
const GT_SLIDER_URL = 'https://GT.928100.xyz/captcha/slider'
const AUTH_API = 'https://captcha-api.928100.xyz'
const AUTH_PAGE = 'https://Auth.928100.xyz'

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
  const verifyHint = `发送 #ICQQ验证 ${id} `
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
    const fnc = {}
    const isNT = Boolean(bot.useNTLogin || bot.sig?.nt_challenge || bot.sig?.nt_captcha)

    if (isNT) {
      const apiUrl = `${NT_SLIDER_API}/?key=${id}`
      try {
        for (let i = 0; i < 60; i++) {
          if (!isCurrent()) return
          const res = await (await fetch(apiUrl)).json()
          logger?.debug?.('Ticket init', res)
          if (String(res.status) === '0') break
          await sleep(3000)
        }
      } catch (err) {
        logger?.error?.('NT 滑块接口初始化失败', err?.message || err)
        return emitText(`[ICQQ:${id}] 滑动验证初始化失败，${retry}`)
      }

      const params = new URL(data.url).searchParams.toString()
      await emitText(`[ICQQ:${id}] 请打开下方链接完成滑动验证\n${NT_SLIDER_PAGE}?${params}`)
      fnc.ticket = async () => {
        const res = await (await fetch(apiUrl)).json()
        logger?.debug?.('Ticket poll', res)
        if (String(res.status) !== '0' && res.ticket && res.randstr) {
          return { ticket: res.ticket, randstr: res.randstr }
        }
      }
    } else {
      await emitText(
        `[ICQQ:${id}] 请选择滑动验证方式\n` +
        `Bot 与浏览器处于同一网络下推荐网页，否则网页反代\n\n` +
        `网页反代验证：${verifyHint}网页反代\n` +
        `网页验证：${verifyHint}网页\n` +
        `请求码验证：${verifyHint}请求码\n` +
        `手动验证：${verifyHint}<ticket>\n` +
        data.url
      )
      const msg = await waitVerify()
      if (!isCurrent()) return

      switch (msg) {
        case '网页反代': {
          const url = `${GT_SLIDER_URL}?key=${id}`
          const ws = new WebSocket(url)
          const wsSend = payload => {
            logger?.debug?.(`发送 ${url}`, payload)
            ws.send(JSON.stringify(payload))
          }
          let ticket
          fnc.ticket = () => {
            if (ticket instanceof Error) throw ticket
            return ticket
          }
          fnc.close = () => ws.terminate()
          ws.on('close', () => {
            logger?.debug?.(`连接关闭 ${url}`)
            ticket ??= new Error(`连接关闭 ${url}`)
          })
          ws.on('error', err => {
            logger?.debug?.(`连接错误 ${url}`, err?.message || err)
            ticket ??= new Error(`连接错误 ${url}`)
            fnc.close()
          })
          ws.on('open', () => {
            wsSend({ type: 'register', payload: { url: data.url } })
            void emitText(`[ICQQ:${id}] 请打开链接完成滑动验证：\n${url}`)
          })
          ws.on('message', async raw => {
            try {
              const packet = JSON.parse(raw.toString())
              logger?.debug?.(`收到 ${url}`, packet)
              if (packet.type === 'ticket') {
                ticket = packet.payload.ticket
                fnc.close()
              } else if (packet.type === 'handle') {
                const { url: targetUrl, ...opts } = packet.payload
                const req = await fetch(targetUrl, opts)
                packet.payload = {
                  result: Buffer.from(await req.arrayBuffer()).toString('base64'),
                  headers: Object.fromEntries(req.headers.entries())
                }
                wsSend(packet)
              }
            } catch (err) {
              logger?.error?.('网页反代消息处理失败', err?.message || err)
            }
          })
          break
        }
        case '网页': {
          const url = `${GT_SLIDER_URL}?key=${id}`
          try {
            await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: data.url })
            })
            await emitText(`[ICQQ:${id}] 请打开链接完成滑动验证：\n${url}`)
          } catch (err) {
            logger?.error?.('网页滑块注册失败', err?.message || err)
            return emitText(`[ICQQ:${id}] 滑动验证注册失败，${retry}`)
          }
          fnc.ticket = async () => {
            const res = await (await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ submit: id })
            })).json()
            return res.data?.ticket
          }
          break
        }
        case '请求码': {
          const url = data.url.replace('ssl.captcha.qq.com', 'txhelper.glitch.me')
          let code
          try {
            code = await (await fetch(url)).text()
            await emitText(`[ICQQ:${id}] 请求码：${code}`)
          } catch (err) {
            logger?.error?.('获取滑块请求码失败', err?.message || err)
            return emitText(`[ICQQ:${id}] 获取请求码失败，${retry}`)
          }
          fnc.ticket = async () => {
            const res = await (await fetch(url)).text()
            if (res !== code) return res
          }
          break
        }
        default:
          return bot.submitSlider(msg)
      }
    }

    try {
      for (let i = 0; i < 60; i++) {
        await sleep(3000)
        if (!isCurrent()) {
          fnc.close?.()
          return
        }
        const ticket = await fnc.ticket()
        if (ticket) {
          fnc.close?.()
          if (typeof ticket === 'object') {
            if (bot.submitSlider.length >= 2) return await bot.submitSlider(ticket.ticket, ticket.randstr)
            return await bot.submitSlider(`${ticket.ticket},${ticket.randstr}`)
          }
          return await bot.submitSlider(ticket)
        }
      }
    } catch (err) {
      logger?.error?.('滑动验证错误', err?.message || err)
      fnc.close?.()
      return emitText(`[ICQQ:${id}] 滑动验证错误，${retry}`)
    }
    fnc.close?.()
    return emitText(`[ICQQ:${id}] 滑动验证超时，${retry}`)
  })

  bot.on('system.login.device', async data => {
    reconnect.verifying()
    if (bot.useNTLogin) {
      await emitText(
        `[ICQQ:${id}] 触发设备验证\n` +
        `请在 QQ 内点击下方链接完成验证（复制到浏览器无效）\n` +
        `通过验证后${verifyHint}继续登录\n\n` +
        data.url
      )
      for (;;) {
        const reply = await waitVerify()
        if (!isCurrent()) return
        if (reply === '继续登录') return bot.login()
      }
    } else {
      await emitText(
        `[ICQQ:${id}] 请选择设备锁验证方式\n` +
        `短信验证：${verifyHint}短信\n` +
        `扫码验证：扫码完成后，${verifyHint}继续登录\n\n` +
        data.url
      )
      for (;;) {
        const msg = await waitVerify()
        if (!isCurrent()) return
        if (msg === '短信') {
          bot.sendSmsCode()
          await emitText(`[ICQQ:${id}] 短信已发送，请${verifyHint}<验证码>`)
          const code = await waitVerify()
          if (!isCurrent()) return
          return bot.submitSmsCode(code)
        }
        if (msg === '继续登录') return bot.login()
      }
    }
  })

  bot.on('system.login.auth', async data => {
    reconnect.verifying()
    const api = reqPath => `${AUTH_API}/${reqPath}?uin=${id}`
    await emitText(`[ICQQ:${id}] 请打开下方链接完成登录验证\n${AUTH_PAGE}?uin=${id}`)

    const checkStatus = async () => {
      for (let i = 0; i < 60; i++) {
        if (!isCurrent()) return
        try {
          const res = await (await fetch(api('get-verify-status'))).json()
          if (res.status === 1) return bot.login(id, password)
          if (res.status !== 0) logger?.warn?.('登录验证状态异常', res)
        } catch (err) {
          logger?.error?.('登录验证请求错误', err?.message || err)
        }
        await sleep(5000)
      }
      return emitText(`[ICQQ:${id}] 登录验证超时，${retry}`)
    }

    try {
      const res = await (await fetch(api('query-bound-phone'))).json()
      if (res?.retcode === 0) {
        logger?.info?.('存在设备信息缓存，开始登录验证')
        return checkStatus()
      }
    } catch (err) {
      logger?.warn?.('查询设备信息缓存失败', err?.message || err)
    }

    let ticket
    for (let i = 0; i < 60; i++) {
      if (!isCurrent()) return
      try {
        const res = await (await fetch(api('get-ticket'))).json()
        if (res.status === 0 && res.data?.ticket && res.data?.randstr) {
          ticket = res.data
          break
        }
        if (res.status !== 1) logger?.warn?.('ticket 状态异常', res)
      } catch (err) {
        logger?.error?.('ticket 请求错误', err?.message || err)
      }
      await sleep(5000)
    }
    if (!ticket) return emitText(`[ICQQ:${id}] ticket 验证超时，${retry}`)

    const sig = decodeURIComponent(data.url || '').match(/sig=([^&]+)/)?.[1]
    if (!sig) logger?.warn?.('sig 提取失败')

    const payload = {
      version: bot.apk?.ver,
      sig,
      ticket: ticket.ticket,
      randstr: ticket.randstr,
      guid: data.device?.guid,
      qimei: data.device?.qimei,
      appid: data.device?.subappid
    }

    for (let i = 0; i < 5; i++) {
      if (!isCurrent()) return
      try {
        const res = await (await fetch(api('upload-qqInfo'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })).json()
        if (res.status === 0) {
          logger?.info?.('设备信息上传成功，开始登录验证')
          return checkStatus()
        }
        logger?.warn?.('设备信息上传返回异常', res)
      } catch (err) {
        logger?.error?.('设备信息上传错误', err?.message || err)
      }
      await sleep(5000)
    }
    return emitText(`[ICQQ:${id}] 设备信息上传超时，${retry}`)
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

const DEFAULTS = {
  enable: true,
  kickoff: true,
  interval: 5,
  max_interval: 300,
  max_attempts: 0
}

const LOGIN_TIMEOUT = 120000

function toNumber (value, fallback, min = 0, max = Infinity) {
  const num = Number(value)
  return Number.isFinite(num) && num >= min ? Math.min(num, max) : fallback
}

function trackLogin (bot, canLogin) {
  const login = bot.login.bind(bot)
  const state = { pending: 0, started: 0 }
  bot.login = (...args) => {
    if (!canLogin()) return Promise.resolve()
    state.pending++
    state.started = Date.now()
    return Promise.resolve(login(...args)).finally(() => state.pending--)
  }
  return state
}

export function setupReconnect (bot, { id, password, notify, options, log: customLog } = {}) {
  const conf = options === false ? { enable: false } : options || {}
  const interval = toNumber(conf.interval, DEFAULTS.interval, 1)
  const opt = {
    enable: conf.enable !== false,
    kickoff: conf.kickoff !== false,
    interval,
    max_interval: Math.max(toNumber(conf.max_interval, DEFAULTS.max_interval, 1), interval),
    max_attempts: Math.floor(toNumber(conf.max_attempts, DEFAULTS.max_attempts, 0))
  }
  const state = {
    attempts: 0,
    timer: null,
    offline: false,
    paused: false,
    stopped: false,
    restricted: false,
    cause: '',
    retry_timer: null,
    retry_timer_at: 0
  }
  const login = trackLogin(bot, () => !state.restricted)

  for (const cause of ['kickoff', 'network']) {
    bot.on(`system.offline.${cause}`, () => {
      state.cause = cause
    })
  }

  const log = customLog || ((level, ...msg) => globalThis.logger?.[level]?.(`[ICQQ:${id}]`, ...msg))

  function status (event) {
    if (typeof notify !== 'function') return
    try {
      notify(event)
    } catch (err) {
      log('error', '发送状态通知错误', err?.message || err)
    }
  }

  function delay () {
    return Math.min(opt.interval * 2 ** Math.max(state.attempts - 1, 0), opt.max_interval)
  }

  function clear () {
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
  }

  function schedule (seconds) {
    clear()
    state.timer = setTimeout(check, (seconds ?? delay()) * 1000)
    state.timer.unref?.()
  }

  function stop (reason) {
    clear()
    state.stopped = true
    state.offline = false
    if (reason) log('warn', `已停止自动重连：${reason}`)
  }

  function retrying () {
    const timer = bot.login_timer
    if (timer) {
      if (timer !== state.retry_timer) {
        state.retry_timer = timer
        state.retry_timer_at = Date.now()
        return true
      }
      if (Date.now() - state.retry_timer_at < LOGIN_TIMEOUT) return true
    } else state.retry_timer = null
    return login.pending > 0 && Date.now() - login.started < LOGIN_TIMEOUT
  }

  function check () {
    state.timer = null
    if (!state.offline || state.stopped) return
    if (bot.isOnline()) return online()
    if (state.paused) return
    if (retrying()) return schedule(opt.interval)

    if (opt.max_attempts && state.attempts >= opt.max_attempts) {
      log('error', `自动重连失败，已达最大次数 ${opt.max_attempts}`)
      stop()
      status({ type: 'failed', id })
      return
    }

    state.attempts++
    log('mark', `账号离线，自动重连第 ${state.attempts} 次`)
    Promise.resolve(bot.login(id, password)).catch(err => log('error', '自动重连错误', err?.message || err))
    if (state.offline && !state.stopped && !state.paused) schedule()
  }

  function online () {
    if (state.restricted) return false
    const reconnected = state.attempts > 0
    clear()
    state.attempts = 0
    state.offline = false
    state.paused = false
    state.stopped = false
    state.cause = ''
    if (reconnected) status({ type: 'online', id })
    return reconnected
  }

  function offline (message) {
    const cause = state.cause
    state.cause = ''
    if (state.restricted) return 'silent'
    if (message === '主动下线') {
      stop()
      return 'silent'
    }
    if (!opt.enable || state.stopped) return 'manual'
    if (cause === 'kickoff' && !opt.kickoff) return 'manual'
    if (state.paused) return 'silent'
    if (!state.offline) log('warn', `账号离线（${cause || '未知原因'}）：${message || ''}`)
    state.offline = true
    schedule(opt.interval)
    return 'auto'
  }

  function verifying () {
    if (!state.offline || state.paused || state.stopped) return
    state.paused = true
    clear()
    log('warn', '登录需要人工验证，已暂停自动重连')
  }

  function fail (data = {}) {
    if (state.restricted) return false
    const code = Number(data.code)
    const restricted = code > -10300 && code < -10200
    if (restricted || (state.offline && !state.stopped)) {
      stop(`登录错误（${data.code ?? ''}）：${data.message || ''}`)
    }
    if (restricted) {
      state.restricted = true
      bot.terminate?.()
    }
    return true
  }

  function manualLogin (...args) {
    state.restricted = false
    state.stopped = false
    return bot.login(...args)
  }

  return { offline, online, verifying, fail, stop, manualLogin }
}

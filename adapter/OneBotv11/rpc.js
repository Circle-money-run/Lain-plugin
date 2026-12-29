import { randomUUID } from 'node:crypto'

// 每个连接独立持有请求。旧连接的回包和关闭事件不能影响新连接。
export class OneBotRPC {
  constructor (ws, timeout = 60000) {
    this.ws = ws
    this.timeout = timeout
    this.pending = new Map()
    this.closed = false
  }

  request (action, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.closed || (this.ws.readyState != null && this.ws.readyState !== 1)) {
        return reject(new Error('OneBot 连接不可用'))
      }
      const echo = randomUUID()
      const frame = JSON.stringify({ action, params, echo })
      const timer = setTimeout(() => this.finish(echo, new Error(action + ' 请求超时')), this.timeout)
      this.pending.set(echo, { action, resolve, reject, timer })
      try {
        this.ws.send(frame, error => {
          if (error) this.finish(echo, error)
        })
      } catch (error) {
        this.finish(echo, error)
      }
    })
  }

  finish (echo, error, response) {
    const task = this.pending.get(echo)
    if (!task) return
    this.pending.delete(echo)
    clearTimeout(task.timer)
    if (error) return task.reject(error)
    const { status, retcode } = response
    const code = Number(retcode)
    if (status === 'failed' || (retcode == null ? !['ok', 'async'].includes(status) : ![0, 1].includes(code))) {
      // 不把请求参数或完整响应带进错误日志。
      const failure = new Error(task.action + ' 请求失败 (' + (retcode ?? status) + ')')
      failure.retcode = retcode
      failure.status = status
      Object.defineProperty(failure, 'response', { value: response })
      return task.reject(failure)
    }
    task.resolve(response)
  }

  close () {
    this.closed = true
    for (const echo of this.pending.keys()) this.finish(echo, new Error('OneBot 连接已断开'))
  }
}

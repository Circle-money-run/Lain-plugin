import express from 'express'
import fs from 'fs'
import { createServer } from 'http'
import Cfg from '../lib/config/config.js'
import LagrangeCore from './LagrangeCore/index.js'
import ComWeChat from './WeChat/index.js'
import shamrock from './shamrock/index.js'
import LLOneBot from './LLOneBot/index.js'
import OneBotv11 from './OneBotv11/index.js'

class WebSocket {
  constructor () {
    this.port = Cfg.port
    this.path = {
      '/Shamrock': shamrock,
      '/ComWeChat': ComWeChat,
      '/LagrangeCore': LagrangeCore,
      '/LLOneBot': LLOneBot,
      '/OneBotv11': OneBotv11
    }
  }

  start () {
    this.server()
  }

  async server () {
    lain.echo = new Map()
    Bot.lain.loginMap = new Map()
    lain.Files = new Map()
    const app = express()
    this.Server = createServer(app)

    // 日志中间件
    app.use((req, res, next) => {
      const { method, url } = req
      const ip = req.headers['x-forwarded-for'] || req.connection.remoteAddress
      logger.info(`[请求日志] ${method} ${url} 来自IP: ${ip}`)
      next()
    })

    // 设置静态文件服务
    app.use('/api/File', express.static(process.cwd() + '/temp/FileToUrl'))

    // GET
    app.get('/api/File/:token', async (req, res) => {
      const ip = req.headers['x-forwarded-for'] || req.connection.remoteAddress
      const token = req.params.token
      const filePath = process.cwd() + '/temp/FileToUrl/' + req.params.token
      logger.mark('[GET请求] ' + logger.blue(`[${token}] ->[${req.get('host')}] ->[${ip}]`))

      try {
        const File = lain.Files.get(filePath)

        if (File) {
          res.setHeader('Content-Type', 'application/octet-stream')
          res.setHeader('Content-Disposition', 'inline')
          logger.mark('[发送文件] ' + logger.blue(`[${token}] => [${File.md5}] => [${ip}]`))
          fs.createReadStream(filePath).pipe(res)
        } else {
          res.status(410).json({ status: 'failed', message: '资源过期' })
          logger.mark('[请求返回] ' + logger.blue(`[${token}] => [文件已过期] => [${ip}]`))
        }
      } catch (error) {
        res.status(500).json({ status: 'failed', message: '哎呀，报错了捏' })
        logger.mark('[请求返回] ' + logger.blue(`[${token}] => [服务器内部错误] => [${ip}]`))
        logger.error(error)
      }
    })

    // POST
    app.post('/api/submit', (req, res) => {
      const ip = req.headers['x-forwarded-for'] || req.connection.remoteAddress
      logger.mark(`[POST请求] ${req.url} 来自IP: ${ip}`)
      res.json({ message: 'POST请求已接收', ip })
    })

    this.Server.on('upgrade', (request, socket, head) => {
      const pathname = request.url
      if (!this.path[pathname]) {
        logger.error(`未知连接，已拒绝连接：${request.url}`)
        return socket.destroy()
      }

      this.path[pathname].handleUpgrade(request, socket, head, (socket) => {
        this.path[pathname].emit('connection', socket, request)
      })
    })

    this.Server.listen(this.port, async () => this.log())

    this.Server.on('error', async (error) => {
      if (error.code === 'EADDRINUSE') {
        logger.error(`[Lain-plugin] 端口${this.port}已被占用请自行解除`)
      } else {
        logger.error(error)
      }
    })
  }

  log () {
    logger.info('Lain-plugin', `HTTP服务器：${logger.blue(`http://localhost:${this.port}`)}`)
    Object.entries(this.path).forEach(([key, value]) => {
      logger.info('Lain-plugin', `本地 ${key.replace('/', '')} 连接地址：${logger.blue(`ws://localhost:${this.port}${key}`)}`)
    })
  }
}

export default new WebSocket()
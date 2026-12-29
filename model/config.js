import fs from 'fs'
import Yaml from 'yaml'

const _path = process.cwd() + '/plugins/Lain-plugin/config'

const packYZ = JSON.parse(fs.readFileSync('./package.json', 'utf-8'))
const BotCfg = Yaml.parse(fs.readFileSync('./config/config/bot.yaml', 'utf8'))
const packLain = JSON.parse(fs.readFileSync('./plugins/Lain-plugin/package.json', 'utf-8'))

const { name, version, adapter, dependencies } = packLain
const qqSdkName = '@windtrace/qq-group-bot'
const qqSdkVersion = dependencies[qqSdkName].replace(/^\^/, '')
Bot.lain = {
  /** 云崽信息 */
  ...packLain,
  /** 配置文件夹路径 */
  _path,
  BotCfg,
  /** 全部频道列表 */
  guilds: {},
  /** 适配器版本及依赖 */
  adapter: {
    lain: {
      /** 插件 */
      version: {
        id: '喵崽',
        name,
        version
      },
      /** 主体 */
      apk: {
        display: 'Miao-Yunzai',
        version: packYZ.version
      }
    },
    QQGuild: {
      /** 插件 */
      version: {
        id: '私域',
        name: 'QQ频道',
        version: adapter.QQGuild
      },
      /** 依赖包 */
      apk: {
        display: qqSdkName,
        version: qqSdkVersion
      }
    },
    stdin: {
      /** 插件 */
      version: {
        id: 'stdin',
        name: '标准输入',
        version: adapter.stdin
      },
      /** 依赖包 */
      apk: {
        display: '',
        version: ''
      }
    },
    QQBot: {
      /** 插件 */
      version: {
        id: 'QQBot',
        name: 'QQBot',
        version: adapter.QQBot
      },
      /** 依赖包 */
      apk: {
        display: qqSdkName,
        version: qqSdkVersion
      }
    },
    Kook: {
      /** 插件 */
      version: {
        id: 'Kook',
        name: 'Kook',
        version: adapter.Kook
      },
      /** 依赖包 */
      apk: {
        display: 'KOOK API',
        version: '3'
      }
    },
    Discord: {
      /** 插件 */
      version: {
        id: 'Discord',
        name: 'Discord',
        version: adapter.Discord
      },
      /** 依赖包 - 暂时没决定好用哪个库 */
      apk: {
        display: 'discord.js',
        version: dependencies['discord.js'].replace('^', '')
      }
    },
    Telegram: {
      /** 插件 */
      version: {
        id: 'Telegram',
        name: 'Telegram',
        version: adapter.Telegram || '1.0.0'
      },
      /** 依赖包 */
      apk: {
        display: 'Telegram Bot API',
        version: 'native'
      }
    },
    ICQQ: {
      /** 插件 */
      version: {
        id: 'ICQQ',
        name: 'ICQQ',
        version: adapter.ICQQ || '1.0.0'
      },
      /** 依赖包 */
      apk: {
        display: '@icqqjs/icqq',
        version: 'standalone'
      }
    }
  }
}

// 椰奶普通状态读取 apk.ver，Pro 状态读取 apk.version。
for (const { apk } of Object.values(Bot.lain.adapter)) {
  if (apk) apk.ver ??= apk.version
}

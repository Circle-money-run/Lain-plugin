import { kook } from '../adapter/Kook/index.js'

export class kookCfg extends plugin {
    constructor() {
        super({
            name: "KOOK设置",
            dsc: "KOOK设置",
            event: "message",
            priority: 1,
            rule: [
                {
                    reg: /^#kook设置.*$/i,
                    fnc: "kookCfg",
                    log: false
                },
                {
                    reg: /^#kook(开启|关闭|禁用)卡片发送$/i,
                    fnc: "kookSendCard"
                },
                {
                    reg: /^#kook(开启|关闭|禁用)按钮发送$/i,
                    fnc: "kookSendButton"
                },
                {
                    reg: /^#kook(开启|启用|关闭|禁用)自动连接$/i,
                    fnc: "kookAutoConnect"
                },
                {
                    reg: /^#kook(\d+)?上线$/i,
                    fnc: "kookOnline"
                },
                {
                    reg: /^#kook(\d+)?下线$/i,
                    fnc: "kookOffline"
                },
                {
                    reg: /^#kook(状态)?列表$/i,
                    fnc: "botList"
                }
            ]
        });
    }

    async kookCfg (e) {
        if (!e.isMaster) return false
        if (e.group_id || e.message_type !== 'private') return e.reply('请在本机 Account.yaml 的 Kook 节点 配置令牌，勿在群聊中发送')
        const token = e.raw_message.replace(/^#kook设置/i, '').trim()
        if (!/^[!-~]+$/.test(token)) return e.reply('KOOK 令牌格式错误')
        let duplicate = false
        kook.update(cfg => {
            duplicate = cfg.bot.some(i => i.token === token)
            if (duplicate) return false
            cfg.bot.push({ id: cfg.bot.length + 1, name: '', uin: '', token })
        })
        if (duplicate) return e.reply('该账号已配置')
        await kook.connect(token)
        return e.reply(`KOOK 设置成功，状态：${kook.status(token)}`)
    }

    toggle (e, key, label) {
        if (!e.isMaster) return false
        const enabled = /开启|启用/.test(e.raw_message)
        kook.update(cfg => { cfg[key] = enabled })
        return e.reply(`KOOK${label}已${enabled ? '开启' : '关闭'}${key === 'autoConnect' ? '，下次启动生效' : ''}`)
    }

    kookSendCard (e) { return this.toggle(e, 'sendCard', '卡片发送') }
    kookSendButton (e) { return this.toggle(e, 'sendButton', '按钮发送') }
    kookAutoConnect (e) { return this.toggle(e, 'autoConnect', '自动连接') }
    kookOnline (e) { return this.change(e, true) }
    kookOffline (e) { return this.change(e, false) }
    botList (e) { return this.change(e) }

    async change (e, online) {
        if (!e.isMaster) return false
        const { bot } = kook.config()
        if (!bot.length) return e.reply('目前没有KOOK账号，请在本机 Account.yaml 的 Kook 节点 配置')
        const num = /^#kook(\d+)/i.exec(e.raw_message)?.[1]
        const accounts = num ? [bot[Number(num) - 1]] : bot
        if (!accounts[0]) return e.reply('序号错误')
        if (online !== undefined) {
            await Promise.all(accounts.map(i => online ? kook.connect(i.token) : kook.stop(i.token)))
        }
        const latest = kook.config().bot
        return e.reply(accounts.map(i => {
            const item = latest.find(a => a.token === i.token) || i
            return `ID: ${bot.indexOf(i) + 1}, 名称: ${item.name}, UIN: ${item.uin}, 状态: ${kook.status(i.token)}`
        }).join('\n'))
    }
}

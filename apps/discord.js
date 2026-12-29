import { accounts } from "../lib/config/accounts.js";
import { routes } from "../adapter/Discord/proxy.js";
import Discord from "../adapter/Discord/index.js";
import common from "../lib/common/common.js";

export class discordCfg extends plugin {
    constructor() {
        const ruler = [
            {
                reg: /^#dc设置.*$/i,
                fnc: "dcCfg",
                log: false
            },
            {
                reg: /^#dc(开启|启用|关闭|禁用)自动连接$/i,
                fnc: "dcAutoConnect"
            },
            {
                reg: /^#dc(开启|关闭|禁用)按钮发送$/i,
                fnc: "dcSendButton"
            },
            {
                reg: /^#dc(\d+)?上线$/i,
                fnc: "dcOnline"
            },
            {
                reg: /^#dc(\d+)?下线$/i,
                fnc: "dcOffline"
            },
            {
                reg: /^#dc(?:代理状态|重连|(?:代理|反代)(?!状态).*)$/i,
                fnc: "network",
                permission: "master",
                log: false
            },
            {
                reg: /^#dc(?:(状态)?列表|账号)$/i,
                fnc: "botList"
            }
        ];

        super({
            name: "Discord设置",
            dsc: "Discord设置",
            event: "message",
            priority: 1,
            rule: ruler
        });
    }

    async network(e) {
        if (!e.isMaster) return false;
        if (e.group_id || e.guild_id || e.isGroup || !(e.isPrivate || e.message_type === "private")) {
            return e.reply("请在主人私聊中管理 Discord 网络设置");
        }
        const [, command, value] = /^#dc(代理状态|重连|代理|反代)(.*)$/i.exec((e.msg || e.raw_message).trim());
        const cfg = accounts.read("Discord");
        if (command === "代理状态") {
            try {
                const settings = routes(cfg);
                const enabled = Object.keys(settings).filter(key => settings[key]);
                return e.reply(`Discord 已配置：${enabled.join("、") || "直连"}，重连后生效`);
            } catch { return e.reply("Discord 网络配置无效，请检查本机 Account.yaml"); }
        }
        if (command === "重连") {
            try { routes(cfg); } catch { return e.reply("Discord 网络配置无效，未断开现有连接"); }
            if (!cfg.bot.length) return e.reply("尚未配置 Discord 账号");
            await e.reply("正在按当前配置重连全部 Discord 账号");
            let count = 0;
            for (const item of cfg.bot) {
                try {
                    const active = Bot[item.uin];
                    if (active && (active.adapter !== "Discord" || !await active.stop())) continue;
                    if (await new Discord(false).connect(item.token)) count++;
                } catch { common.warn("Lain-plugin", "Discord 重连失败"); }
            }
            return e.reply(`Discord 重连成功 ${count}/${cfg.bot.length}`);
        }
        const key = command === "代理" ? "proxy" : "reverseProxy";
        const address = value.trim();
        try {
            routes({ [key]: address });
            accounts.update("Discord", current => {
                if (key === "reverseProxy" && address && current.reverseProxy && typeof current.reverseProxy === "object") {
                    current.reverseProxy.api = address;
                } else current[key] = address;
            });
        } catch { return e.reply("设置失败，请检查地址格式和本机配置文件"); }
        return e.reply(`Discord ${command}已${address ? "设置" : "清除"}，发送 #DC重连 或重启后生效`);
    }

    // 设置Discord
    async dcCfg(e) {
        if (!e.isMaster) { return false; }

        if (e.group_id || e.guild_id || !(e.isPrivate || e.message_type === "private")) return e.reply("请在本机 Account.yaml 配置令牌");
        const reg = /^#dc设置(.*)$/i;
        if (reg.exec(e.raw_message) === null) { return false; }
        const token = reg.exec(e.raw_message)[1].trim();

        if (!token) return e.reply("Discord 令牌不能为空");
        accounts.update("Discord", cfg => {
            cfg.bot.push({ id: cfg.bot.length + 1, uin: "", name: "", token });
        });
        e.reply(`Discord设置成功, 正在尝试重新连接Discord`);

        await new Discord(false).connect(token);
    }

    // 开启/关闭Discord自动连接
    async dcAutoConnect(e) {
        if (!e.isMaster) { return false; }

        const enabled = /开启|启用/.test(e.raw_message);
        accounts.update("Discord", cfg => { cfg.autoConnect = enabled; });
        e.reply(`Discord自动连接${enabled ? "已开启" : "已关闭"}`);
    }

    // 开启/关闭Discord按钮发送
    async dcSendButton(e) {
        if (!e.isMaster) { return false; }

        const enabled = /开启/.test(e.raw_message);
        accounts.update("Discord", cfg => { cfg.sendButton = enabled; });
        e.reply([
            `Discord按钮发送${enabled ? "已开启" : "已关闭"}`,
            `请手动将lib/plugins/loader.js中 'segment.button () => ""' 修改为 'segment.button = (...data) => { return { type: 'button', data: data } }'\n`,
            `修改全局 segment.button 会影响喵崽主账号的消息发送，请谨慎修改。\n`,
            `\n重启后生效~`
        ])
    }

    // Discord上线
    async dcOnline(e) {
        if (!e.isMaster) { return false; }

        const data = accounts.read("Discord");
        const num = parseInt(/^#dc(\d+)?上线$/i.exec(e.raw_message)[1]);

        if (!data.bot.length) return e.reply("请先在本机 Account.yaml 配置 Discord 账号");
        if (num <= 0 || num > data.bot.length) return e.reply("序号错误");
        const selected = Number.isNaN(num) ? data.bot : [data.bot[num - 1]];
        let online = 0;
        for (const item of selected) {
            if (Bot[item.uin]?.adapter === "Discord" || await new Discord(false).connect(item.token)) online++;
        }
        return e.reply(`Discord 在线 ${online}/${selected.length}`);
    }

    // Discord下线
    async dcOffline(e) {
        if (!e.isMaster) { return false; }

        const num = parseInt(/^#dc(\d+)?下线$/i.exec(e.raw_message)[1]);
        const dcList = Array.from(Bot?.adapter).filter(item => { return item.toString().startsWith('dc_') }) || [];

        if (Number.isNaN(num)) {
            if (dcList.length === 0) { e.reply("目前没有Discord账号在线"); return false; }
            else { dcList.forEach(item => Bot[item].stop()); e.reply("Discord已全部下线"); }
        }
        else {
            if (num <= 0 || num > dcList.length) { e.reply("序号错误"); return false; }

            if (dcList.length === 0) { e.reply("目前没有Discord账号在线"); return false; }
            else {
                const discord = dcList[num - 1];
                
                const bot_id = Bot[discord].uin;
                const bot_name = Bot[discord].nickname;
                Bot[discord].stop();
                e.reply(`Discord ${bot_name}(${bot_id}) 已下线`);
            }
        }
    }

    // 显示Discord列表
    async botList(e) {
        if (!e.isMaster || e.group_id || e.guild_id || !(e.isPrivate || e.message_type === "private")) return false;

        const cfg = accounts.read("Discord");
        const dcList = Array.from(Bot?.adapter).filter(item => { return item.toString().startsWith('dc_') }) || [];

        if (cfg.bot.length === 0) { e.reply("目前没有Discord账号"); return false; }

        let statusList = [];
        for (const item of cfg.bot) {
            statusList.push({ id: item.id, name: item.name, uin: item.uin, status: dcList.includes(item.uin) ? "在线" : "离线" });
        }

        e.reply(
            statusList.map(
                item => `ID: ${item.id}, 名称: ${item.name}, UIN: ${item.uin}, 状态: ${item.status}`
            ).join("\n")
        );
    }
}
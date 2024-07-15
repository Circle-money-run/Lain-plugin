import fs from "fs";
import _ from "lodash";
import path from "path";
import YAML from "yaml";
import Kasumi from "kasumi.js";
import forward from "../../model/tool.js";
import common from "../../lib/common/common.js";
import Runtime from "../../../../lib/plugins/runtime.js";

export default class Kook {
    constructor() {
        this.adapter = "Kook";
        this.cfgPath = path.join(process.cwd(), "plugins", "Lain-plugin", "config", "config", "Kook.yaml");
        this.card_theme = ["primary", "success", "danger", "warning", "info", "secondary", "none"];

        const cfg = YAML.parse(fs.readFileSync(this.cfgPath, "utf-8"));

        if (cfg.autoConnect) {
            this.autoConnect();
        }
    }

    // 自动连接KOOK
    async autoConnect() {
        const cfg = YAML.parse(fs.readFileSync(this.cfgPath, "utf-8"));
        if (!cfg.bot || cfg.bot.length === 0) {
            common.warn("Lain-plugin", `KOOK配置文件中未找到bot配置`);
            common.info("Lain-plugin", `请使用 '#kook设置'+token 配置KOOK`);
            return false;
        }
        else {
            for (const item of cfg.bot) {
                // 如果已经连接过了, 则跳过
                if (Bot?.adapter?.includes(`${item.uin}`)) { continue; }

                await this.connect(item.token);
            }
        }
    }

    // 连接KOOK
    async connect(token) {
        this.bot = new Kasumi({ type: "websocket", token: token });
        await new Promise((resolve) => {
            this.bot.once("connect.*", resolve);
            this.bot.connect();
        });

        if (!this.bot.me?.userId) {
            return `KOOK连接失败`;
        }

        this.id = `ko_${this.bot.me.userId}`;

        common.info(this.id, `KOOK适配器连接成功, 正在加载资源...`);

        Bot[this.id] = {
            ...this.bot,
            sdk: this.bot,
            stop: () => this.stop(this.id),
            bkn: 0,
            adapter: this.adapter,
            uin: this.id,
            tiny_id: this.id,

            nickname: this.bot.me.username || "KOOK",
            avatar: this.bot.me.avatar || "https://img.kookapp.cn/assets/item/resources/logo.png",
            stat: { start_time: Date.now() / 1000, recv_msg_cnt: 0, send_msg_cnt: 0, send_img_cnt: 0 },

            apk: Bot.lain.adapter.Kook.apk,
            version: Bot.lain.adapter.Kook.version,

            fl: new Map(),
            gl: new Map(),
            gml: new Map(),
            guilds: new Map(),
            roles: new Map(),

            pickFriend: user_id => this.pickFriend(this.id, user_id),
            get pickUser() { return this.pickFriend },

            pickMember: (group_id, user_id) => this.pickMember(this.id, group_id, user_id),
            pickGroup: group_id => this.pickGroup(this.id, group_id),

            getGroupArray: () => this.getGroupArray(this.id),
            getGroupList: () => this.getGroupList(this.id),
            getGroupMap: () => this.getGroupMap(this.id),

            getUserIntimacy: (user_id) => this.getUserIntimacy(this.id, user_id),

            readMsg: async () => await common.recvMsg(this.id, "Kook", true),
            MsgTotal: async (type) => await common.MsgTotal(this.id, "Kook", type, true),
        }

        if (!Bot.adapter.includes(String(this.id))) { Bot.adapter.push(String(this.id)); }

        this.bot.on("message.*", data => this.makeMessage(this.id, data));
        this.bot.on("event.*", data => this.makeEvent(this.id, data));

        const startTime = Date.now();
        await this.loadAllResources(this.id);
        const endTime = Date.now();

        // 更新配置文件中的bot信息
        const cfg = YAML.parse(fs.readFileSync(this.cfgPath, "utf-8"));
        const item = cfg.bot.find(item => item.token === token);
        if (item) {
            item.uin = this.id;
            item.name = Bot[this.id].nickname;
            fs.writeFileSync(this.cfgPath, YAML.stringify(cfg), "utf-8");
        }

        common.info(this.id, `Kook加载资源完成, 用时: ${(endTime - startTime) / 1000}s`);
    }

    // 构造ICQQ消息并传递给喵崽, 如果有未知消息类型则会打印警告
    async makeMessage(id, event) {
        const data = {
            bot: Bot[id],
            adapter: this.adapter,
            post_type: "message",
            self_id: id,
            user_id: `ko_${event.authorId}`,
            raw: event,
            raw_message: "",
            message: [],
            message_id: event.messageId,
            sender: event.author,
            atme: false,
        }
        data.bot.fl.set(data.user_id, data.sender);

        // At all
        if (event.isMentionAll) {
            data.message.push({ type: "at", qq: "all", text: "@全体成员" });
            data.raw_message += "@全体成员 ";
        }

        // At online
        if (event.isMentionHere) {
            data.message.push({ type: "at", qq: "online", text: "@在线成员" });
            data.raw_message += "@在线成员 ";
        }

        // At user(s)
        if (Array.isArray(event.mention) && event.mention.length > 0) {
            for (const user of event.mention) {
                const userInfo = await getUserInfo(id, `ko_${user}`);
                data.message.push({ type: "at", qq: `ko_${user}`, text: `@${userInfo?.nickname || userInfo?.username || "未知用户"}` });
                data.raw_message += `@ko_${user} `;
            }
            if (data.at.includes(data.self_id)) {
                data.atme = true;
            }
        }

        // Quote message
        if (event?.rawEvent?.extra?.quote) {
            data.source = {
                user_id: data.user_id,
                time: event.rawEvent.extra.quote?.create_at,
                message_id: event.rawEvent.extra.quote?.rong_id,
                seq: 0,
                rand: 0,
                message: event.rawEvent.extra.quote?.content,
            }
        }

        // Message type
        switch (event.messageType) {
            // 1是文本消息(现在文本消息似乎都转成了MarkDown消息, 应该是不需要处理的...)
            case 1:
                common.debug(id, `文本消息: ${event.content}`);
                break

            // 2是图片消息
            case 2:
                data.message.push({ type: "image", url: event.content, file: `${event.content.split('/').pop()}` })
                data.raw_message += `[图片: ${event.content}]`;
                break

            // 3是视频消息
            case 3:
                data.message.push({ type: "video", url: event.content, file: `${event.content.split('/').pop()}` })
                data.raw_message += `[视频: ${event.content}]`
                break

            // 4是文件消息
            case 4:
                data.message.push({ type: "file", url: event.content })
                data.raw_message += `[文件: ${event.content}]`
                break

            // 8是语音消息
            case 8:
                data.message.push({ type: "record", url: event.content })
                data.raw_message += `[音频: ${event.content}]`
                break

            // 9是MarkDown消息, 现在正常用户发的好像都是MarkDown消息?
            case 9:
                data.content = event.content.replace(/\\(.)
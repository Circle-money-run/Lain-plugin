# 这里是一处Lain-Plugin备份仓库，有一定修改
## 简介
`Lain-plugin` 是为 `Miao-Yunzai` 开发的多适配器插件，支持 OneBot v11、QQ 官方机器人、微信、KOOK 和 Discord 等平台。


### 适用于`Lain-plugin`的`QQBot`适配器的统计插件:[22009-plugin](https://gitee.com/zzwh12/22009-plugin)

## 使用

发送 `#Lain帮助` 或 `#铃音帮助` 查看常用命令。主人可进入全局、控制台、管理、QQBot、KOOK、Discord、三叶草和微信分类。没有键盘时直接发送图片中的分类命令，例如 `#LainQQBot帮助`。详见[内置菜单](docs/QQBot.md#内置菜单)。

### 0. 可选设置

仅通过适配器接入时，可在 Miao-Yunzai 的 `config/config/bot.yaml` 中设置 `skip_login: true`，跳过主框架的账号登录。

### 1.安装插件

在`Miao-Yunzai`根目录执行

### Gitee:
```
git clone --depth=1 https://gitee.com/lylnspace/Lain-plugin ./plugins/Lain-plugin
```
### GitHub
```
git clone --depth=1 https://github.com/Circle-money-run/Lain-plugin ./plugins/Lain-plugin
```
### ghproxy安装:
```
git clone --depth=1 https://ghp.ci/https://github.com/Circle-money-run/Lain-plugin ./plugins/Lain-plugin
```

### 2.安装依赖

```
pnpm install -P
```

`安装失败再用这个：`
```
pnpm config set sharp_binary_host "https://npmmirror.com/mirrors/sharp" && pnpm config set sharp_libvips_binary_host "https://npmmirror.com/mirrors/sharp-libvips" && pnpm install -P
```

### PS：若您使用的是ws地址是llonebot，请使用此椰奶进行点赞（止语的椰奶点不起）
```
https://gitee.com/lylnspace/yenai-plugin
```

### 3.使用适配器

请点击查看对应教程~
PS:LLOneBot地址支持大部分onebot协议,如napcat,ws-plugin,lagrange等

### 锅巴配置

在锅巴的 Lain-plugin 页面调整标准输入、清理任务、图片缩放、链接白名单、HTTP/WS、QQBot 和 KOOK/Discord。仅向可信管理员开放：修改监听地址可能暴露服务，代理和 WS 目标可能接收凭据。监听、启动任务等需下次启动生效，Discord 代理需重连。

先在本机 `config/config/token.yaml` 配好账号，再编辑 QQBot 表格中对应 AppID；增删行不用于管理账号。小按钮选「跟随全局」会移除账号覆盖，Markdown 选「使用数字类型」才按 type 运行。KOOK 与 Discord 只改 `Account.yaml`；反代仅填 REST 保持字符串，追加网关、CDN 或媒体地址后转为映射。

空输入不清除配置，清空地址、含认证的代理、令牌和账号增删请在本机处理。不要在表单输入密钥。并行改过文件请先刷新再保存。

### QQ 官方机器人

[QQBot 接入与开发指南](./docs/QQBot.md)涵盖群聊、单聊、频道与频道私信，包含 WebSocket 和 Webhook 两套可复制的配置。

1. 本版使用 `@windtrace/qq-group-bot`。从旧版升级后在云崽根目录运行 `pnpm install --filter lain-plugin`。
2. 在 `plugins/Lain-plugin/config/config/token.yaml` 顶层的 `token` 下添加账号。填写 `appid` 和 `secret`，不要仅修改 `default` 示例，也不要把 AppSecret 发到聊天或提交到 Git。
3. 只接群聊和单聊选 `model: 2`，只接频道选 `model: 1`，全部接入选 `model: 0`。默认连接方式是 WebSocket。使用 [Webhook](./docs/QQBot.md#webhook) 时还要配置公网 HTTPS 回调与订阅事件。
4. 重启云崽，或由主人发送 `#Lain重连QQBot` 启动新增账号。修改已连接账号的参数后，用 `#Lain强制重连QQBot`。在可用的测试群中 @机器人 发送一条指令，确认能收到回复。

[管理命令](./docs/QQBot.md#管理命令) · [图片与语音](./docs/QQBot.md#媒体) · [开发接口](./docs/QQBot.md#开发接口) · [常见问题](./docs/QQBot.md#排查问题)

<details><summary>标准输入</summary><blockquote>
 作用：在控制台和在QQ一样执行指令，用于无法登录QQ情况下想执行指令。

 直接把`控制台`当成您的QQ`输入指令`即可！
 
 在 `config/config/Config-Adapter.yaml` 中设置 `Stdin.state`，重启后生效。未设置时兼容读取 `Config-Server.yaml` 的 `stdin`。

 标准输入默认具有主人权限，请限制对控制台的访问。

 支持大部分基础指令，类似于锅巴登录等，不支持显示图片、适配、语音。
  
 自定义椰奶状态头像：在`./plugins/Lain-plugin/resources`文件夹下方创建一个名称为`avatar.jpg`的图片

 标准输入文件保存位置` ./resources/stdin `
 </blockquote></details>

- [PC微信](./docs/WeChat.md)

- [Shamrock](./docs/Shamrock.md)

- [网页版微信](./docs/WeXin.md)

- [Lagrange.Core](./docs/Lagrange.Core.md)


<details><summary>LLOneBot</summary><blockquote>

  下载安装 [LLOneBot](https://github.com/LLOneBot/LLOneBot)，启用反向 WebSocket，添加地址：

  ```
  ws://localhost:2955/LLOneBot
  ```

</blockquote></details>

<details><summary>OneBotv11</summary><blockquote>
 
  ```
  ws://localhost:2955/OneBotv11
  ```

</blockquote></details>

KOOK 与 Discord 共用本机 `config/config/Account.yaml`（[默认模板](config/defSet/Account.yaml)），顶层分别为 `Kook` 和 `Discord`，各自保留 `bot` 数组和开关，不影响 QQBot 或其他平台。首次启动若无此文件，仅按默认模板创建空账号列表；已有 `Account.yaml` 不会被覆盖。旧 `Kook.yaml`、`Discord.yaml` 不再读取、迁移或生成，需使用的账号请在新文件中手动配置。请妥善保护新旧文件，勿提交或分享。

若账号配置无效，请检查本机 YAML、令牌（字符串）、长编号（加引号）及布尔开关，修复后重新启动。写入冲突时请重试；若进程异常退出留下 `Account.yaml.lock` 空目录，确认没有实例写入后再移除。离线测试：`node --test accounts.test.mjs kook.test.mjs`。

<details><summary>KOOK</summary><blockquote>
 
 使用原生 [KOOK v3 HTTP](https://developer.kookapp.cn/doc/http) 和 [WebSocket](https://developer.kookapp.cn/doc/websocket)，无需 KOOK SDK。在开发者中心选择 WebSocket 接收事件并授予所需权限。建议使用 Node.js 22 或更新版本。

 在插件本机 `Account.yaml` 的 `Kook` 节点中配置，保留现有 `bot` 数组，每个账号一项，例如 `- { id: 1, name: "", uin: "", token: "替换为机器人令牌" }`。填写原始令牌，不加 `Bot ` 前缀；登录后自动回填 `name` 和 `uin`。不要在群聊、日志或截图中分享令牌。

 主人私聊 `#kook状态列表` 查看配置顺序及连接状态，`#kook1上线`、`#kook1下线` 操作第一个账号，省略序号操作全部。`autoConnect` 控制启动登录；断线自动重连，手动下线停止重试。`sendCard`、`sendButton` 分别控制卡片和按钮，默认关闭，可用 `#kook开启卡片发送`、`#kook关闭按钮发送` 等即时切换。文件和按钮仍使用平台要求的卡片格式。

 离线验证：在插件目录运行 `node --test kook.test.mjs`。
 
</blockquote></details>

<details><summary>Discord</summary><blockquote>
 
 在本机 `Account.yaml` 的 `Discord` 节点中配置令牌，私聊 `#dc状态列表` 或 `#DC账号` 查看账号。

 主人私聊 `#DC代理 http://127.0.0.1:7890` 设置 HTTP(S) 正向代理，`#DC反代 https://dc.example.com` 设置 REST 反向代理（自动补 `/api`）。`#DC代理`、`#DC反代` 不带地址分别清除正向或全部反向配置。`#DC代理状态` 仅展示已配置项目；`#DC重连` 会重新连接所有配置的 Discord 账号，包括已下线的账号。也可重启生效。建议从其他适配器的主人私聊操作，含密码的代理请只在本机填写。**只使用自己控制或信任的反代服务**，REST 和网关会传递机器人凭据。

```yaml
Discord:
  # 保留现有 bot、autoConnect、sendButton
  proxy: ""
  reverseProxy:
    api: https://dc.example.com/api
    gateway: wss://dc.example.com/gateway
    cdn: https://dc.example.com/cdn
    media: https://dc.example.com/media
```

 未填写的反代项目使用官方地址。正向代理仅用于 Discord REST 和网关（含恢复连接），不更改其他适配器或外部下载器；同时配置时经正向代理访问反代。字符串 `reverseProxy` 仅改 REST，映射下的 `#DC反代 地址` 仅更新 `api`。网关使用与当前 SDK 版本配套的分片策略，依赖升级后需重新验证。
 
</blockquote></details>

### 4.设置主人

- 使用方法
  - 方法1：发送`#设置主人`，随后复制发送控制台的验证码即可成为主人
  - 方法2：发送`#设置主人@用户`，需要你是主人的情况下，指定此用户成为主人

主人可通过`#取消主人@用户`或者`#删除主人@用户`

## 插件更新

- #铃音更新 or #Lain更新

## 如何区分适配器

- `e.adapter` || `Bot[uin].adapter`
- 标准输入：`stdin`
- QQ频道：`QQGuild`
- Shamrock：`shamrock`
- PC微信：`ComWeChat`
- QQBot：`QQBot`
- 网页版微信：`WeXin`
- LagrangeCore: `LagrangeCore`
- LLOneBot: `LLOneBot`
- Kook: `Kook`
- Discord: `Discord`

## 适配进度

- [ ] 微信公众号适配器
- [ ] Telegram适配器
- [x] 标准输入
- [x] 跳过登录QQ
- [x] QQ频道适配器
- [x] PC微信适配器
- [x] 网页版微信适配器
- [x] Shamrock适配器
- [x] QQBot适配器
- [x] LagrangeCore
- [x] KOOK（原生 v3，网关及消息实现参考 [Yunzai-KOOK-Plugin](https://gitee.com/lylnspace/Yunzai-KOOK-Plugin/tree/5c2a2ccce2a89da9e0c9918ec15cb181a3566a9f)）
- [x] Discord
- [x] LLOneBot(XZhouQD贡献代码)
- [x] 转发消息改发送图片(该方法来源于小叶姐姐的ws-plugin)

## 特别鸣谢

以下排名不分先后

- [Miao-Yunzai](https://github.com/yoimiya-kokomi/Miao-Yunzai)
- [索引库](https://github.com/yhArcadia/Yunzai-Bot-plugins-index)
- [OpenShamrock](https://github.com/whitechi73/OpenShamrock)
- [ComWeChat](https://github.com/JustUndertaker/ComWeChatBotClient)
- [wechat4u](https://github.com/nodeWechat/wechat4u/blob/master/run-core.js)
- [@windtrace/qq-group-bot](https://www.npmjs.com/package/@windtrace/qq-group-bot)
- [qq-group-bot](https://github.com/lc-cn/qq-group-bot)
- [QQBot按钮库](https://gitee.com/lava081/button)
- [xiaoye12123](https://gitee.com/xiaoye12123)
- [Lagrange.Core](https://github.com/LagrangeDev/Lagrange.Core)
- [LLOneBot](https://github.com/LLOneBot/LLOneBot)
- [XZhouQD-Lain](https://github.com/XZhouQD/Lain-plugin)
- [cnxysoft-Lain](https://github.com/cnxysoft/Lain-plugin)
- [sky-summer-Lain](https://gitee.com/sky-summer/Lain-plugin)
- [Yunzai-Kook-Plugin](https://github.com/TimeRainStarSky/Yunzai-KOOK-Plugin)
- [ws-plugin](https://github.com/XasYer/ws-plugin)
- [discord.js](https://discord.js.org)

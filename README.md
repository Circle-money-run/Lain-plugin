# Lain-plugin

`Lain-plugin` 是面向 [Miao-Yunzai](https://github.com/yoimiya-kokomi/Miao-Yunzai) 的多平台适配器插件，支持 QQ 官方机器人（群聊 / 单聊 / 频道）、OneBot v11（兼容 LLOneBot、Lagrange.OneBot、NapCat 等）、独立 ICQQ（`@icqqjs/icqq`）、KOOK、Discord、Telegram 及控制台标准输入。

## 快速开始

### 1. 安装插件

在 `Miao-Yunzai` 根目录执行以下任一命令：

```sh
# GitHub
git clone --depth=1 https://github.com/Circle-money-run/Lain-plugin ./plugins/Lain-plugin

# Gitee
git clone --depth=1 https://gitee.com/lylnspace/Lain-plugin ./plugins/Lain-plugin
```

### 2. 安装依赖

在 `Miao-Yunzai` 根目录执行：

```sh
pnpm install --filter lain-plugin
```

如果 `sharp` 二进制下载失败，可先切换镜像源再安装：

```sh
pnpm config set sharp_binary_host "https://npmmirror.com/mirrors/sharp"
pnpm config set sharp_libvips_binary_host "https://npmmirror.com/mirrors/sharp-libvips"
pnpm install -P
```

> [!NOTE]
> - 仅通过适配器运行、不需要主框架登录 ICQQ 时，可在 `Miao-Yunzai` 的 `config/config/bot.yaml` 中设置 `skip_login: true`。
> - 从旧版升级后，请重新运行 `pnpm install --filter lain-plugin` 以同步依赖。

### 3. 设置主人与查看帮助

- **查看帮助**：发送 `#Lain帮助` 或 `#铃音帮助`（主人可按分类查看 `#LainQQBot帮助`、`#LainKOOK帮助`、`#LainDiscord帮助`、`#Lain全局帮助` 等）。
- **查看 ID / 版本**：发送 `#ID` 查看当前会话与个人 ID；发送 `#Lain版本` 查看当前版本与近期变更。
- **设置主人**：
  - 自身认领：发送 `#设置主人`，复制控制台输出的随机验证码回复即可。
  - 主人授权：发送 `#设置主人@用户` 或 `#设置主人 <用户ID>`。
  - 撤销 / 临时禁用：发送 `#取消主人@用户` / `#删除主人@用户`（删除自身需使用 `#强制删除主人`）；发送 `#禁用主人` / `#启用主人` 或 `#恢复主人` 可临时开关自身主人权限。
- **更新插件**：主人发送 `#Lain更新` 或 `#铃音更新`（查看日志：`#铃音更新日志`；丢弃本地修改更新：`#Lain强制更新`）。

## 适配器总览

HTTP / WebSocket 服务默认监听 `127.0.0.1:2955`（可在 `config/config/Config-Server.yaml` 修改），内置鉴权与本机回环保护、结构化脱敏日志、受控临时文件服务（随机文件名、真过期清理与次数限制）、`/health` 健康检查与可选内置 HTTPS / WSS。反向 WebSocket 统一使用 `/OneBotv11` 路径接入。

| 平台 / 协议 | `e.adapter` 标识 | 接入方式 | 默认连接地址 / 配置文件 | 文档 |
| --- | --- | --- | --- | --- |
| QQ 官方机器人（群聊 / 单聊） | `QQBot` | WebSocket / Webhook | `config/config/token.yaml` | [QQBot 与 QQ 频道](docs/QQBot.md) |
| QQ 官方频道 | `QQGuild` | WebSocket / Webhook | `token.yaml` / `Config-QQGuild.yaml` | [QQBot 与 QQ 频道](docs/QQBot.md) |
| OneBot v11（NapCat / LLOneBot / Lagrange 等） | `OneBotv11` | 反向 WS / 正向 WS | `ws://127.0.0.1:2955/OneBotv11` | [OneBot v11](docs/OneBot.md) |
| 独立 ICQQ（`@icqqjs/icqq`，不复用本体） | `ICQQ` | 独立客户端登录 | `config/config/ICQQ.yaml` | [独立 ICQQ](docs/ICQQ.md) |
| KOOK | `Kook` | 原生 v3 API + WebSocket | `config/config/Account.yaml` | [KOOK](docs/KOOK.md) |
| Discord | `Discord` | Discord Gateway + REST | `config/config/Account.yaml` | [Discord](docs/Discord.md) |
| Telegram | `Telegram` | 原生 Bot API 长轮询 | `config/config/Account.yaml` | [Telegram](docs/Telegram.md) |
| 标准输入（控制台） | `stdin` | 终端交互 | `config/config/Config-Adapter.yaml` | [标准输入](docs/Stdin.md) |

## 配置与管理文档

- **[配置、锅巴面板与命令总览](docs/Configuration.md)**：完整列出 `config/config/` 下所有 YAML 文件字段、锅巴（Guoba）可视化配置的安全边界与热更新规则，以及全插件管理命令速查表。
- **[QQBot 与 QQ 频道指南](docs/QQBot.md)**：涵盖 WebSocket / Webhook 接入、原生 Markdown、模板模式、小按钮与按钮优先级、图片与语音媒体、开发接口及排查手册。
- **[更新日志](CHANGELOG.md)**：查看各版本变更与升级注意事项（旧版独立 QQ 频道插件记录见 [docs/CHANGELOG_qg.md](docs/CHANGELOG_qg.md)）。

### 配置文件速览

首次启动插件时，模板会自动复制到 `plugins/Lain-plugin/config/config/`（已有文件不会被覆盖）：

| 文件 | 用途 |
| --- | --- |
| `Config-Server.yaml` | HTTP/HTTPS 与 WS 监听端口、鉴权与回环保护、脱敏日志、临时文件公网地址/有效期/次数、正向 OneBot WS 客户端 |
| `Config-Adapter.yaml` | 标准输入开关与昵称 |
| `Config-other.yaml` | 定时清理 Cron、QQBot DAU 统计开关、URL 白名单、渲染缩放比例 |
| `Config-QQGuild.yaml` | QQ 频道图片压缩参数、二维码撤回时间、频道与子频道黑白名单 |
| `token.yaml` | QQBot / QQGuild 账号列表、连接模式、Markdown、小按钮与按钮优先级 |
| `Account.yaml` | KOOK、Discord 与 Telegram 统一账号配置（旧 `Kook.yaml` / `Discord.yaml` 不再读取） |
| `ICQQ.yaml` | 独立 ICQQ 账号、签名服务、验证站与掉线重连策略（不复用本体 `icqq`） |

> [!CAUTION]
> 请勿将 `token.yaml`、`Account.yaml` 或任何包含 AppSecret、Bot Token、带认证代理地址的文件提交到 Git，也不要在群聊、日志或截图中暴露凭据。

## 开发者参考

### 区分当前适配器

在插件代码中可通过 `e.adapter` 或 `Bot[uin].adapter` 识别消息来源平台：

| 适配器 | 标识值 | `Bot` 实例 ID 格式 |
| --- | --- | --- |
| QQ 官方群聊 / 单聊 | `QQBot` | `<AppID>` |
| QQ 官方频道 | `QQGuild` | `qg_<AppID>` |
| OneBot v11 | `OneBotv11` | `<QQ号>` |
| 独立 ICQQ | `ICQQ` | `<QQ号>` |
| KOOK | `Kook` | `ko_<BotID>` |
| Discord | `Discord` | `dc_<BotID>` |
| Telegram | `Telegram` | `tg_<BotID>` |
| 标准输入 | `stdin` | `stdin` |

### 相关配套插件

- 适用于 `Lain-plugin` QQBot 的统计插件：[22009-plugin](https://gitee.com/zzwh12/22009-plugin)
- 适配 OneBot v11 / LLOneBot 点赞的椰奶插件：[lylnspace/yenai-plugin](https://gitee.com/lylnspace/yenai-plugin)

## 适配进度

- [x] 标准输入（`stdin`）
- [x] 跳过主框架登录（`skip_login`）
- [x] QQ 官方机器人（群聊、单聊、频道、WebSocket & Webhook、原生 Markdown 与交互按钮）
- [x] OneBot v11（反向 WS 与正向 WS 客户端，兼容 LLOneBot / Lagrange.OneBot / NapCat）
- [x] 独立 ICQQ（支持 `@icqqjs/icqq`、`qsign-device`、自定义协议 `data/device.json` 与掉线重连）
- [x] KOOK（原生 v3 API 与网关，多账号）
- [x] Discord（支持多账号及正/反向代理）
- [x] Telegram（原生 Bot API 长轮询，支持多账号、正/反向代理与内联按钮）
- [x] 转发消息改发图片
- [ ] 微信公众号适配器

## 特别鸣谢

以下排名不分先后：

- [Miao-Yunzai](https://github.com/yoimiya-kokomi/Miao-Yunzai)
- [Yunzai-Bot-plugins-index](https://github.com/yhArcadia/Yunzai-Bot-plugins-index)
- [@windtrace/qq-group-bot](https://www.npmjs.com/package/@windtrace/qq-group-bot) · [qq-group-bot](https://github.com/lc-cn/qq-group-bot) · [QQBot 按钮库](https://gitee.com/lava081/button)
- [Yunzai-KOOK-Plugin](https://github.com/TimeRainStarSky/Yunzai-KOOK-Plugin) · [Yunzai-Telegram-Plugin](https://gitee.com/lylnspace/Yunzai-Telegram-Plugin) · [Yunzai-02/ICQQ-Plugin](https://github.com/Yunzai-02/ICQQ-Plugin) · [discord.js](https://discord.js.org)
- [ws-plugin](https://github.com/XasYer/ws-plugin) · [xiaoye12123](https://gitee.com/xiaoye12123)
- [XZhouQD-Lain](https://github.com/XZhouQD/Lain-plugin) · [cnxysoft-Lain](https://github.com/cnxysoft/Lain-plugin) · [sky-summer-Lain](https://gitee.com/sky-summer/Lain-plugin)

# 配置、锅巴面板与命令总览

本页汇总 `Lain-plugin` 的全部配置文件说明、锅巴（Guoba）面板配置规则及内置管理命令。除非另有说明，所有路径均以 `Miao-Yunzai` 根目录为起点。

[配置文件说明](#配置文件说明) · [锅巴可视化配置](#锅巴可视化配置) · [内置命令速查](#内置命令速查)

## 配置文件说明

首次启动插件时，模板会自动从 `plugins/Lain-plugin/config/defSet/` 复制到 `plugins/Lain-plugin/config/config/`。**请勿直接修改 `defSet/` 下的模板文件**；所有用户配置均应修改 `config/config/` 中的对应文件。

> [!NOTE]
> - 仅 `Account.yaml` 由独立的事务写入器初始化和管理（加文件锁防并发覆盖）；旧版 `Kook.yaml`、`Discord.yaml` 不再读取、迁移或生成。
> - 如因进程异常退出残留了 `Account.yaml.lock` 空目录，确认当前无实例正在写入后手动删除该目录即可。
> - `config/config/` 下的所有 YAML 文件（含 `Account.yaml`）在启动时均已启用文件监听，修改后会在控制台打印 `[修改配置文件][config][<文件名>]` 日志；其中 `Account.yaml` 还会自动做脱敏格式校验。常规业务开关（按钮、卡片、Markdown、图床、白名单、渲染缩放等）支持热更新；涉及服务监听地址、端口、定时任务或网络连接参数变更时，需重启或执行对应重连命令。

---

### 1. `Config-Server.yaml`（HTTP 与 WebSocket 服务）

控制插件内置的 HTTP / HTTPS 服务、鉴权与回环保护、结构化脱敏日志、受控临时文件服务、可选的 QQBot 合并转发网页、健康检查（`GET /health`）、反向 WebSocket 接入端口以及可选的正向 OneBot WebSocket 客户端。

```yaml
host: 127.0.0.1      # HTTP 和 WebSocket 监听地址，默认仅限本机
port: 2955           # HTTP 与 WebSocket 共用端口
baseIP: 0.0.0.0      # 临时文件服务主机 IP 或域名（与 baseUrl 二选一）
baseUrl:             # 临时文件与转发网页共用的公网根地址，例如 https://bot.example.com
forward:
  enabled: false     # QQBot 转发网页默认关闭；持有链接者均可查看
  ttlHours: 24       # Redis 记录有效期（整数小时，1–168），只影响新写入的记录
InvalidTime: 30      # 临时文件有效期（秒），到期同步清理内存与磁盘文件
FileMaxTimes: 0      # 临时文件最大下载次数，0 表示不限制（仅按有效期过期）

auth:
  token: ""                      # 全局鉴权令牌，支持 Authorization: Bearer <token> 与 ?access_token=<token>
  headers: {}                    # 可选自定义鉴权请求头（键值对，如 { X-Api-Key: "secret" }）
  allowLoopbackWithoutAuth: true # 未配置鉴权时是否仅允许本机回环直连

https:
  enable: false      # 是否启用内置 HTTPS / WSS 服务（与 HTTP 共用路由与 WebSocket 升级）
  port: 2956         # HTTPS 监听端口；与 port 相同时仅启动 HTTPS
  key: ""            # TLS 私钥文件路径（PEM）
  cert: ""           # TLS 证书文件路径（PEM）

log:
  enable: true       # 是否输出 HTTP / WebSocket 结构化脱敏日志
  level: info        # 访问日志级别：debug | info | mark | warn | error
  pretty: true       # 是否按多行缩进格式化 JSON 日志（false 为紧凑单行）
  quietPaths:        # 静默路径（常规 2xx/3xx 访问不输出日志）
    - /health

Client:              # 可选：正向 OneBot v11 WebSocket 客户端
  qq:                # 连接的机器人 QQ 号（纯数字）
  ws:                # 正向 WS 地址，例如 ws://127.0.0.1:3001
  token:             # Authorization Bearer 鉴权令牌
```

| 字段 | 说明 | 生效方式 |
| --- | --- | --- |
| `host` | 监听地址。默认 `127.0.0.1` 仅允许本机连接；跨主机接入需改为 `0.0.0.0` 并配置 `auth` 鉴权与防火墙 | 重启生效 |
| `port` | HTTP 与 WebSocket 共用端口，默认 `2955`。反向 WS 路径为 `/OneBotv11` | 重启生效 |
| `baseUrl` | 公网根地址。临时文件支持 HTTP(S)，优先于 `baseIP`，拼接 `/api/File/<随机文件名>`；转发网页只接受 HTTPS，拼接 `/forward/<ID>`，不回退到 `baseIP` | 热更新 |
| `forward.enabled` | QQBot 网页链接与网页卡片共用的全局开关，默认 `false`。开启后还需有效的 `baseUrl`、可用的 Redis 及账号的 `other.forwardMethod: url` 或 `card` | 热更新 |
| `forward.ttlHours` | Redis 中转发网页的有效期，整数 `1–168` 小时，默认 `24`。仅影响新写入的记录，已有记录按原 TTL 过期，与 `InvalidTime`、`FileMaxTimes` 无关 | 热更新 |
| `baseIP` | 未设置 `baseUrl` 时，按 `http://<baseIP>:<port>/api/File/<随机文件名>` 生成地址（仅 HTTPS 同端口时使用 `https://`）。注意 `0.0.0.0` 不能作为公网取图地址 | 热更新 |
| `InvalidTime` | 临时文件生成后的有效秒数，默认 `30`；到期后同步清理内存记录与磁盘文件 | 热更新 |
| `FileMaxTimes` | 临时文件允许下载的最大次数，默认 `0`（不限制）；达到上限后立即失效并删盘 | 热更新 |
| `auth.token` | 全局鉴权令牌，采用恒定时间校验；支持 `Authorization: Bearer <token>` 与 `?access_token=<token>`。配置后访问受保护路由时，本机与远程均须携带凭据 | 热更新 |
| `auth.headers` | 可选自定义鉴权请求头映射（需同时匹配全部配置项）；与 `auth.token` 均配置时满足任一方式即可通过 | 热更新 |
| `auth.allowLoopbackWithoutAuth` | 默认 `true`：未配置 `token` 与 `headers` 时仅允许本机回环直连，非回环或反代透传的外部请求一律返回 `401 Unauthorized`；设为 `false` 则未配鉴权时拒绝全部受保护访问 | 热更新 |
| `https.*` | 可选内置 HTTPS / WSS 服务，复用同一套 Express 路由与 WebSocket 升级逻辑；`key` 与 `cert` 填写 PEM 文件路径 | 重启生效 |
| `log.*` | 结构化访问与 WS 生命周期日志，默认多行缩进格式化输出（`pretty: true`），自动将 `authorization`、`cookie`、`access_token`、`token`、`key`、`x-signature-*` 及自定义鉴权头脱敏为 `[REDACTED]`；`quietPaths` 默认静默 `/health` | 热更新 |
| `Client.*` | 主动连接外部 OneBot v11 正向 WS 服务端；`qq` 与 `ws` 同时配置时启用，断开后每 5 秒自动重连 | 重启生效 |

> [!NOTE]
> - 服务内置轻量健康检查接口 `GET /health`（返回 `{ "ok": true, "uptime": <秒> }`），默认跳过全局鉴权并列入 `log.quietPaths`。
> - 受控临时文件路由 `GET /api/File/:name` 校验文件名防路径穿越、仅放行未过期且未达次数上限的临时文件，并统一附加 `X-Content-Type-Options: nosniff` 且禁用 `X-Powered-By`；文件名采用 16 字节随机 hex 防猜测。
> - QQBot Webhook 复用主服务端口时会自动加入鉴权豁免列表，由自身 Ed25519 验签保护。

#### QQBot 转发网页的公网访问

必须显式配置完整的 HTTPS `baseUrl`，例如 `https://bot.example.com`。主机应为公网形式的域名或 IP，不能是单段主机名、`localhost`、回环、私网或保留地址，不能带用户名、密码、查询串或片段。插件只做地址格式和主机检查，不验证实际的公网可达性。

- 为此功能只添加 `/forward/` 的反向代理规则，保留 `/forward/<ID>` 路径，默认上游为 `http://127.0.0.1:2955`。仅当代理能剥离前缀时才可在 `baseUrl` 中加路径：例如 `https://bot.example.com/bot` 对外使用 `/bot/forward/<ID>`，转发到插件时应为 `/forward/<ID>`。不要把整个 HTTP/WS 服务公开。
- 禁用反向代理、CDN 对转发页的缓存。在代理、CDN、WAF 等外部日志中隐藏完整请求路径或将其脱敏为 `/forward/[id]`，包括错误日志，避免泄露链接。
- 功能启用且地址有效时，只有精确匹配 `GET /forward/<ID>` 的转发页新增全局鉴权豁免。QQ 打开卡片时附加的查询参数（如 `?qq_aio_chat_type=3`）会被忽略，记录只按路径中的 43 位 ID 读取。其他路由的全局 `auth` 及原有豁免不变，不要为此关闭全局鉴权。
- 转发页按直连地址限流（每分钟 60 次），同一反代出口的访问共享此上限。

> [!WARNING]
> 网页内容存入部署方的 Redis，离开 QQ 的会话权限控制。有效期内任何持有链接者均可免登录查看，不限 QQ 身份或群成员。敏感内容请勿使用网页模式。详见[启用转发网页](QQBot.md#启用转发网页)。

---

### 2. `Config-Adapter.yaml`（标准输入适配器配置）

```yaml
Stdin:               # 标准输入（控制台）
  state: true        # 启动时是否开启标准输入
  name: "标准输入"    # 昵称（用于椰奶状态等显示）
```

- `Stdin.state` 未配置时会向后兼容读取 `Config-Server.yaml` 中的旧字段 `stdin`。

---

### 3. `Config-other.yaml`（定时任务、统计与渲染）

```yaml
DelFileCron: 0 4 * * *  # 定时清理 ./temp/FileToUrl 的 Cron 表达式，默认每天凌晨 4 点
QQBotdau: true          # 是否启用 QQBot 每日 DAU 归档统计（数据保存至 data/QQBotDAU/）
WhiteLink:              # URL 白名单，列表中的链接不会转为二维码
  - https://www.lain.com
ImgQuality: 100         # 插件图片渲染缩放比例（%），范围 50-200，默认 100
```

> [!TIP]
> `ImgQuality` 调整的是截图渲染缩放比例（`scale`），不是 JPEG 压缩质量。

QQBot 转发网页使用现有的 `WhiteLink` 域名白名单。`url` 和 `card` 回退的链接在 Markdown 及旧数字模式下也遵守链接处理规则；只有白名单放行链接时才会尝试发卡片。配置 `baseUrl` 不会自动放行该域名。

---

### 4. `Config-QQGuild.yaml`（QQ 频道专属配置）

支持 `default` 全局默认项，以及按频道 ID 单独覆盖（键名使用带引号的频道 ID 字符串）。

```yaml
default:
  ImageSize: 2.5        # 超过该大小（MB）时触发 sharp 图片压缩
  width: 1000           # 压缩后的图片宽度（px）
  quality: 100          # 压缩后的图片质量（1-100）
  recallQR: 0           # URL 转二维码后的自动撤回秒数，0 表示不撤回
  blackGuild:           # 黑名单频道（示例：qg_6120782151088355109）
  blackChannel:         # 黑名单子频道
  whiteGuild:           # 白名单频道
  whiteChannel:         # 白名单子频道
```

---

### 5. `Account.yaml`（KOOK、Discord 与 Telegram 账号配置）

KOOK、Discord 与 Telegram 共用 `plugins/Lain-plugin/config/config/Account.yaml`，互不影响其他平台：

```yaml
Kook:
  bot: []               # 示例: ["机器人令牌"] 或 [{ id: 1, name: "", uin: "", token: "机器人令牌" }]
  autoConnect: true     # 启动时自动连接；关闭后用 #KO1上线 手动上线
  sendCard: false       # 是否默认用卡片消息发送
  sendButton: false     # 是否发送卡片按钮

Discord:
  proxy: ""             # HTTP(S) 正向代理，REST 与网关共用
  reverseProxy: ""      # 字符串（仅 REST）或映射 { api, gateway, cdn, media }
  bot: []               # 示例: ["机器人令牌"]
  autoConnect: true     # 启动时自动连接；关闭后用 #DC1上线 手动上线
  sendButton: false     # 是否允许发送按钮组件

Telegram:
  proxy: ""             # HTTP(S) 正向代理
  reverseProxy: ""      # Bot API 反代地址，默认 https://api.telegram.org
  bot: []               # 示例: ["机器人令牌"]
  autoConnect: true     # 启动时自动连接；关闭后用 #TG1上线 手动上线
  sendButton: false     # 是否允许发送内联键盘按钮
  image:
    width: 1280         # 超过该宽度或高度自动改发原图文件
    height: 1280
```

详见 [KOOK 接入指南](KOOK.md)、[Discord 接入指南](Discord.md) 与 [Telegram 接入指南](Telegram.md)。

---

### 6. `token.yaml`（QQBot 与 QQ 频道账号配置）

顶层支持 `smallbtn`（全局小按钮默认值）与 `token`（按 AppID 索引的账号映射）。完整字段、Webhook 与 Markdown 规则请查阅 [QQBot 与 QQ 频道指南](QQBot.md)。

账号下的 `other.forwardMethod` 默认为 `compat`，也可选 `split`、`merge`、`image`、`url`（网页链接）或 `card`（网页卡片）。后两种需开启 `Config-Server.yaml` 的 `forward.enabled`。仅 QQ 群聊和单聊（C2C）尝试卡片，频道及频道私信走链接流程。卡片尚未在 QQ 正式平台实测。平台明确拒绝卡片时改发同一链接，明确拒绝链接或无法生成网页时退到长图，长图无法生成时退到合并排版。发送结果不确定时不自动重试。网页未内嵌的媒体另发。详见[合并转发](QQBot.md#合并转发)。

---

### 7. `ICQQ.yaml`（独立 ICQQ 适配器配置）

独立管理 `@icqqjs/icqq` 账号、全局/独立签名地址与掉线自动重连参数，完全不复用 Miao-Yunzai 本体 `icqq`。完整安装、自定义协议 `data/device.json` 及命令说明请查阅 [独立 ICQQ 指南](ICQQ.md)。

---

## 锅巴可视化配置

安装 `Guoba-Plugin` 后，可在锅巴后台的 **Lain-plugin** 页面按分区管理常用配置：

1. **全局与标准输入**：标准输入开关/昵称、定时清理 Cron、渲染缩放、QQBot DAU 开关、链接白名单。
2. **HTTP 与 WebSocket**：监听地址与端口、临时文件与转发网页公网地址、临时文件有效期/最大访问次数、QQBot 转发网页开关及有效期、结构化访问日志开关与级别、内置 HTTPS 开关与端口、正向 OneBot WS 连接目标。
3. **[QQBot](QQBot.md#锅巴配置)** 支持全局小按钮开关。按已有 AppID 编辑接入场景、连接方式、Webhook 端口和路径、沙箱、频道订阅、API 域名、重连次数、额外事件、按钮、Markdown、合并转发方式、前缀转换、单聊输入时长、QQ 图床和防倒卖提示。
4. **KOOK、Discord 与 Telegram**：全局自动连接、卡片/按钮开关，以及按账号子表单（展示序号/名称/UIN，支持逐账号设置「跟随全局 / 开启 / 关闭」）、Discord 正反向代理、Telegram 正反向代理与图片宽高阈值。
5. **独立 ICQQ**：自动连接、并行登录、全局签名地址、掉线重连策略及按 QQ 号子表单（修改设备、版本与单账号自动连接，不回显密码）。

### 使用规则与安全边界

- **仅向可信管理员开放**：修改 `Server.host` 可能暴露服务到公网；修改正向 WS 或 Discord / Telegram 代理/反代地址可能导致凭据发往目标服务器。
- **密钥管理**请在本机操作。锅巴表单不回显或编辑 `secret`、Bot `token`、含用户名或密码的代理地址，以及 `Config-Server.yaml` 中的 `auth.token`、`auth.headers`、`Client.token` 和 TLS 私钥或证书路径（`https.key` / `https.cert`）。
- **[删除 QQBot 账号](QQBot.md#锅巴配置)** 时，在账号列表点减号并确认，保存后会移除该账号的本地配置和密钥。允许清空列表。重启云崽后断开连接。打开面板后账号配置若发生变化，请刷新再操作。KOOK、Discord、Telegram 和 ICQQ 子表单仍只编辑已有账号。
- **留空保留原值**。清空 URL、白名单列表或带认证代理请直接编辑本机 YAML 文件。
- **特殊下拉项行为**：
  - QQBot 小按钮选择「跟随全局」会移除该账号的 `smallbtn` 覆盖项。
  - QQBot Markdown 模式选择「使用数字类型」会移除 `markdown.mode`，恢复按 `markdown.type` 运行。
  - QQBot 额外事件可多选，清空后保留接入场景自带的 WebSocket 订阅。图床账号和提示群号填 `0` 可清除。
  - Discord 反代仅填写 REST 地址时保持字符串形式；追加网关、CDN 或媒体地址后自动转为映射结构。
- **保存冲突保护** 保存时按字段合并修改并保留 YAML 注释，排版可能变化。如果同时在本机编辑过文件，请先刷新锅巴页面再保存。
- QQBot 的「连接与订阅」修改后需要发送 `#Lain强制重连QQBot` 或重启云崽。按钮、Markdown、前缀、输入状态、图床及群提示自动生效。
- **生效时机**：监听地址/端口、定时任务、标准输入开关、自动连接等在下次启动生效；Discord / Telegram 代理修改后分别执行 `#DC强制重连` / `#TG强制重连` 生效；QQBot、KOOK、Discord、Telegram 的按钮/卡片开关均支持热更新。

---

## 内置命令速查

除标注「所有人」的命令外，其余命令均限 **主人（Master）** 使用。

### 基础与帮助

| 命令 | 权限 | 说明 |
| --- | --- | --- |
| `#Lain帮助` / `#铃音帮助` | 所有人 | 查看主帮助图；QQBot 群聊/单聊会按权限附带分类导航菜单 |
| `#Lain<分类>帮助` / `#铃音<分类>帮助` | 主人 | 查看分类帮助文字（分类：`全局`、`控制台`、`QQBot`、`连接`、`MD`、`数字模式`、`小按钮`、`其他设置`、`KOOK`、`Discord`、`Telegram`、`ICQQ`、`管理`） |
| `#Lain版本` / `#铃音版本` | 所有人 | 查看当前插件版本与最近两条更新日志 |
| `#ID` / `#我的ID` / `#当前信息` | 所有人 | 查看个人 ID、群/频道/子频道 ID（主人额外显示 `self_id` 及 `@目标` ID） |
| `#重启` | 主人 | 适配器通用重启（经由 pm2 重启并在重启后向原会话发通知） |
| `#Lain更新` / `#铃音更新` | 主人 | 拉取插件更新并按需重启；加 `强制` 丢弃本地修改；加 `日志` 查看更新日志 |

### 主人管理

| 命令 | 权限 | 说明 |
| --- | --- | --- |
| `#设置主人` | 所有人 | 自身申请主人，需回复控制台打印的随机 UUID 验证码 |
| `#设置主人@用户` / `#设置主人 <ID>` | 主人 | 直接将指定用户添加为主人 |
| `#删除主人@用户` / `#取消主人 <ID>` | 主人 | 移除指定用户的主人权限（防误删自身） |
| `#强制删除主人 <ID>` | 主人 | 允许移除自身主人权限 |
| `#禁用主人` | 主人 | 临时停用自身主人权限（在 `other.yaml` 中加 `--` 前缀） |
| `#启用主人` / `#恢复主人` | 已禁用的原主人 | 恢复自身主人权限 |

### 铃音设置面板（`#铃音设置`）

发送 `#铃音设置` 查看当前 HTTP 服务与标准输入配置面板图；追加以下参数可直接修改：

| 命令 | 对应配置项 |
| --- | --- |
| `#铃音设置端口 <端口>` | `Config-Server.yaml` -> `port` |
| `#铃音设置IP <IP或域名>` | `Config-Server.yaml` -> `baseIP` |
| `#铃音设置url <完整URL>` | `Config-Server.yaml` -> `baseUrl` |
| `#铃音设置文件过期时间 <秒>` | `Config-Server.yaml` -> `InvalidTime` |
| `#铃音设置标准输入 开启/关闭` | `Config-Adapter.yaml` -> `Stdin.state` |
| `#铃音设置标准输入名称 <昵称>` | `Config-Adapter.yaml` -> `Stdin.name` |

### 各平台专用命令

- **QQBot / QQ 频道**（详见 [QQBot.md](QQBot.md#管理命令)）：`#QQBot账号`、`#Lain重连QQBot`、`#Lain强制重连QQBot`、`#QQBotMD`、`#QQBot设置MD`、`#QQBot小按钮`、`#QQBot合并转发`、`#QQBot设置前缀`、`#QQBot设置QQ图床`、`#QQBot设置防倒卖`、`#dau [AppID]`、`#daupro [AppID]`、`#dau汇总`（兼容 `#QQBotDAU`、`#QQBotDAUpro`）。
- **KOOK**（详见 [KOOK.md](KOOK.md#管理命令)，同时兼容 `#KO` 与 `#KOOK`）：`#KO账号`、`#KO重连` / `#KO强制重连`（或 `#Lain重连KO`）、`#KO设置`、`#KO删除 <序号>`、`#KO[序号]上线/下线`、`#KO[序号]开启/关闭/默认(自动连接|卡片发送|按钮发送)`。
- **Discord**（详见 [Discord.md](Discord.md#管理命令)）：`#DC账号`、`#DC重连` / `#DC强制重连`（或 `#Lain重连DC`）、`#DC设置`、`#DC删除 <序号>`、`#DC[序号]上线/下线`、`#DC代理`、`#DC反代`、`#DC代理状态`、`#DC[序号]开启/关闭/默认(自动连接|按钮发送)`。
- **Telegram**（详见 [Telegram.md](Telegram.md#管理命令)）：`#TG账号`、`#TG重连` / `#TG强制重连`（或 `#Lain重连TG`）、`#TG设置`、`#TG删除 <序号>`、`#TG[序号]上线/下线`、`#TG代理`、`#TG反代`、`#TG代理状态`、`#TG[序号]开启/关闭/默认(自动连接|按钮发送)`。
- **独立 ICQQ**（详见 [ICQQ.md](ICQQ.md#管理命令)）：`#ICQQ账号`、`#ICQQ重连` / `#ICQQ强制重连`（或 `#Lain重连ICQQ`）、`#ICQQ设置`、`#ICQQ删除 <QQ号或序号>`、`#ICQQ上线/下线`、`#ICQQ签名`、`#ICQQ白名单`、`#ICQQ验证`。

# 配置、锅巴面板与命令总览

本页汇总 `Lain-plugin` 的全部配置文件说明、锅巴（Guoba）面板配置规则及内置管理命令。除非另有说明，所有路径均以 `Miao-Yunzai` 根目录为起点。

[配置文件说明](#配置文件说明) · [锅巴可视化配置](#锅巴可视化配置) · [内置命令速查](#内置命令速查)

## 配置文件说明

首次启动插件时，模板会自动从 `plugins/Lain-plugin/config/defSet/` 复制到 `plugins/Lain-plugin/config/config/`。**请勿直接修改 `defSet/` 下的模板文件**；所有用户配置均应修改 `config/config/` 中的对应文件。

> [!NOTE]
> - 仅 `Account.yaml` 由独立的事务写入器初始化和管理（加文件锁防并发覆盖）；旧版 `Kook.yaml`、`Discord.yaml` 不再读取、迁移或生成。
> - 如因进程异常退出残留了 `Account.yaml.lock` 空目录，确认当前无实例正在写入后手动删除该目录即可。
> - `config/config/` 下的 YAML 文件已启用监听，部分选项支持热更新；涉及服务监听地址、端口、启动项、账号删除或网络连接参数变更时，需重启或执行对应重连命令。

---

### 1. `Config-Server.yaml`（HTTP 与 WebSocket 服务）

控制插件内置的 HTTP 临时文件服务、反向 WebSocket 接入端口以及可选的正向 OneBot WebSocket 客户端。

```yaml
host: 127.0.0.1      # HTTP 和 WebSocket 监听地址，默认仅限本机
port: 2955           # HTTP 与 WebSocket 共用端口
baseIP: 0.0.0.0      # 临时文件服务主机 IP 或域名（与 baseUrl 二选一）
baseUrl:             # 临时文件公网访问根地址（优先于 baseIP），例如 https://bot.example.com
InvalidTime: 30      # 临时文件有效期（秒），QQBot 等使用

Client:              # 可选：正向 OneBot v11 WebSocket 客户端
  qq:                # 连接的机器人 QQ 号（纯数字）
  ws:                # 正向 WS 地址，例如 ws://127.0.0.1:3001
  token:             # Authorization Bearer 鉴权令牌
```

| 字段 | 说明 | 生效方式 |
| --- | --- | --- |
| `host` | 监听地址。默认 `127.0.0.1` 仅允许本机连接；跨主机接入（如手机端 Shamrock、远程 OneBot 客户端）需改为 `0.0.0.0` 并配置防火墙或反向代理 | 重启生效 |
| `port` | HTTP 与 WebSocket 共用端口，默认 `2955`。反向 WS 路径包括 `/OneBotv11`、`/LLOneBot`、`/LagrangeCore`、`/Shamrock`、`/ComWeChat` | 重启生效 |
| `baseUrl` | 临时文件服务公网根地址（含 `http://` 或 `https://`），插件会在末尾拼接 `/api/File/<文件名>`。设置后优先于 `baseIP` | 重启生效 |
| `baseIP` | 未设置 `baseUrl` 时，按 `http://<baseIP>:<port>/api/File/<文件名>` 生成地址。注意 `0.0.0.0` 不能作为公网取图地址 | 重启生效 |
| `InvalidTime` | 临时文件生成后的有效秒数，默认 `30` | 热更新 |
| `Client.*` | 主动连接外部 OneBot v11 正向 WS 服务端；`qq` 与 `ws` 同时配置时启用，断开后每 5 秒自动重连 | 重启生效 |

---

### 2. `Config-Adapter.yaml`（通用适配器配置）

```yaml
Stdin:               # 标准输入（控制台）
  state: true        # 启动时是否开启标准输入
  name: "标准输入"    # 昵称（用于椰奶状态等显示）

ComWeChat:           # PC 微信
  name:              # 椰奶状态自定义显示名称
  autoFriend: 1      # 自动同意好友申请：1-同意，0-不处理

WeXin:               # 网页版微信
  autoFriend: 1      # 自动同意好友申请：1-同意，0-不处理

Shamrock:
  baseUrl:           # Shamrock 主动 HTTP 地址，例如 http://127.0.0.1:5700
  token:             # 鉴权 Token，开放公网时强烈建议配置
  githubKey:         # GitHub Personal Access Token，用于查询与下载 Shamrock 测试安装包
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

### 5. `Account.yaml`（KOOK 与 Discord 账号配置）

KOOK 与 Discord 共用 `plugins/Lain-plugin/config/config/Account.yaml`，互不影响其他平台：

```yaml
Kook:
  bot: []               # 示例: [{ id: 1, name: "", uin: "", token: "机器人令牌" }]
  autoConnect: true     # 启动时自动连接；关闭后用 #kook1上线 手动上线
  sendCard: false       # 是否默认用卡片消息发送
  sendButton: false     # 是否发送卡片按钮

Discord:
  proxy: ""             # HTTP(S) 正向代理，REST 与网关共用
  reverseProxy: ""      # 字符串（仅 REST）或映射 { api, gateway, cdn, media }
  bot: []               # 示例: [{ id: 1, name: "", uin: "", token: "机器人令牌" }]
  autoConnect: false    # 启动时自动连接；关闭后用 #dc1上线 手动上线
  sendButton: false     # 是否允许发送按钮组件
```

详见 [KOOK 接入指南](KOOK.md) 与 [Discord 接入指南](Discord.md)。

---

### 6. `token.yaml`（QQBot 与 QQ 频道账号配置）

顶层支持 `smallbtn`（全局小按钮默认值）与 `token`（按 AppID 索引的账号映射）。完整字段、Webhook 与 Markdown 规则请查阅 [QQBot 与 QQ 频道指南](QQBot.md)。

---

## 锅巴可视化配置

安装 `Guoba-Plugin` 后，可在锅巴后台的 **Lain-plugin** 页面按分区管理常用配置：

1. **全局与标准输入**：标准输入开关/昵称、定时清理 Cron、渲染缩放、QQBot DAU 开关、链接白名单。
2. **微信与 Shamrock**：PC 微信与网页微信好友审批、PC 微信状态名称、Shamrock 主动 HTTP 地址。
3. **HTTP 与 WebSocket**：监听地址与端口、临时文件地址与有效期、正向 OneBot WS 连接目标。
4. **QQBot**：全局小按钮开关，以及按已有 AppID 编辑小按钮、按钮优先级、Markdown 模式与模板参数、前缀转换。
5. **KOOK 与 Discord**：自动连接、卡片/按钮开关，以及 Discord 正向代理与 REST/网关/CDN/媒体反代地址。

### 使用规则与安全边界

- **仅向可信管理员开放**：修改 `Server.host` 可能暴露服务到公网；修改正向 WS、Shamrock HTTP 或 Discord 代理/反代地址可能导致凭据发往目标服务器。
- **密钥与账号增删仅限本机**：锅巴表单不回显也不保存 `secret`、Bot `token`、Shamrock `token`/`githubKey` 或含用户名/密码的代理地址。QQBot 子表单只能编辑 `token.yaml` 中已存在的 AppID，增删行不会增删机器人账号。
- **空值不清除**：在文本框留空提交不会清空原配置；清空 URL、白名单列表、带认证代理或删除账号请直接编辑本机 YAML 文件。
- **特殊下拉项行为**：
  - QQBot 小按钮选择「跟随全局」会移除该账号的 `smallbtn` 覆盖项。
  - QQBot Markdown 模式选择「使用数字类型」会移除 `markdown.mode`，恢复按 `markdown.type` 运行。
  - Discord 反代仅填写 REST 地址时保持字符串形式；追加网关、CDN 或媒体地址后自动转为映射结构。
- **保存冲突保护**：保存时会增量合并修改并保留 YAML 注释与原始格式；如果同时在本机编辑过文件，请先刷新锅巴页面再保存。
- **生效时机**：监听地址/端口、定时任务、标准输入开关、自动连接等在下次启动生效；Discord 代理修改后执行 `#dc重连` 生效；QQBot 的 `smallbtn`、`button.priority`、`markdown`、`other` 支持热更新。

---

## 内置命令速查

除标注「所有人」的命令外，其余命令均限 **主人（Master）** 使用。

### 基础与帮助

| 命令 | 权限 | 说明 |
| --- | --- | --- |
| `#Lain帮助` / `#铃音帮助` | 所有人 | 查看主帮助图；QQBot 群聊/单聊会按权限附带分类导航菜单 |
| `#Lain<分类>帮助` / `#铃音<分类>帮助` | 主人 | 查看分类帮助文字（分类：`全局`、`控制台`、`QQBot`、`连接`、`MD`、`数字模式`、`小按钮`、`其他设置`、`KOOK`、`Discord`、`三叶草`、`微信`、`管理`） |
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

发送 `#铃音设置` 查看当前 HTTP 服务、标准输入、Shamrock、微信配置面板图；追加以下参数可直接修改：

| 命令 | 对应配置项 |
| --- | --- |
| `#铃音设置端口 <端口>` | `Config-Server.yaml` -> `port` |
| `#铃音设置IP <IP或域名>` | `Config-Server.yaml` -> `baseIP` |
| `#铃音设置url <完整URL>` | `Config-Server.yaml` -> `baseUrl` |
| `#铃音设置文件过期时间 <秒>` | `Config-Server.yaml` -> `InvalidTime` |
| `#铃音设置标准输入 开启/关闭` | `Config-Adapter.yaml` -> `Stdin.state` |
| `#铃音设置标准输入名称 <昵称>` | `Config-Adapter.yaml` -> `Stdin.name` |
| `#铃音设置三叶草url <URL>` | `Config-Adapter.yaml` -> `Shamrock.baseUrl` |
| `#铃音设置三叶草token <Token>` | `Config-Adapter.yaml` -> `Shamrock.token` |
| `#铃音设置三叶草git <GitHub Token>` | `Config-Adapter.yaml` -> `Shamrock.githubKey` |
| `#铃音设置PC微信名称 <昵称>` | `Config-Adapter.yaml` -> `ComWeChat.name` |
| `#铃音设置PC微信好友 开启/关闭` | `Config-Adapter.yaml` -> `ComWeChat.autoFriend` |
| `#铃音设置微信名称 <昵称>` | `Config-Adapter.yaml` -> `WeXin.name` |
| `#铃音设置微信好友 开启/关闭` | `Config-Adapter.yaml` -> `WeXin.autoFriend` |

> [!WARNING]
> 含敏感凭据的项（如 `Shamrock.token`、`Shamrock.githubKey`）建议直接在本机编辑 YAML 文件，不要在聊天窗口中发送。

### 各平台专用命令

- **QQBot / QQ 频道**（详见 [QQBot.md](QQBot.md#管理命令)）：`#QQBot账号`、`#Lain重连QQBot`、`#Lain强制重连QQBot`、`#QQBotMD`、`#QQBot设置MD`、`#QQBot小按钮`、`#QQBot设置前缀`、`#QQBot设置QQ图床`、`#QQBot设置防倒卖`、`#QQBotDAU [AppID]`、`#QQBotDAUpro [AppID]`。
- **KOOK**（详见 [KOOK.md](KOOK.md#管理命令)）：`#kook状态列表`、`#kook[序号]上线`、`#kook[序号]下线`、`#kook开启/关闭自动连接`、`#kook开启/关闭卡片发送`、`#kook开启/关闭按钮发送`。
- **Discord**（详见 [Discord.md](Discord.md#管理命令)）：`#dc账号` / `#dc状态列表`、`#dc[序号]上线`、`#dc[序号]下线`、`#dc代理`、`#dc反代`、`#dc代理状态`、`#dc重连`、`#dc开启/关闭自动连接`、`#dc开启/关闭按钮发送`。
- **Shamrock**（详见 [Shamrock.md](Shamrock.md)）：`#三叶草版本`、`#三叶草更新日志`、`#三叶草安装包`、`#三叶草测试安装包`、`#清理缓存`。
- **网页版微信**（详见 [WeXin.md](WeXin.md)）：`#微信登录`、`#微信账号`、`#微信删除 <账号ID>`。

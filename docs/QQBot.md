# QQBot 与 QQ 频道

在 Miao-Yunzai 中接入 QQ 官方机器人。只需要群聊和单聊时，先用 `model: 2` 测试文字消息。平台允许 WebSocket 时，插件可以直接连接 QQ，无需为接收事件开放入站端口。需要平台按地址推送事件时，使用 [Webhook](#webhook)。

[首次接入](#首次接入) · [锅巴配置](#锅巴配置) · [配置项](#配置项) · [管理命令](#管理命令) · [合并转发](#合并转发) · [媒体](#媒体) · [Markdown 与按钮](#markdown-与按钮) · [开发接口](#开发接口) · [排查问题](#排查问题)

## 首次接入

### 1. 准备机器人和插件

1. 在 [QQ 开放平台](https://q.qq.com/) 创建或选择机器人，按[启动接入指南](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/getting-started.html)取得 **AppID** 和 **AppSecret**。选择机器人有权限使用的群聊、单聊或频道场景。测试时确保当前 QQ 用户和群在该机器人的可用范围内。
2. 在云崽根目录安装插件依赖。此版本使用 `@windtrace/qq-group-bot`。从 `qq-official-bot` 升级时也要执行这一步。

```sh
pnpm install --filter lain-plugin
```

3. 只通过适配器运行时，可在云崽根目录的 `config/config/bot.yaml` 中设置 `skip_login: true`，跳过主框架的 ICQQ 登录。仍需主账号登录时保留原设置。
4. 首次加载插件会把缺失的模板复制到 `plugins/Lain-plugin/config/config/`。如果尚无 `token.yaml`，可先启动一次云崽，或把[账号模板](../config/defSet/token.yaml)复制到该目录。已有文件请保留。

### 2. 在本机填写账号

打开云崽根目录下的 **`plugins/Lain-plugin/config/config/token.yaml`**。插件只读取顶层 `token` 下的账号。文件开头的 `default` 是示例，修改它不会启用账号。

把下面两处 `APP_ID` 换成同一个 AppID，把 `APP_SECRET` 换成该机器人的 AppSecret，保留引号。文件里已有 `token:` 时，只在它下面添加缩进的账号块。多个账号在同一层并列，每个 AppID 只写一次。

```yaml
smallbtn: false  # 全局，与 token 同级
token:
  "APP_ID":
    appid: "APP_ID"
    secret: "APP_SECRET"
    model: 2
    mode: websocket
    sandbox: false
    allMsg: false
    newapi: true
    intents: []
    # smallbtn: true  # 此账号覆盖全局
    button:
      priority: custom
    markdown:
      type: 0
    other:
      forwardMethod: compat
      Prefix: true
```

`token` 是账号列表的键名。每个账号由 SDK 用 `appid` 和 `secret` 自动换取[访问凭证](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/access-token.html)。旧账号只有静态 Token 时需要补填 `secret`。不要把密钥发到聊天、截图、日志或提交到 Git。

### 3. 启动并确认收发

使用 Webhook 时先阅读[回调部署步骤](#webhook)，完成平台验证后再测试。

1. 已运行的云崽按原方式重启。前台首次启动可在云崽根目录执行 `node app.js`。同一份配置只启动一个进程。
2. 查看控制台是否出现 `QQBot [AppID] 启动失败` 或鉴权错误。主人可执行 `#QQBot账号` 检查已加载的账号与模式。账号列表显示的是配置，收发测试才能确认连接正常。
3. 在机器人可用的测试群里 @机器人 并发送一条已安装的文字指令，或在单聊里发送同一指令。默认 `/` 会转为 `#`。可以用 `/帮助` 测试，若帮助插件返回图片，请另看[媒体](#媒体)。

## 锅巴配置

安装 Guoba-Plugin 后，打开 **插件配置 → Lain-plugin（铃音插件）→ QQBot → 按账号配置**，点击要修改的 AppID。列表为空时，请先按[首次接入](#首次接入)添加账号。面板支持编辑和删除已有账号，不能新增账号、修改 AppID 或查看和修改密钥。

**删除账号**时，在账号列表中核对 AppID，点击该行的减号，确认删除后点击「保存」。可以一次删除多个账号，也可以删到列表为空。保存会从本机 `token.yaml` 移除对应账号的配置和密钥，刷新即可确认。**重启云崽**才能断开仍在线的连接。只想暂停使用时，请将「接入场景」改为「停用账号」并强制重连，保留账号配置。

打开面板后如果有人修改了账号配置，或机器人已重启，请刷新锅巴并重新核对要删除的账号。

1. 在「连接与订阅」中选择接入场景和连接方式。只用群聊和单聊时选「仅群聊和单聊」。使用 WebSocket 时可按权限多选额外事件，清空后恢复场景自带的订阅。使用 [Webhook](#webhook) 时填写本地端口和路径，并在 QQ 开放平台设置回调和订阅。
2. 在「按钮与 Markdown」中设置小按钮、按钮优先级、Markdown 模式及模板参数。在「消息与群提示」中设置[合并转发](#合并转发)、前缀转换、单聊输入时长、QQ 图床和防倒卖提示。QQ 图床可能向随机群发送图片，建议留空。
3. 确认账号设置并点击「保存」。消息设置会自动生效。修改连接与订阅后，等控制台提示 `[修改配置文件][config][token]` 再发送 `#Lain强制重连QQBot` 或重启云崽。强制重连会重建全部 QQBot 客户端。

单聊输入状态填 `0` 关闭，填 `1–60` 设置秒数。防倒卖提示填「开启」使用内置文案，也可直接填自定义内容，填「关闭」停用。未设置过提示的账号沿用旧版全局设置。每个账号在同一个群只提示一次，修改文案不会重发。QQ 图床账号或提示中的群号填 `0` 可清除，留空保留原值。

## Webhook

如果开放平台要求 HTTPS 回调，或已有可用的反向代理，在账号块中将 `mode` 改为 `webhook`，加上同级的 `port` 和 `path`。下面是一个独立的群聊及单聊示例。同一 AppID 只保留一份配置。

```yaml
token:
  "APP_ID":
    appid: "APP_ID"
    secret: "APP_SECRET"
    model: 2
    mode: webhook
    port: 8080
    path: /qqbot/webhook
    sandbox: false
```

1. 先启动或重连插件，使回调路由生效。默认监听地址为 `127.0.0.1`，由 `plugins/Lain-plugin/config/config/Config-Server.yaml` 的 `host` 决定。账号端口与插件 HTTP（或已启用的内置 HTTPS）端口相同时复用主服务并自动跳过全局 `auth` 鉴权（继续由自身 Ed25519 验签保护，且 `X-Signature-*` 请求头在访问日志中自动脱敏），否则单独监听。多个账号可以共享端口和路径，插件用 `X-Bot-Appid` 分流。
2. 以同机反向代理为例，把公网 `https://bot.example.com/qqbot/webhook` 转发到 `http://127.0.0.1:8080/qqbot/webhook`。把示例域名换成自己的域名。保留 POST 方法、原始请求体、路径和 `X-Bot-Appid`、`X-Signature-Ed25519`、`X-Signature-Timestamp` 三个请求头。只需对外转发必要的路径。
3. 在开放平台为该机器人填入公网 HTTPS 地址，完成地址验证并选择要接收的事件，例如群聊 @ 消息和单聊消息。平台允许的公网端口为 80、443、8080、8443，示例使用 443。内网监听端口可以不同。详见[事件订阅与通知](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/event-emit.html)。
4. 实际发送一条测试消息。插件对事件进行 Ed25519 验签并检查时间戳，允许时差为五分钟。Webhook 模式不会再为这个账号建立 WebSocket 连接。

Webhook 等铃音适配器交付事件后才返回成功；交付失败时返回 HTTP 500。带相同事件 ID 的重复推送不会并发处理，失败不会写入成功去重缓存。这不保证平台重投，也不代表云崽业务插件已经执行完毕。

## 配置项

所有路径以云崽根目录为起点。下表字段均相对于 `token` 下的单个账号。

| 字段 | 取值与影响 |
| --- | --- |
| `appid`、`secret` | AppID 和 AppSecret，均用带引号的字符串。账号键名与 `appid` 相同 |
| `model` | `0` 同时接入群聊、单聊和频道，`1` 仅频道与频道私信，`2` 仅群聊与单聊，`3` 停用。省略时为 `0` |
| `mode` | 连接方式，默认 `websocket`，也可用 `webhook`。与 `model` 分开设置 |
| `sandbox` | 正式环境用 `false`，使用沙箱环境时改为 `true` |
| `allMsg` | 频道 WebSocket 订阅选择。公域用 `false`，已获私域权限时才用 `true`。该项不能开启普通 QQ 群的全量消息 |
| `intents` | WebSocket 的额外事件列表。空数组保留按 `model` 自动选择的事件。按权限追加 `INTERACTION`、`MESSAGE_AUDIT`、`OPEN_FORUMS_EVENTS` 或 `FORUMS_EVENTS` 等。Webhook 事件在平台勾选 |
| `newapi` | 默认 `true`，正式环境下使用 `api.bot.qq.com`。显式设为 `false` 可沿用 SDK 原域名。修改后需重新连接账号 |
| `maxRetry` | WebSocket 的重连次数，默认 `10`，`0` 表示不限次数 |
| `port`、`path` | Webhook 本地端口和路径，默认 `8080` 和 `/qqbot/webhook`。端口范围 1–65535，路径以 `/` 开头，不含空格、查询参数或片段 |
| `other.forwardMethod` | [合并转发](#合并转发)：`compat` 旧版（默认）、`split` 逐条、`merge` 合并排版、`image` 长图、`url` 网页链接、`card` 网页卡片。四种会话共用，热更新；频道及频道私信用链接代替卡片 |
| `other.Prefix` | 默认 `true`，把命令开头的 `/` 转换为 `#` |
| `other.inputNotify` | 默认 `true`，单聊收到消息时自动发送 30 秒“正在输入”状态（回复后自动结束）；可填 `1–60` 自定义秒数，或设为 `false` / `0` 关闭 |
| `other.QQ` | 可选的 QQ 图床账号，首次接入建议留空，详见[媒体](#媒体) |
| `other.Tips`、`other.Tips-GroupId` | 首次收到群消息时发送的防倒卖提示及展示群号。`false` 关闭（默认），`true` 使用内置提示，字符串指定自定义文案 |
| `button.priority` | 群聊和单聊的[按钮优先级](#按钮优先级)，默认 `custom` |
| `markdown.mode` | `auto`、`raw`、`template` 或 `legacy`，优先于 `markdown.type`。群聊含 `at` 且 Markdown 关闭时的自动提升规则见[原生 Markdown](#原生-markdown)；单条消息显式指定 `markdownMode`（含 0–4 数字模式）或 `legacy` 时以单条为准 |
| `markdown.type` | 旧数字模式，默认 `0`（关闭常规自动转换；未显式指定单条模式且具备图片公网地址或已开启官方素材时，群聊含 `at` 的消息仍会自动按原生 Markdown 发送） |

只接频道时，使用 `model: 1` 并按权限选择 `allMsg`。同一个机器人同时接入群和频道时用 `model: 0`，不用重复填写 AppID。平台权限限制仍然生效。频道的图片压缩阈值、二维码撤回时间及频道/子频道黑白名单另在 `plugins/Lain-plugin/config/config/Config-QQGuild.yaml` 中配置（详见[配置总览](Configuration.md#4-config-qqguildyamlqq-频道专属配置)）。

## 内置菜单

`#Lain帮助` 和 `#铃音帮助` 均可打开主帮助。所有人可查看 `#ID`、`#Lain版本`；以下分类仅主人可用，分类名放在 `#Lain` 和 `帮助` 之间：

- 全局、控制台：设置面板、临时文件服务和标准输入。管理：版本、日志、更新与主人设置。
- QQBot → 连接、MD（下一级为 MD 模式，命令 `#LainMD模式帮助`）、小按钮、其他设置。私聊可查看账号；统计启用后显示 DAU 与月度图表入口。
- KOOK、Discord、Telegram、ICQQ：自动连接、按钮/卡片发送及独立 ICQQ 签名与白名单；私聊可查账号、添加/删除账号并按配置序号上下线。

群聊需手动发送，配置变更即使在单聊也只填入。请补齐模板 ID、账号、序号等参数后再发送。令牌、密钥请在本机配置。分类及相应结果可返回主帮助。键盘由 QQBot 群聊和单聊的 Markdown 规则附加；频道和其他适配器可直接发送分类命令查看文字。若切换为 `legacy` 或数字 `0` 后键盘消失，可手动发送 `#QQBotMD auto` 恢复自动模式。

## 管理命令

除查询当前 QQBot 的 DAU 外，以下管理命令**限主人使用**，可在控制台、私聊或群聊中执行。

> [!NOTE]
> **通用规则**
> - **冒号与大小写**：参数分隔符支持中英文冒号（`:` / `：`），命令中的英文不区分大小写（例如 `MD` 可写成 `markdown`）。
> - **何时可省略 `AppID:`**：修改已有账号的设置时，在**当前 QQBot 会话**里可直接省略 `AppID:`；如果在**控制台、OneBot、ICQQ、频道或其他机器人**里操作，必须在参数前加上 `<AppID>:`。
> - **安全提示**：添加账号命令包含 `AppSecret`，会进入聊天与控制台日志，建议只在私聊或本机终端使用，或直接编辑本机 `token.yaml`。若密钥不慎外泄，请立刻前往开放平台重置并更新本地配置后强制重连或重启。

### 1. 添加与删除账号

**扫码接入**：主人可在本机控制台或已有机器人的私聊发送 `#QQBot扫码登录`（也可用 `#QQBot登录`），再用手机 QQ 扫描本地生成的二维码。每次最多等待 5 分钟，`#QQBot取消扫码` 只会停止本地等待，不能撤销已在平台确认的操作。

> 确认扫码可能刷新 AppSecret，其他共用这套凭证的部署也需要更新。不要转发二维码；请在可信的私聊或本机终端使用。

新建账号默认接入正式环境的群聊和单聊，使用 WebSocket。已有账号只更新 AppSecret，保留原连接模式、Webhook、Markdown 和其他设置；停用账号不会自动上线。扫码依赖 QQ 平台的网页绑定接口，若接口变动或不可用，可继续通过本机 `token.yaml` 手动设置。

添加账号格式（尖括号内替换为实际值，方括号内为可选参数）：

```text
#<场景前缀>设置<沙盒>:<公私域>:<AppID>:<AppSecret>[:webhook[:<端口>[:<路径>]]]
```

| 位置 | 可选值与含义 |
| --- | --- |
| `<场景前缀>` | `QQ群`（`model: 2`，仅群聊与单聊，新手推荐）、`QQ频道`（`model: 1`，仅频道与频道私信）、`QQBot` 或 `QQ`（`model: 0`，群聊 + 单聊 + 频道全量） |
| `<沙盒>` | `0` = 正式环境，`1` = 沙箱环境 |
| `<公私域>` | `0` = 公域频道，`1` = 私域频道全量消息（需已获私域权限；对普通 QQ 群无效） |
| `<AppID>` | 开放平台完整的纯数字 AppID（9 位、10 位等原样填写，不要删减位数） |
| `<AppSecret>` | 同一机器人的开发密钥（AppSecret） |
| `[:webhook[:<端口>[:<路径>]]]` | 可选。省略时默认使用 `websocket`；填 `webhook` 时切换为回调模式，默认端口 `8080`、默认路径 `/qqbot/webhook` |

**常用示例：**

```text
# 1. 添加群聊和单聊账号（WebSocket，正式环境）
#QQ群设置0:0:102030405:你的AppSecret

# 2. 添加群聊 + 单聊 + 频道全量账号（WebSocket，正式环境、公域）
#QQBot设置0:0:102030405:你的AppSecret

# 3. 添加仅频道账号（私域全量消息）
#QQ频道设置0:1:102030405:你的AppSecret

# 4. 添加群聊和单聊账号（Webhook 模式，默认端口 8080 与路径 /qqbot/webhook）
#QQ群设置0:0:102030405:你的AppSecret:webhook

# 5. 添加账号（Webhook 模式，自定义端口与路径；路径省略开头 / 会自动补齐）
#QQ群设置0:0:102030405:你的AppSecret:webhook:2955:/qqbot/webhook

# 6. 删除已有账号（对已存在的 AppID 再次提交设置命令即可删除，密钥位填任意占位即可）
#QQBot设置0:0:102030405:del
```

- 添加成功后，发送 `#Lain重连QQBot` 或重启云崽即可上线。
- **删除账号**可在[锅巴配置](#锅巴配置)中操作。对已经存在的 `AppID` 再次发送添加格式命令也会**直接删除该账号配置**。删除后需**重启云崽**使连接完全移除。

### 2. 查看账号与重连上线

| 命令 | 说明 |
| --- | --- |
| `#QQBot账号` | 查看已配置的账号、场景模式、连接方式、当前 Markdown 模式、小按钮状态、合并转发方式及是否已填密钥（密钥自动脱敏）。群聊触发时会尝试私聊发送，别名 `#QQ群账号`、`#QQ频道账号` |
| `#Lain重连QQBot` | 启动新增或已离线的账号；跳过正在连接、已在线或已注册 Webhook 的账号（别名 `#铃音重连QQBot`、`#Lain重连群Bot`、`#Lain重连频道Bot`） |
| `#Lain强制重连QQBot` | 按当前本地配置重建全部 QQBot 客户端，适合修改密钥、连接方式、Webhook 端口/路径、订阅或 `newapi` 后使用（别名 `#铃音强制重连QQBot`） |

### 3. Markdown 与小按钮配置

修改已有账号时，`#QQBot`、`#QQ群`、`#QQ频道` 三种前缀等价。

| 命令 | 示例 | 说明 |
| --- | --- | --- |
| `#QQBotMD [AppID:]<模式>` | `#QQBotMD auto`<br>`#QQBotMD 102030405:raw`<br>`#QQBotMD 102030405:0` | 切换 Markdown 模式。字符串模式可选 `auto`、`raw`、`template`、`legacy`（写入 `markdown.mode`，保留原 `type` 和模板 ID）；数字 `0`–`4` 切回旧数字模式（写入 `markdown.type` 并移除 `markdown.mode`，`0` 关闭常规自动转换；群聊含 `at` 的消息在未显式指定单条模式且具备图片公网地址时仍会自动按原生 Markdown 发送）。支持将 `MD` 写成 `markdown` |
| `#QQBot设置MD [AppID:]<模板ID>` | `#QQBot设置MD 102030405_1700000000`<br>`#QQBot设置MD 102030405:102030405_1700000000` | 设置指定账号的模板 ID（固定格式 `9位数字_10位数字`）。不覆盖已设置的 `markdown.mode`；若处于旧数字模式且 `type` 为 `0`，会自动改为 `1` |
| `#QQBot小按钮 [AppID:]开\|关\|默认` | `#QQBot小按钮 开`<br>`#QQBot小按钮 102030405:关`<br>`#QQBot小按钮 102030405:默认` | 强制开启或关闭指定账号的小按钮；设为 `默认` 会清除账号覆盖，恢复跟随 `token.yaml` 顶层全局 `smallbtn` |

### 4. 其他账号设置与 DAU 统计

| 命令 | 示例 | 说明 |
| --- | --- | --- |
| `#QQBot合并转发 [AppID:][模式]` | `#QQBot合并转发`<br>`#QQBot合并转发 长图`<br>`#QQBot合并转发 102030405:card` | 查看或切换合并转发方式（写入 `other.forwardMethod`，热更新立即生效）。可选 `compat`（旧版/旧版兼容/默认）、`split`（逐条/逐条发送）、`merge`（合并/合并排版）、`image`（长图/图片/聊天记录长图）、`url`（链接/网页链接）、`card`（卡片/网页卡片）。网页模式需[另行启用](#启用转发网页)；也兼容 `#QQBot设置合并转发` 及 `#QQ群` / `#QQ频道` 前缀 |
| `#QQBot设置前缀 [AppID:]开启\|关闭` | `#QQBot设置前缀 关闭`<br>`#QQBot设置前缀 102030405:开启` | 开关命令前缀转换（`/` → `#`）；开启值兼容 `开启` / `true` / `1` / `on` / `yes`，其余视为关闭 |
| `#QQBot设置防倒卖 [AppID:]<内容>` | `#QQBot设置防倒卖 102030405:本机器人免费使用` | 设置进新群时的防倒卖提示内容（写入 `other.Tips`） |
| `#QQBot设置防倒卖群号 [AppID:]<群号>` | `#QQBot设置防倒卖群号 102030405:123456789` | 设置防倒卖提示中展示的群号（写入 `other.Tips-GroupId`） |
| `#QQBot设置QQ图床 [AppID:]<QQ号>` | `#QQBot设置QQ图床 102030405:123456789` | 设置可选的 QQ 图床账号（需大于 10000 的纯数字 QQ 号；**不推荐**，见[媒体](#媒体)） |
| `#dau [AppID]` | `#dau`<br>`#QQBotDAU 102030405` | 查看今日概览、收发总量、昨日对比和历史记录。近 7 / 30 天的记录完整时显示对应日均活跃人数 |
| `#daupro [AppID]` | `#daupro`<br>`#QQBotDAUpro 102030405` | 查看今日分时收发趋势和月度图表，截图失败回退简报 |
| `#dau汇总`、`#dau全部` | `#dau汇总`<br>`#daupro汇总` | 主人查看在线 QQBot 的合计 |

`Config-other.yaml` 中的 `QQBotdau` 控制统计开关。命令不区分大小写，保留 `#QQBotDAU`、`#QQBotDAUpro`。在 QQBot 会话内默认查当前账号，跨账号查询请由主人指定 AppID。

启用内置规则按钮时，结果页可切换简报和图表，或刷新当前结果。切换和刷新都会保留指定的 AppID 或汇总范围。主人还可查看账号汇总、返回当前账号。群聊按钮填入指令后需手动发送。

- 按北京时间和 AppID 统计普通 QQ 群及单聊，不含频道。上行按实际收到的消息计，用户和群按 OpenID 去重。全域接收时，未触发回复的群消息也计入上行。
- 交互人数按收到 `e.reply`、`e.sendMsg` 或 `e.replyStream` 成功回复的用户去重；其中带云崽规则标记的上行计为有回复的指令。多次回复只计一次交互，归入收到原消息的日期。下行按发送成功的消息计，拆分发送逐条计，流式回复完成后计一次，不计输入状态。
- 近 7 / 30 天按今天之前的自然日取样，缺档不当作零。Redis 按日存储，日结束后保留 7 天用于补归档；启动、零点和查询时检查待归档数据。`data/QQBotDAU/<AppID>/YYYY-MM.json` 仅保存统计值，兼容旧归档。升级当日沿用旧版人数、群数和收发总量，新增指标从升级时开始记录。

### 5. 配置生效方式速查

| 变更内容 | 生效方式 |
| --- | --- |
| `smallbtn`、`button.priority`、`markdown.*`、`other.*`（含前缀、防倒卖、`inputNotify`） | **热更新**，立即生效 |
| 新增账号 | `#Lain重连QQBot` 或重启云崽 |
| 修改 `secret`、`model`、`mode`、`port`、`path`、`sandbox`、`allMsg`、`newapi`、`intents`、`maxRetry` | `#Lain强制重连QQBot` 或重启云崽 |
| 删除账号、修改 `Config-Server.yaml` 监听地址/端口/HTTPS | **重启云崽** |

## 合并转发

QQ群、单聊、频道及频道私信使用账号下的 `other.forwardMethod`，可通过 `#QQBot合并转发 [AppID:]<模式>`（如 `#QQBot合并转发 长图`）或在锅巴「消息与群提示」中修改，无需重连。这些方式都不是 QQ 原生合并转发；只有 `url` 和 `card` 会尝试生成转发网页。

- `compat`：默认沿用旧版平铺发送。
- `split`：按转发节点依次发送。有较多节点或预计发出超过 5 个分片时改用 `merge`，不静默截断。
- `merge`：用分隔线合并排版。图文及其他媒体可能仍需发成多条消息。
- `image`：用本机 Puppeteer 生成聊天记录长图，展示发送者、可用的时间、文字和可嵌入的图片。远程或本地路径图片不会由渲染页面加载；无法嵌入的图片、音视频和文件标记后单独发送，受当前会话的媒体权限限制。长图超限或无法生成时退回 `merge`。长图本身按当前账号的正常图片发送流程发出（与常规图片一致，支持图床、Markdown 与按钮）。
- `url`：发送聊天记录网页的链接，适用于 QQ 群聊、单聊、频道及频道私信。
- `card`：仅在 QQ 群聊和 QQ 单聊（C2C）尝试发送网页卡片，且链接必须已获现有链接白名单放行；QQ 频道及频道私信始终走链接流程。卡片在 QQ 正式平台上的实际发送与展示尚未验证，不能保证可用。

网页链接沿用 `Config-other.yaml` 的现有域名白名单 `WhiteLink` 和链接处理规则（例如未获放行的链接转为二维码），包括 Markdown 字符串模式和旧数字模式。启用网页或填写 `baseUrl` 不会自动加入白名单，也不会让卡片绕过链接规则。网页仅内嵌可安全嵌入的图片；不能嵌入的图片、音视频及文件仍按会话权限单独发送。

平台明确拒绝卡片时，会尝试发送同一个链接；明确拒绝链接时改用 `image`，长图无法生成或超限则用 `merge`。网页功能未启用、地址不合规或 Redis 写入失败等导致无法生成链接时，也从 `image` 开始回退。遇到超时、网络错误、限流或其他无法确认是否送达的情况，不自动重试或切换发送方式，也不重发已成功的分片。

### 启用转发网页

网页功能**默认关闭**。在 `plugins/Lain-plugin/config/config/Config-Server.yaml` 中设置以下字段（也可在锅巴「HTTP 与 WebSocket」中设置），再为所需账号选择 `url` 或 `card`：

```yaml
baseUrl: https://bot.example.com
forward:
  enabled: true
  ttlHours: 24
```

- `baseUrl` 必须是完整的 `https://` 地址，主机须为公网形式的域名或 IP，不接受 `localhost`、单段主机名、回环、私网及其他非公网地址，也不接受用户凭据、查询串或片段。不使用 `baseIP` 兜底。地址校验不验证 DNS、TLS 或外网可达性，请使用实际可从公网访问的 HTTPS 地址。
- 反向代理为本功能显式放行且只转发 `/forward/` 路径下的网页请求，默认上游为 `http://127.0.0.1:2955/forward/`，不要因此把整个插件服务暴露到公网。如 `baseUrl` 使用 `/bot` 等可选前缀，公网 `/bot/forward/<ID>` 必须由代理剥掉 `/bot` 后转发为上游 `/forward/<ID>`。在反代、CDN、WAF 等外部访问和错误日志中屏蔽或脱敏该路径（不要记录完整 URL），并关闭该路由的代理和 CDN 缓存。
- 页面保存在 Redis 中，默认 24 小时过期。`forward.ttlHours` 接受 `1–168` 的整数；修改只影响新写入的记录，不改变现有记录的有效期。

> [!WARNING]
> 有效期内，任何持有完整链接的人都可以免登录查看，无需是该 QQ 群、频道或会话的成员。聊天内容会存到部署方的 Redis，并通过站点在 QQ 之外提供，不再受 QQ 的会话权限控制。不要为敏感内容启用网页模式，也不要公开分享完整链接。此功能只为启用后的单条转发页豁免全局鉴权，其他路由保留原有鉴权规则。详见[服务配置](Configuration.md#1-config-serveryamlhttp-与-websocket-服务)。

## 媒体

### 图片

群聊和单聊未设置 `markdown.mode` 且使用 `markdown.type: 0` 时，不含 `at` 的普通图片由 `Bot.FormatFile` 处理后交给 SDK，无需先搭图床；群聊消息含 `at` 段且未显式指定单条模式时，会自动改用原生 Markdown（图片在上、`@` 与文字在下），图片改走下方图床链路。若自动提升的消息含图片，但没有可用的公网图床或临时文件地址（`Bot.imageToUrl`/`Bot.uploadFile`、`other.QQ` 均未配置，且 `baseUrl` 为空、`baseIP` 为 `0.0.0.0`、回环或私网地址），仍按普通消息发送，由 SDK 原生上传图片；`media: true` 时优先尝试官方素材上传，失败后再按上述链路降级。开启自动 Markdown 转换后，可选官方素材或 QQ 能读取的 URL。默认依次尝试自定义图床、可选的 QQ 图床和临时文件服务；只有 `media: true` 时才先尝试官方图片素材。

- **临时文件服务**。编辑 `plugins/Lain-plugin/config/config/Config-Server.yaml`。将 `baseUrl` 设为 QQ 能访问的公网根地址，例如 `https://bot.example.com`，把该域名的 `/api/File/` 路径转发到插件 HTTP 服务，默认是 `http://127.0.0.1:2955/api/File/`。插件会自动生成 16 字节随机 hex 文件名防猜测，并自动拼接路径。未设置 `baseUrl` 时使用 `baseIP` 和 `port` 生成 URL。`0.0.0.0`、回环、私网（10/8、172.16/12、192.168/16 等）和保留地址不能充当公网取图地址；自动提升的消息只接受明确可公网访问的 http(s) 地址。临时文件默认保留 30 秒（由 `InvalidTime` 控制，到期同步清理内存与磁盘文件），并支持通过 `FileMaxTimes` 限制最大下载次数。监听地址/端口或 HTTPS 变更后需重启。
- **自定义图床**。实现异步函数 `Bot.imageToUrl(file)`，返回 URL 字符串或 `{ width, height, url }`（也兼容 `url`/`link`/`data.url` 等对象形态）。适配器会校验 URL；图床结果已有有效宽高时不会再次读取或下载原图，缺少宽高时才从本地图片读取尺寸；无效结果继续尝试下一家。`url` 必须可供 QQ 获取；旧接口 `Bot.uploadFile` 仅作兼容。ImageBed 等实现可在内部按自身优先级轮询多个图床。自动提升的消息若图床运行时失败、临时文件地址也不是公网地址，图片会降级为普通媒体分段发送。
- **QQ 图床**。字段为账号下的 `other.QQ`，需要另一个已登录且能发群消息的 QQ 账号。现有实现会尝试向随机群号发送图片，可能产生实际发送行为。建议保持留空，尤其不要用它处理私密图片。

Webhook 只负责接收事件。只转发 `/qqbot/webhook` 时，QQ 仍无法通过该路径读取临时图片。

### 语音和视频

群聊和单聊的 `record` 语音段可由 `Bot.silkToUrl(file)` 返回可访问的 URL。没有该接口或接口未返回 URL 时，适配器通过 FFmpeg 和 Silk 编码器在本地转码。`audio`、`video` 和 `file` 消息段使用 `Bot.FormatFile(file)` 处理后交给 SDK。

## Markdown 与按钮

### 小按钮

在 `plugins/Lain-plugin/config/config/token.yaml` 顶层设置 `smallbtn: true`，或在 `token` 下对应 AppID 内与 `markdown` 同级设置。请使用布尔值，不加引号。优先级：本次 `e.smallbtn` > 账号 > 全局 > 关闭。主人命令只修改账号，支持与 `#QQBotMD` 相同的前缀和账号选择方式。

```js
e.smallbtn = true // false 可强制本次使用普通大小
await e.reply(['请选择', ...Bot.Button([{ text: '帮助', input: '#帮助', style: 3 }])])
```

覆盖值只用于下一次回复（含分片和回退）。群聊和单聊主动发送、被动回复均支持原生及模板 Markdown。开启后 SDK 为按钮行生成的键盘写入 `keyboard.content.style.font_size = 'small'`，不改变按钮颜色、手工 `keyboard` 内容或键盘模板 ID。已转为行内蓝字的指令不生成键盘。此设置不启用 Markdown，也不改变频道消息。

### 原生 Markdown

群聊、单聊可直接发送 `markdown.content`，无需模板。频道及频道私信需先取得权限，再启用 `guild`。在 `config/config/token.yaml` 各 AppID 下分别配置 `markdown`，与 `model` 同级。未指定 `markdown.mode` 时保留原数字 `type` 行为，不要改动账号的连接 `mode`。

```yaml
markdown:
  mode: auto
  guild: false
  inlineButtons: false
  ackTimeout: 2000
  media: true
  mediaLimit: 90
  force_verify_image_resource: true
```

- `auto` 优先原生，明确拒绝时若有 `id` 尝试模板，再用普通消息；`raw` 跳过模板；`template` 使用指定模板（请填写 `id`）；`legacy` 关闭自动转换。已发出的部分不会重发。网络超时、限流、未知错误直接抛出。手工 Markdown 与仅有素材引用而没有原图的消息不保证有普通副本。
- 群聊消息带 `at` 段、Markdown 配置关闭（`markdown.type: 0` 且未设置 `markdown.mode`）且单条消息未显式指定 `markdownMode`/`legacy` 时，为保证真 @ 可用会自动改用原生 Markdown 发送；因此 `type: 0` 并非完全禁用 Markdown。含图片但没有可用公网图床或临时文件地址（且未开启 `media: true`）时保持普通消息发送。单条消息显式指定的数字模式 `0`–`4` 会直接传给旧模式分支并优先于全局 `markdown.type`（例如全局 `type: 1`、单条 `0` 会按普通消息发送；全局 `type: 0`、单条 `2` 会执行按钮匹配）。图片集中在消息末尾时（如 `at + 文本 + 图片` 或多张连续图片）会将其排在 `@` 与文字之前，保持旧版普通媒体消息“图片在上、@ 与文字在下”的顺序；图片与正文穿插时保持原顺序，避免打乱图文对应关系。排版换行只在图片成功转换为 Markdown 后插入；普通消息回退会过滤空白分段并使用原始消息段，避免因平台拒绝空白消息而中断后续发送。自动提升的消息仍会经过 `Bot.HandleURL` 处理链接，保留 URL 白名单与二维码逻辑。显式 `markdown.mode: legacy`、单条显式模式、私聊、频道和不含 `at` 的消息不变。Markdown 的 @ 标签使用官方现行格式 `<qqbot-at-user id="<member_openid>" />`。
- 自动提升的消息若被平台以 HTTP 400/403/422 明确拒绝（例如未开通原生 Markdown 权限），即使报错文案不含 Markdown/模板关键字，也会逐段回退为普通消息；已成功的分段不重发，限流（429）、超时/网络错误和 5xx 仍直接抛出。回退后的普通消息是否显示真 @ 取决于平台普通群消息的 @ 能力。
- `media` 默认关闭（上游 `config/defSet/token.yaml` 中为注释的 `# media: false`，不写等同 `false`）。`media: true` 时在新模式下优先 `bot.uploadMediaImage`，直接传 `qqbot-media://...` 则不再上传。按 SDK 实例和图片内容在内存缓存，按返回的 `ttl` 提前过期；重启后不保留。`mediaLimit` 是有效素材总数阈值（默认 90，上限 100），含用户素材；达到阈值或上传失败走原图床，不自动删除任何素材。图床可能公开图片，请确认可接受后启用。官方素材 URL 带 `ttl`，过期后历史消息里的图片可能无法显示；需要长期回看历史图片时请保持关闭并使用久存图床或临时文件服务。`force_verify_image_resource` 传入 Markdown 对象，不是上传开关。
- `inlineButtons: true` 只把权限明确为公开的普通指令变成蓝字，管理、角色、指定用户、确认弹窗、回调按钮仍保留键盘。群及频道不会自动执行，`anchor` 仅用于单聊。使用 `type: 1` 或 `toCallback: true` 指定互动回调；单独 `callback` 保留旧指令语义。订阅互动事件后调用 `e.replyAction(code)`；可选 `ackTimeout` 在未回应时自动回执 0（毫秒，最大 2500），不会替插件执行操作。

```js
await e.reply(segment.qqbotMode('auto', [
  '查询 ', segment.qqbotat(e.user_id), ' 的结果', segment.image(buffer),
  segment.qqbotcmd('填入帮助', '/帮助', false, true),
  ...Bot.Button([
    { text: '刷新', input: '/刷新', style: 0, group_id: 'ops' },
    { text: '确认', type: 1, data: 'confirm', admin: true, modal: { content: '确认操作？' } }
  ])
]))
await e.reply(segment.qqbotMode('legacy', '仅本条使用普通消息'))
await e.reply([{ type: 'markdown', content: '**标题**' }, { type: 'keyboard', id: 'KEYBOARD_ID' }])
```

`segment.markdown`、`segment.button`、`segment.keyboard` 仅在宿主未提供时补充。使用 `Bot.QQBotMarkdown = async (e, content, scene) => content` 可处理群和单聊原生正文，返回非空字符串替换内容。文本按 Markdown 解释，勿直接拼入不可信指令标签。

### 原有模板模式

先在开放平台准备已获准使用的模板。下面是局部配置。

```yaml
markdown:
  type: 1
  id: "TEMPLATE_ID"
  text: text_start
  img_dec: img_dec
  img_url: img_url
```

把 `TEMPLATE_ID` 换成模板 ID，参数键与平台模板保持一致。图文模板可用下面的结构。`text_start` 为正文，`img_dec` 为图片尺寸描述，`img_url` 为图片地址。

```text
{{.text_start}}![{{.img_dec}}]({{.img_url}})
```

| `type` | 行为 |
| --- | --- |
| `0` | 普通消息，不自动套用模板 |
| `1` | 自动把文字、图片转换为模板消息 |
| `2` | 匹配按钮规则时转换为模板，未匹配时按普通消息发送 |
| `3` | 先发原消息，匹配规则后再发带按钮的模板 |
| `4` | 调用 `Bot.ContentToMarkdown` 或 `Bot.Markdown` 自定义转换。无转换结果时尝试使用普通消息 |

主动发送和被动回复仅在平台明确拒绝、且能对应到普通消息副本时降级。自定义转换返回多条且无法判定对应关系时不自动重发。

<details>
<summary>纯文模板及手工构造模板消息</summary>

自定义转换可参考[纯文模板](../plugins/纯文模板.js)。若使用这个示例，在云崽根目录将它复制到 `plugins/example/`，配置对应账号的模板 ID 和 `type: 4`，然后重启。该示例的模板使用十个连续参数。

```text
{{.text_0}}{{.text_1}}{{.text_2}}{{.text_3}}{{.text_4}}{{.text_5}}{{.text_6}}{{.text_7}}{{.text_8}}{{.text_9}}
```

在插件的异步消息处理函数中，也可以直接发送与自己模板匹配的参数。

```js
await e.reply({
  type: 'markdown',
  custom_template_id: e.bot.config.markdown.id,
  params: [{ key: 'text_start', values: ['任务已完成'] }]
})
```

</details>

### 按钮优先级

在 `token` 下对应 AppID 设置 `button.priority`，或在锅巴 QQBot 账号中选择。仅影响群聊、单聊。原生指消息自带的按钮（含喵喵、手工 `keyboard`）；规则先查 `plugins/Lain-plugin/plugins/button/`，再查各插件的 `lain.support.js`。同类按 `plugin.priority` 从小到大，取首个有效菜单，空结果或异常跳过。

| 值 | 行为 |
| --- | --- |
| `custom`（默认） | 规则优先，无有效结果保留原生 |
| `native` | 原生优先，没有时查规则 |
| `merge` | 规则在前，按实际动作和权限去重，重排冲突 ID；超过 5 行时每行最多 5 个，最多保留前 25 个 |
| `customOnly` / `nativeOnly` | 仅规则 / 仅原生 |
| `off` | 不附加按钮，保留正文和媒体 |

键盘模板 ID 无法展开，合并冲突时用规则，未命中仍保留原 ID。选择后才转换行内蓝字；手工键盘保留自身样式。`legacy` / 数字 `0` 不为普通无按钮消息自动添加规则。SDK `raw` 图片不主动查规则。数字 `4` 的转换器直接使用第三个参数传入的按钮，不要再遍历规则。

<details>
<summary>编写按钮规则</summary>

插件可在自己的根目录提供 `lain.support.js`，也可将独立规则放到 `plugins/Lain-plugin/plugins/button/` 下的 JS 文件中。下面的规则匹配 `#测试`。`Bot.Button(list, line)` 返回按钮消息段数组，`line` 是一维数组每行显示的按钮数，二维数组可直接分行。

```js
export default class Button {
  constructor () {
    this.plugin = {
      name: '测试按钮',
      priority: 100,
      rule: [{ reg: '^#测试$', fnc: 'test' }]
    }
  }

  test () {
    return Bot.Button([
      { text: '查看帮助', data: '/帮助', send: true },
      { text: '接入文档', link: 'https://bot.q.qq.com/wiki/develop/api-v2/' }
    ], 2)
  }
}
```

按钮的 `text` 或 `label` 控制显示内容，`data` 控制发送内容，`link` 指向网页。仅发送指令的按钮与需要回执的互动按钮处理方式不同。后者还要订阅互动事件，并在事件处理函数内调用 `e.replyAction()`。

</details>

## 开发接口

以下示例在云崽插件的异步处理函数中使用，`e` 为当前事件。请先按适配器和消息类型分流。所有写操作都受平台授权、机器人角色和消息回复条件限制。调用 SDK 的异步方法时处理异常，并按返回结构判断业务结果。

| 场景 | 适配器 | ID 格式 |
| --- | --- | --- |
| 群聊、单聊 | `QQBot` | `e.self_id` 为 AppID，群和用户使用 `AppID-OpenID` |
| 频道、频道私信 | `QQGuild` | 机器人为 `qg_AppID`，子频道为 `qg_频道ID-子频道ID`，用户为 `qg_用户ID` |

优先使用当前事件上的 `e.group`、`e.friend`、`e.member` 或 `e.bot`。直接调用 `e.bot.api` 时要传平台原始 ID。不同机器人、群聊和单聊的用户标识不能随意混用。

### 发送和撤回

`e.reply(msg, quote = false)` 使用当前消息的上下文，`quote` 为 `true` 时附带引用。成功发送后可读取结果的 `message_id`。消息被拆成多段时，适配器返回最后一段的结果。撤回机器人刚发送的消息时请使用返回的 ID，`e.recall()` 操作的是当前收到的消息。

```js
const sent = await e.reply('这是一条测试撤回的消息', true)
if (sent?.message_id) {
  // 需要撤回该回复时，向当前会话传入返回的消息 ID
  await (e.group ?? e.friend).recallMsg(sent.message_id)
}
```

| 接口 | 参数与结果 |
| --- | --- |
| `e.bot.sendGroupMsg(groupId, msg)` | 群聊传群 ID，频道传含子频道的完整 ID。返回发送结果 |
| `e.bot.sendPrivateMsg(userId, msg)` | QQBot 单聊主动发送。返回发送结果 |
| `e.sendInputNotify(seconds = 30)` | QQBot 单聊输入状态，时长 1–60 秒（默认 30 秒），使用当前消息 ID 与随机 `msg_seq`，回复或用户再次发言后自动结束。单聊收到消息时默认自动触发（可在账号 `other.inputNotify` 中设为 `false`/`0` 关闭，或填 1–60 自定义秒数） |
| `e.replyStream(text, { chunkSize, delay })` | QQBot 单聊流式回复。正文不能为空，分片字符数为正整数，间隔为非负毫秒数，默认 100 毫秒。返回含完整正文及消息 ID 的结果 |
| `e.bot.sendPrivateMsg(groupId, userId, msg)` | QQGuild 使用来源频道与目标用户新建私信会话再发送。已有私信直接用 `e.reply(msg)` |

```js
if (e.adapter === 'QQBot' && e.message_type === 'private') {
  await e.sendInputNotify(2)
  return e.replyStream('收到你的问题，正在整理结果。', { chunkSize: 5, delay: 100 })
}
```

### 群管理与申请

下表中的 `group` 为 QQBot 群消息上的 `e.group`，`users` 可传一个用户 ID 或 ID 数组。

| 接口 | 参数与结果 |
| --- | --- |
| `group.getInfo()`、`group.getBotInfo()` | 返回群资料、机器人在群中的资料。机器人角色会随查询和角色变更事件更新，并反映到 `group.is_admin`、`group.is_owner`；角色未知时两者为 `false` |
| `group.getMemberMap()` | 返回以云崽用户 ID 为键的 `Map`，同时更新成员缓存 |
| `group.pickMember(userId).getInfo()` | 返回单个成员的资料 |
| `group.muteMember(users, seconds)`、`group.unmuteMember(users)` | 默认禁言 120 秒，最长 30 天，一次最多 20 人。未禁言时新增，已禁言时更新到期时间，传 0 则解除 |
| `group.kickMember(users, blacklist = false)` | 移出成员，可选择同时加入黑名单。返回成功与否 |
| `group.getMemberBlackList()`、`group.changeMemberBlackList(op, users)` | 查询黑名单或用 `add`、`del` 增删成员。操作结果中检查 `fail_openids` |
| `group.getMuteState()` | 查询禁言状态 |
| `group.getRequestList()`、`group.getAnnouncements()` | 分页汇总入群申请、群公告。任一页请求失败都会抛错，不返回部分结果 |
| `e.bot.api.changeAutoApprove(strategyId, isEnable, expireAt, groupAction, remark)` | 修改自动审批策略。只传要修改的项，跳过的位置用 `undefined`；例如只停用策略时传入策略 ID 和 `'off'` |
| `e.bot.api.changeWhitelistOfAutoApprove(strategyId, op, users)` | 用 `add` 或 `del` 操作策略白名单，传 QQ 号字符串数组，单次最多 10000 个 |
| `e.approve(allow, reason = '', blacklist = false)` | 在 `request.group.add` 事件上审批当前申请，返回成功与否。拒绝时可传理由和是否加入黑名单 |

```js
const members = await e.group.getMemberMap()
const current = members.get(e.user_id)
return e.reply(current?.nickname ?? '暂未查询到昵称')
```

入群申请可从 `e.flag` 取申请 ID，从 `e.comment` 取验证内容。确认审批人有权限且已作出决定后，调用 `e.approve(true)` 或 `e.approve(false, reason, false)`。适配器不会自动审批。QQ群的全体禁言、设置管理员、改名片、改头衔、主动退群和主动戳一戳目前没有实现。

### 频道与频道私信

| 接口 | 参数与结果 |
| --- | --- |
| `e.bot.getGuildList()`、`e.bot.getChannelList(guildId)` | 获取频道列表、指定频道下的子频道列表 |
| `e.group.getMsg(id)`、`e.group.getPins()` | 获取消息、查询置顶记录 |
| `e.pin()`、`e.group.pin(id)`、`e.group.unpin(id)` | 置顶当前消息或按消息 ID 置顶、取消置顶 |
| `e.reaction(type, id)`、`e.deleteReaction(type, id)`、`e.getReactionMembers(type, id)` | 按表情类型与表情 ID 添加、删除回应或查询回应成员 |
| `e.group.getRoles()`、`e.group.setMemberRole(userId, roleId, enabled)` | 查询频道身份组。`true` 分配，`false` 移除 |
| `e.member.getPermissions()`、`e.member.setPermissions(permission)` | 获取或更新当前成员的子频道权限，传 SDK 权限对象 |
| `e.group.muteMember(userId, seconds)`、`e.group.unmuteMember(userId)` | 禁言或解除禁言，一次指定一个频道成员 |
| `e.group.muteAll(enabled, seconds)` | 开启或解除频道全员禁言，默认 120 秒 |
| `e.friend.recallMsg(id)` | 在已有频道私信会话中按消息 ID 撤回 |

### 事件、素材与分享

云崽插件可以按事件类型匹配，直接使用 `Bot.on` 时监听基础事件 `request` 或 `notice`，再判断类型字段。不要对同一个事件重复注册处理逻辑。

- 入群申请匹配 `request.group.add`。互动匹配 `notice.group.action`、`notice.friend.action` 或 `notice.guild.action`。`e.replyAction(0)` 回执成功，另发消息时使用事件提供的 `e.reply(msg)`。频道通知只有带子频道 ID 时才有这个回复方法。
- 群聊与单聊戳一戳分别匹配 `notice.group.poke` 和 `notice.friend.poke`，包含 `e.operator_id`（发起人）、`e.target_id`（被戳目标，戳机器人时等于 `e.self_id`）、`e.nudge`、`e.action`、`e.suffix` 及被动回复 `e.reply(msg)`（自动携带当前戳一戳的 `msg_id`）。QQBot 官方 API 暂不支持主动向他人发送戳一戳。
- 频道成员和表情变动可在 `notice.guild` 下查看 `e.sub_type`。子频道、论坛和开放论坛分别使用 `notice.channel`、`notice.forum`、`notice.open_forum`。审核通知按对应场景分发。
- QQBot 的 `e.bot.uploadMediaImage(file, name)` 返回含 `image_id` 的上传结果，`e.bot.getMediaImages()` 返回有效图片列表，`e.bot.deleteMediaImage(imageId)` 按 ID 删除素材。`e.bot.getGenerateUrl(callbackData)` 返回分享链接。
- 收到引用消息时：`e.message` 中的引用标记为 `{ type: 'reply', ref_idx: 'REFIDX_...' }`（没有 `id`；已有真实 `message_reference` 时保留原 `id`），引用索引与被引用元素在 `e.quote = { ref_idx, elements }`。`REFIDX_...` 不是消息 ID，不应回传为 `message_reference.message_id`；被引用正文不会并入 `e.msg`，不参与当前用户输入。

## 排查问题

| 现象 | 先检查 |
| --- | --- |
| 看不到账号 | 是否修改了 `config/config/token.yaml` 的 `token` 块，是否重复写了顶层键，缩进是否使用空格 |
| 10 位 AppID 添加时提示格式错误 | 更新插件并重启。旧版命令固定校验 9 位 AppID，当前版本按纯数字校验。也可直接填写本地 YAML，保留完整 AppID |
| `[100016] invalid appid or secret` | QQ 鉴权接口拒绝了当前 AppID 与 AppSecret 组合。核对同一机器人的完整 AppID 和 AppSecret，排除旧 Token、首尾空格及已重置的密钥，更新后强制重连或重启 |
| 提示“请配置 AppSecret”或获取访问凭证失败 | `secret` 是否填在该 AppID 下，凭证是否配套，网络能否访问 QQ API。不要贴出凭证 |
| 能查看账号却收不到消息 | 检查 `model`、沙箱与正式环境、测试范围、事件权限。WebSocket 去掉未获授权的额外订阅，Webhook 核对平台事件勾选 |
| 修改配置后没有变化 | 修改连接参数后强制重连，删除账号或修改监听地址后重启 |
| Webhook 验证失败、404 或 401 | 检查 HTTPS 域名、端口、转发路径与 AppID 请求头。401 再检查签名头、原始请求体、对应账号密钥和服务器时钟。浏览器直接访问发送的是 GET，不能代替平台验证 |
| 文字正常，图片失败 | 先用 `#QQBotMD 0` 切回普通图片。只有模板图片失败时，再从公网检查临时文件地址、`baseUrl` 和 `/api/File/` 的代理规则，确认文件尚未过期 |
| 频道私信缺少会话 ID | 在现有私信里回复，或传来源频道、用户和消息创建会话 |

更多平台约束见 [QQ 消息收发](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)。旧版独立频道插件的记录见[历史更新日志](CHANGELOG_qg.md)。

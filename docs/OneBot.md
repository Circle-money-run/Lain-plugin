# OneBot v11 适配器

`Lain-plugin` 通过 **OneBot v11**（`e.adapter === 'OneBotv11'`）统一支持反向 WebSocket 与正向 WebSocket 客户端，适用于 NapCat、LLOneBot、Lagrange.OneBot、ws-plugin 等遵循 OneBot v11 协议的实现端。

[反向 WebSocket 接入](#反向-websocket-接入) · [正向 WebSocket 客户端](#正向-websocket-客户端) · [跨主机连接说明](#跨主机连接说明) · [注意事项](#注意事项)

## 反向 WebSocket 接入

插件内置的 WebSocket 服务默认监听 `127.0.0.1:2955`（由 `plugins/Lain-plugin/config/config/Config-Server.yaml` 的 `host` 与 `port` 控制）。

在你的 OneBot v11 实现端启用 **反向 WebSocket（Reverse WebSocket）**，填写地址：

```text
ws://127.0.0.1:2955/OneBotv11
```

地址结构说明：
- `ws://`：明文 WebSocket 协议头（启用内置 `https` 或经由 TLS 反向代理暴露到公网时客户端填写 `wss://`）。
- `127.0.0.1`：本机地址；若协议端与 Miao-Yunzai 不在同一台主机，请改为服务器 IP 或域名，并参考下方[跨主机连接说明](#跨主机连接说明)。
- `:2955`：对应 `Config-Server.yaml` 中的 `port`（若启用内置 HTTPS 且配置了独立端口，则填 `https.port`，默认 `2956`），修改端口后重启云崽并同步修改客户端地址。
- `/OneBotv11`：区分大小写，不可省略；支持附带查询参数（如 `?access_token=<token>`）。未知路径握手会返回 `HTTP/1.1 404 Not Found`，鉴权失败会返回 `HTTP/1.1 401 Unauthorized`。

连接建立且收到 `lifecycle` 元事件后，适配器会自动拉取好友列表、群列表与群成员信息并注册 `Bot[<QQ号>]`。

### 鉴权与回环保护

反向 WebSocket 与受保护的 HTTP 路径共用 `Config-Server.yaml` 的 `auth` 配置：

```yaml
auth:
  token: "your-strong-secret"    # 支持 Authorization: Bearer <token> 或 ?access_token=<token>
  headers: {}                    # 可选自定义鉴权头，如 { X-Api-Key: "another-secret" }
  allowLoopbackWithoutAuth: true # 未配置鉴权时仅允许本机回环直连
```

- **未配置 `auth.token` 与 `auth.headers` 时**：默认仅允许本机回环直连（`127.0.0.1` / `::1`）；来自非回环地址或经反代透传的外部请求会被直接拒绝并返回 `401 Unauthorized`。
- **配置 `auth.token` 后**：协议端可通过 `Authorization: Bearer <token>` 请求头或在连接地址末尾拼接 `?access_token=<token>` 进行校验（服务端使用恒定时间比对，并在日志中自动将凭据脱敏为 `[REDACTED]`）。
- **配置 `auth.headers` 后**：请求携带全部配置的自定义头且值一致时也可通过鉴权。

## 正向 WebSocket 客户端

如果你的 OneBot v11 实现端仅开放 **正向 WebSocket 服务端**，可在 `plugins/Lain-plugin/config/config/Config-Server.yaml` 的 `Client` 节点配置主动连接：

```yaml
Client:
  qq: "123456789"           # 机器人 QQ 号（纯数字）
  ws: ws://127.0.0.1:3001   # OneBot 正向 WebSocket 地址（支持 ws:// 或 wss://）
  token: "your_token"       # 可选，作为 Authorization: Bearer <token> 发送
```

- `qq` 与 `ws` 同时配置时才会在启动时发起连接。
- 收到连接断开事件后，插件每 5 秒自动尝试重连。
- 正向客户端连接成功后复用 `OneBotv11` 适配器。
- 修改 `Client` 配置后需要重启 Miao-Yunzai。

> [!WARNING]
> 仅填写自己控制或信任的 `ws://` / `wss://` 地址；鉴权 `token` 请只在本机 `Config-Server.yaml` 中填写（锅巴面板不回显也不修改 `Client.token`）。

## 跨主机连接说明

插件默认 `host: 127.0.0.1`，仅接受本机连接；即使改为 `0.0.0.0`，未配置 `auth` 时也默认只放行本机回环直连。如果 OneBot 实现端部署在另一台设备或 Docker 容器中：

1. 在 `plugins/Lain-plugin/config/config/Config-Server.yaml` 中配置强随机 `auth.token`（或 `auth.headers`），并将 `host` 改为 `0.0.0.0`（或内网网卡 IP），然后重启云崽。
2. 在 OneBot 协议端同步配置 `access_token`（`Authorization: Bearer <token>` 或 `?access_token=<token>`）。
3. 放行对应端口（默认 `2955`）的防火墙规则，或通过内置 `https` / Nginx / Caddy 提供 `wss://` 加密传输并限制来源 IP。
4. 请勿在无鉴权或明文公网环境中直接暴露反向 WS 端口。

## 注意事项

- **LLOneBot 点赞兼容**：如果使用 LLOneBot 接入并配合椰奶插件点赞，请使用适配版椰奶：[lylnspace/yenai-plugin](https://gitee.com/lylnspace/yenai-plugin)。
- **跳过主框架登录**：仅通过 OneBot 运行时，可在云崽 `config/config/bot.yaml` 设置 `skip_login: true`。

## 插件开发与多账号

每条消息、通知和申请都绑定接收它的账号。多账号场景优先用 `e.reply()`、`e.bot`、`e.group` 和 `e.friend`。喵崽已登录的主账号保持默认。跳过主框架登录时，首个在线的 OneBot 账号作为默认账号，断线后切换到仍在线的 OneBot 账号。相同账号的新连接会接管原连接。

- `e.bot.sendApi(action, params)` 返回完整响应。同步请求成功时 `e.bot.api.SendApi(action, params)` 返回业务数据。异步受理会保留回执，最终执行结果由协议端决定。断线立即结束等待，单次请求超时为 60 秒。
- `await e.getReply?.()` 获取引用原消息，`e.source.time` 为真实发送时间。群、好友及账号对象均支持 `getMsg(id)` 和 `getForwardMsg(id)`。历史查询可用 `getChatHistory(seq, count, expandReply, reverseOrder)`。
- 群和私聊的普通文件段走专用上传接口，可指定 `name`。合并转发中的文件保留在节点内。混合发送按转发、文件、普通消息的顺序处理，返回的多个消息 ID 可直接交给 `recallMsg`。跨机部署时，本地绝对路径必须对协议端可见，也可使用协议端支持的 URL 或 Base64。
- 只收到群上传或离线文件通知时会补发文件消息。相同来源、相同文件 ID 在两种上报方式之间短时去重。
- 群对象提供 `getNotice`、`sendNotice`、`setReaction`、`delReaction`、`getReactionUsers`、`getTodoList`、`setTodo`、`completeTodo`、`cancelTodo` 和 `fs`。群文件支持 `fs.ls`、`fs.df`、`fs.mkdir`、`fs.rmdir`、`fs.upload(file, folder, name)`、`fs.download`、`fs.rm`。这些扩展依赖协议端支持，调用失败可通过捕获异常读取 `error.retcode`。

### 本地回归

在已安装 Lain-plugin 和依赖的 Miao-Yunzai 根目录执行 `node --test plugins/Lain-plugin/tests/onebot.test.js`。测试使用 Node.js 24 的模块钩子及本机回环 WebSocket，不需要登录 QQ 或连接 Redis。

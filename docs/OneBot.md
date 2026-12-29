# OneBot v11 与 LLOneBot

`Lain-plugin` 提供通用 **OneBot v11**（反向 WebSocket 与正向 WebSocket 客户端）以及 **LLOneBot** 反向 WebSocket 接入点，适用于 NapCat、LLOneBot、ws-plugin、Lagrange.OneBot 等遵循 OneBot v11 协议的实现端。

[反向 WebSocket 接入](#反向-websocket-接入) · [正向 WebSocket 客户端](#正向-websocket-客户端) · [跨主机连接说明](#跨主机连接说明) · [注意事项](#注意事项)

## 反向 WebSocket 接入

插件内置的 WebSocket 服务默认监听 `127.0.0.1:2955`（由 `plugins/Lain-plugin/config/config/Config-Server.yaml` 的 `host` 与 `port` 控制）。

在你的 OneBot 实现端启用 **反向 WebSocket（Reverse WebSocket）**，填写对应地址：

| 协议端 / 接入点 | 默认反向 WS 地址 | `e.adapter` 标识 |
| --- | --- | --- |
| 通用 OneBot v11（推荐 NapCat 等） | `ws://127.0.0.1:2955/OneBotv11` | `OneBotv11` |
| LLOneBot（兼容多数 OneBot v11 客户端） | `ws://127.0.0.1:2955/LLOneBot` | `LLOneBot` |

地址结构说明：
- `ws://`：固定协议头（经由 TLS 反向代理暴露到公网时客户端填写 `wss://`）。
- `127.0.0.1`：本机地址；若协议端与 Miao-Yunzai 不在同一台主机，请改为服务器 IP 或域名，并参考下方[跨主机连接说明](#跨主机连接说明)。
- `:2955`：对应 `Config-Server.yaml` 中的 `port`，修改端口后重启云崽并同步修改客户端地址。
- `/OneBotv11` 或 `/LLOneBot`：固定路径，区分大小写，不可省略或错拼。

连接建立且收到 `lifecycle` 元事件后，适配器会自动拉取好友列表、群列表与群成员信息并注册 `Bot[<QQ号>]`。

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

插件默认 `host: 127.0.0.1`，仅接受本机连接。如果 OneBot 实现端部署在另一台设备或 Docker 容器中：

1. 将 `plugins/Lain-plugin/config/config/Config-Server.yaml` 中的 `host` 改为 `0.0.0.0`（或内网网卡 IP），然后重启云崽。
2. 放行对应端口（默认 `2955`）的防火墙规则，或通过 Nginx / Caddy 反向代理并限制来源 IP。
3. 请勿在无访问控制的情况下将未鉴权的反向 WS 端口直接暴露到公网。

## 注意事项

- **LLOneBot 点赞兼容**：如果使用 LLOneBot 接入并配合椰奶插件点赞，请使用适配版椰奶：[lylnspace/yenai-plugin](https://gitee.com/lylnspace/yenai-plugin)。
- **Lagrange.OneBot / Shamrock**：两者也各自提供独立接入路径 `/LagrangeCore` 与 `/Shamrock`，详见 [Lagrange.Core 指南](Lagrange.Core.md) 与 [Shamrock 指南](Shamrock.md)。
- **跳过主框架登录**：仅通过 OneBot 运行时，可在云崽 `config/config/bot.yaml` 设置 `skip_login: true`。

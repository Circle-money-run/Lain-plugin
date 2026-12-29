# Lagrange.Core 适配器

> [!CAUTION]
> 请遵守 [Lagrange.Core](https://github.com/LagrangeDev/Lagrange.Core) 上游项目约定：不要在中国大陆公开平台传播客户端或制作公开推广教程。

`Lain-plugin` 通过反向 WebSocket（路径 `/LagrangeCore`）接入 `Lagrange.OneBot`（`e.adapter === 'LagrangeCore'`）。

## 接入步骤

1. 自行准备 `Lagrange.OneBot` 程序与可用的签名服务（`SignServerUrl`）。
2. 首次运行一次 `Lagrange.OneBot` 生成默认配置文件，然后关闭程序：
   - **Linux**：赋予可执行权限后运行（例如 `chmod +x Lagrange.OneBot && ./Lagrange.OneBot`）。
   - **Windows**：解压后运行一次，生成 `appsettings.json` 后关闭。
3. 编辑 `appsettings.json`，配置 `SignServerUrl` 并在 `Implementations` 中启用 `ReverseWebSocket`：

```json
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft": "Warning",
      "Microsoft.Hosting.Lifetime": "Information"
    }
  },
  "SignServerUrl": "填写你自己的签名服务地址",
  "Account": {
    "Uin": 0,
    "Password": "",
    "Protocol": "Linux",
    "AutoReconnect": true,
    "GetOptimumServer": true
  },
  "Message": {
    "IgnoreSelf": true
  },
  "Implementations": [
    {
      "Type": "ReverseWebSocket",
      "Host": "127.0.0.1",
      "Port": 2955,
      "Suffix": "/LagrangeCore",
      "ReconnectInterval": 5000,
      "HeartBeatInterval": 5000,
      "AccessToken": ""
    }
  ]
}
```

### 连接地址说明

完整反向 WebSocket 地址为 `ws://127.0.0.1:2955/LagrangeCore`：
- `Host`：同机部署保持 `127.0.0.1`。跨主机部署时填写云崽服务器 IP / 域名，并在云崽 `plugins/Lain-plugin/config/config/Config-Server.yaml` 中将 `host` 改为 `0.0.0.0` 并做好防火墙控制。
- `Port`：对应 `Config-Server.yaml` 中的 `port`（默认 `2955`）。
- `Suffix`：固定为 `/LagrangeCore`（区分大小写）。如希望走通用协议，也可改为 `/OneBotv11`（详见 [OneBot v11 / LLOneBot](OneBot.md)）。

4. 启动 Miao-Yunzai，再启动 `Lagrange.OneBot` 并按提示完成登录。

## 能力支持

- [x] 收发文本、表情、@、图片、戳一戳
- [x] 好友主动消息（`Bot[qq].pickUser(uid).sendMsg(...)`）与群聊主动消息（`Bot[qq].pickGroup(gid).sendMsg(...)`）
- [x] 撤回消息与常见群通知事件
- [ ] 语音、视频、文件与合并转发（如需更完整的 OneBot v11 能力，可尝试将 `Suffix` 切至 `/OneBotv11`）

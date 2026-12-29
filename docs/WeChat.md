# PC 微信适配器（ComWeChat）

PC 微信适配器（`e.adapter === 'ComWeChat'`）基于 [ComWeChatBotClient](https://github.com/JustUndertaker/ComWeChatBotClient) 通过反向 WebSocket 接入。

> [!NOTE]
> - PC 微信客户端仅支持 **Windows** 环境。
> - 如果在 **Linux / macOS** 或无 Windows 环境下使用微信，请改用 [网页版微信（WeXin）](WeXin.md)。
> - 应用端与 Miao-Yunzai 可任意顺序启动；应用端提示「远程计算机拒绝访问」通常表示云崽尚未启动或端口/地址未对上。

## 接入步骤

### 1. 准备指定版本 PC 微信

- 仅兼容 **WeChat `3.7.0.30`**（可从历史版本仓库获取 `WeChatSetup-3.7.0.30.exe`）。
- 如本机已安装高版本微信，可将 `WeChatSetup-3.7.0.30.exe` 解压到独立目录后直接运行其中的 `WeChat.exe`，并禁用微信自动更新。

### 2. 下载并配置 ComWeChat 客户端

1. 从 [ComWeChatBotClient Releases](https://github.com/JustUndertaker/ComWeChatBotClient/releases/v0.0.8) 下载 `ComWeChat-Client-v0.0.8.zip` 并解压。
2. 编辑解压目录下的 `.env` 文件，修改以下两项：

```env
websocekt_type = "Backward"
websocket_url = ["ws://127.0.0.1:2955/ComWeChat"]

# 可选：若频繁断连，可增大反向 WebSocket 缓冲区大小（单位：MB）
websocket_buffer_size = 4
```

> 端口 `2955` 需与 `plugins/Lain-plugin/config/config/Config-Server.yaml` 中的 `port` 一致。跨主机连接时请将 `127.0.0.1` 替换为服务器地址，并将云崽侧 `host` 改为 `0.0.0.0`（做好访问限制）。

### 3. 安装运行依赖并启动

1. 以 **管理员身份** 运行目录中的 `install.bat`。
   - 若运行报错或闪退，请先安装微软运行库 [vc_redist.x86.exe](https://download.microsoft.com/download/6/D/F/6DF3FF94-F7F9-4F0B-838C-A328D1A7D0EE/vc_redist.x86.exe)。
2. 以 **管理员身份** 运行 `ComWeChat-Client-v0.0.8.exe` 并扫码登录微信小号。
3. 启动 Miao-Yunzai，日志显示反向 WebSocket 建立成功即可使用。

## 插件侧配置与命令

可在 `plugins/Lain-plugin/config/config/Config-Adapter.yaml` 的 `ComWeChat` 节点、锅巴面板，或通过主人命令进行调整：

```yaml
ComWeChat:
  name:              # 自定义显示名称（用于椰奶状态等）
  autoFriend: 1      # 自动同意好友申请：1-自动同意，0-不处理
```

| 主人命令 | 说明 |
| --- | --- |
| `#铃音设置PC微信名称 <新名称>` | 设置 PC 微信在状态插件中的显示名称 |
| `#铃音设置PC微信好友 开启` / `关闭` | 开启或关闭自动同意好友申请 |

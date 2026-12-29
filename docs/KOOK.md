# KOOK 适配器

`Lain-plugin` 使用原生 [KOOK v3 HTTP API](https://developer.kookapp.cn/doc/http) 与 [WebSocket 网关](https://developer.kookapp.cn/doc/websocket) 实现多账号接入，无需第三方 KOOK SDK。建议使用 **Node.js 22** 或更新版本。

[准备工作](#准备工作) · [配置账号](#配置账号) · [管理命令](#管理命令) · [排查问题](#排查问题)

## 准备工作

1. 登录 [KOOK 开发者中心](https://developer.kookapp.cn/) 创建应用并启用机器人。
2. 在机器人连接模式中选择 **WebSocket** 接收事件，并按需要授予服务器/频道消息及媒体权限。
3. 复制机器人的 **Token**（原始令牌字符串，**不要**加 `Bot ` 前缀），并邀请机器人加入目标服务器。

## 配置账号

KOOK 与 Discord 共用本机配置文件 **`plugins/Lain-plugin/config/config/Account.yaml`**（参考模板：[config/defSet/Account.yaml](../config/defSet/Account.yaml)）。

> [!IMPORTANT]
> 旧版 `Kook.yaml` 已不再读取、迁移或生成。升级到 1.8.0 后，请在 `Account.yaml` 的 `Kook` 节点中手动配置账号。已有 `Account.yaml` 不会被首次初始化覆盖。

在 `Account.yaml` 的 `Kook` 节点中填写账号（不要删除原有的 `Discord` 节点）：

```yaml
Kook:
  bot:
    - id: 1
      name: ""
      uin: ""
      token: "替换为机器人原始令牌"
  autoConnect: true
  sendCard: false
  sendButton: false
```

| 字段 | 说明 |
| --- | --- |
| `bot` | 账号数组，按配置顺序作为 `#kook<序号>上线` / `#kook<序号>下线` 的序号。每个对象填写 `token`（原始令牌，不含 `Bot ` 前缀）；首次上线后插件会自动回填 `name` 和 `uin`（格式为 `ko_<BotID>`） |
| `autoConnect` | 默认 `true`。启动 Miao-Yunzai 时自动登录已配置账号；设为 `false` 时需手动执行 `#kook上线` |
| `sendCard` | 默认 `false`。开启后将文本与媒体合并为 KOOK 卡片消息发送 |
| `sendButton` | 默认 `false`。控制是否发送按钮（文件和按钮仍按 KOOK 平台要求使用卡片格式） |

> [!CAUTION]
> 请勿在群聊、日志、Issue 或截图中泄露机器人 `token`，也不要将 `Account.yaml` 提交到 Git。

修改完成后重启 Miao-Yunzai，或在主人私聊中发送 `#kook上线` 启动账号。

## 管理命令

以下命令均限 **主人** 使用：

| 命令 | 说明 |
| --- | --- |
| `#kook状态列表` / `#kook列表` | 查看已配置账号的顺序、名称、UIN 及当前状态（`在线` / `连接中` / `重连中` / `离线`） |
| `#kook上线` / `#kook<序号>上线` | 上线全部账号，或按 `Account.yaml` 配置顺序上线第 `<序号>` 个账号（如 `#kook1上线`） |
| `#kook下线` / `#kook<序号>下线` | 下线全部账号或指定序号账号；手动下线后会停止自动重连 |
| `#kook开启自动连接` / `#kook关闭自动连接` | 切换启动时是否自动连接（下次启动生效） |
| `#kook开启卡片发送` / `#kook关闭卡片发送` | 即时切换 `sendCard` |
| `#kook开启按钮发送` / `#kook关闭按钮发送` | 即时切换 `sendButton` |
| `#kook设置 <Token>` | 仅限主人私聊新增账号并尝试上线。因命令可能进入消息日志，仍建议直接编辑本机 `Account.yaml` |

- 适配器在网络异常或网关中断时会自动重连；若发生网关鉴权失败或手动下线，则停止重试。
- `autoConnect`、`sendCard`、`sendButton` 也可在锅巴面板中切换（锅巴不管理 `bot` 数组与令牌）。

## 排查问题

| 常见现象 | 排查方式 |
| --- | --- |
| `Account.yaml 解析失败` | 检查本机 YAML 缩进与语法，确认 `token` 为字符串、超长纯数字编号已加引号，布尔开关为 `true` / `false` |
| 网关鉴权失败或无法登录 | 核对令牌是否为原始 Token（不要带 `Bot ` 前缀），确认开发者中心已切换为 WebSocket 模式且未重置令牌 |
| 配置文件写入冲突 / `EEXIST` | 并发写入时请稍后重试；若因进程异常退出残留了 `Account.yaml.lock` 空目录，确认无其他进程写入后手动删除该目录 |

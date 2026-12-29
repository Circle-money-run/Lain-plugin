# Telegram 适配器

`Lain-plugin` 使用原生 Telegram Bot API（HTTP 长轮询 `getUpdates`）接入 Telegram（`e.adapter === 'Telegram'`），无需额外第三方 Telegram SDK 依赖，支持多账号、HTTP(S) 正向代理、API 反向代理、大图自动转原图文件及内联键盘按钮。

[准备工作](#准备工作) · [配置账号](#配置账号) · [正向代理与反向代理](#正向代理与反向代理) · [管理命令](#管理命令) · [排查问题](#排查问题)

## 准备工作

1. 在 Telegram 中打开 [@BotFather](https://t.me/BotFather)，发送 `/newbot` 创建机器人，取得 **Bot Token**（格式为 `<数字>:<密钥>`）。
2. 如需在群聊中接收非 `/` 开头的普通消息，在 `@BotFather` 中选择 `/mybots` -> 目标机器人 -> `Bot Settings` -> `Group Privacy` -> 选择 **Turn off**。

## 配置账号

可通过以下任一方式添加账号：

- **方式一（推荐）：主人私聊命令**  
  如所在网络无法直连 Telegram，先用 `#TG代理` / `#TG反代` 配好网络，再私聊机器人发送 `#TG设置`（按提示回复令牌）或单行 `#TG设置 <令牌>`。插件会**先验证连接成功，再写入本机配置**，无效令牌不会污染 `Account.yaml`。
- **方式二：编辑本机配置文件**  
  Telegram、KOOK、Discord 共用 **`plugins/Lain-plugin/config/config/Account.yaml`**（模板见 [config/defSet/Account.yaml](../config/defSet/Account.yaml)）。`bot` 数组支持直接写令牌字符串，也支持完整对象写法：

```yaml
Telegram:
  proxy: ""
  reverseProxy: ""
  bot:
    - "替换为Telegram机器人令牌"
  autoConnect: true
  sendButton: false
  image:
    width: 1280
    height: 1280
```

| 字段 | 说明 |
| --- | --- |
| `bot` | 账号数组，每项填写 Bot Token；首次上线后自动回填 `name` 与 `uin`（格式为 `tg_<BotID>`） |
| `autoConnect` | 默认 `true`。启动云崽时自动登录已配置账号；关闭后需手动执行 `#TG上线` |
| `sendButton` | 默认 `false`。开启后将按钮消息段转为 Telegram 内联键盘（`inline_keyboard`），并自动响应 `callback_query` |
| `proxy` | 可选 HTTP(S) 正向代理地址 |
| `reverseProxy` | 可选 Bot API 反向代理根地址，默认 `https://api.telegram.org` |
| `image.width` / `image.height` | 图片宽高阈值（默认 `1280 × 1280`）；超过任一阈值时自动改用 `sendDocument` 发送原图，避免被平台压缩糊图 |

> [!CAUTION]
> 请勿将 `Account.yaml` 提交到 Git，也不要在群聊、日志或截图中暴露 Bot Token。

## 正向代理与反向代理

### 正向代理（`proxy`）

```yaml
Telegram:
  proxy: "http://127.0.0.1:7890"
```

- 仅支持 `http://` 或 `https://` 且不带路径。
- 如代理需要账号密码（如 `http://user:pass@127.0.0.1:7890`），请仅在本机 `Account.yaml` 填写；锅巴面板不会回显也不允许覆盖含认证信息的代理地址。

### 反向代理（`reverseProxy`）

```yaml
Telegram:
  reverseProxy: "https://tg-api.example.com"
```

- 默认官方地址为 `https://api.telegram.org`。
- 支持自建 Bot API 反向代理或本地 Bot API Server，不支持在地址中携带用户名/密码、查询参数或片段。

> [!CAUTION]
> **仅使用自己控制或完全信任的代理 / 反向代理服务。** Telegram Bot API 请求路径中包含机器人令牌。

## 管理命令

以下命令均限 **主人** 使用；账号管理与网络配置命令**仅允许在主人私聊中执行**：

| 命令 | 作用域 | 说明 |
| --- | --- | --- |
| `#TG设置` / `#TG设置 <Token>`（兼容 `#TG添加`） | 主人私聊 | 校验并登录新账号，连接成功后写入 `Account.yaml`；不带参数进入引导上下文，发送「取消」退出 |
| `#TG删除 <序号>` | 主人私聊 | 按配置序号下线并移除对应账号，自动重排剩余序号 |
| `#TG账号` / `#TG状态列表` / `#TG列表` | 主人 | 查看所有已配置账号的序号、名称、UIN、在线状态及开关（群聊自动私聊发给主人，不回显令牌） |
| `#TG重连` / `#Lain重连TG` | 主人 | 仅启动新增或离线账号，跳过已在线账号（本机新增账号后即可热加载上线） |
| `#TG强制重连` / `#Lain强制重连TG` | 主人 | 断开并按最新代理与配置重连全部 Telegram 账号 |
| `#TG上线` / `#TG<序号>上线` | 主人 | 上线全部账号，或按配置顺序上线第 `<序号>` 个账号（如 `#TG1上线`） |
| `#TG下线` / `#TG<序号>下线` | 主人 | 下线全部账号或指定配置序号账号 |
| `#TG代理状态` | 主人私聊 | 查看当前启用的代理 / API 反代状态 |
| `#TG代理 <URL>` | 主人私聊 | 设置 HTTP(S) 正向代理；留空（`#TG代理`）清除正向代理 |
| `#TG反代 <URL>` | 主人私聊 | 设置 Bot API 反向代理；留空（`#TG反代`）清除反代 |
| `#TG[序号]开启/关闭/默认(自动连接\|按钮发送)` | 主人 | 省略序号修改全局；指定序号（如 `#TG1开启按钮发送`、`#TG1默认按钮发送`）覆盖单账号或恢复跟随全局 |

修改代理或反代后，发送 `#TG强制重连` 或重启云崽使其生效；全局开关与单账号覆盖均可在锅巴面板的 **Telegram 按账号配置** 中调整。

## 排查问题

| 常见现象 | 排查方式 |
| --- | --- |
| 获取机器人信息失败 / 连接超时 | 确认网络能够访问 `api.telegram.org`，或在 `Account.yaml` / 主人私聊中配置 `proxy` 或 `reverseProxy` 后执行 `#TG强制重连` |
| 轮询鉴权失败（401 / 404） | 检查 `token` 是否完整准确（`<数字>:<密钥>`），是否已在 BotFather 中撤销重置 |
| 群聊里收不到非 `/` 开头的指令 | 前往 `@BotFather` 关闭机器人的 **Group Privacy**，并将机器人移出群后重新邀请 |
| 发送长图被压缩模糊 | 在 `Account.yaml` 或锅巴面板适当调低 `Telegram.image.width` / `height` 阈值，使大图自动以文件形式发送 |

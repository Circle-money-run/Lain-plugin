# Discord 适配器

`Lain-plugin` 基于 `discord.js`（14.29.0）与 `@discordjs/ws`（1.2.3）接入 Discord，支持多账号管理、HTTP(S) 正向代理以及 REST / 网关 / CDN / 媒体反向代理。

[准备工作](#准备工作) · [配置账号](#配置账号) · [正向代理与反向代理](#正向代理与反向代理) · [管理命令](#管理命令) · [按钮发送说明](#按钮发送说明) · [排查问题](#排查问题)

## 准备工作

1. 前往 [Discord Developer Portal](https://discord.com/developers/applications) 创建应用并添加 Bot。
2. 在 Bot 页面开启 **Message Content Intent**（以及需要的 Server Members / Presence Intent），复制 Bot Token。
3. 通过 OAuth2 URL Generator 邀请机器人加入目标服务器。

## 配置账号

可通过以下任一方式添加账号：

- **方式一（推荐）：主人私聊命令**  
  先配置好可用网络/代理，再私聊机器人发送 `#DC设置`（按提示回复令牌）或单行 `#DC设置 <令牌>`。插件会**先验证连接成功，再写入本机配置**，无效令牌不会污染 `Account.yaml`。
- **方式二：编辑本机配置文件**  
  Discord、KOOK、Telegram 共用 **`plugins/Lain-plugin/config/config/Account.yaml`**（模板见 [config/defSet/Account.yaml](../config/defSet/Account.yaml)）。`bot` 数组支持直接写令牌字符串，也支持完整对象写法：

```yaml
Discord:
  proxy: ""
  reverseProxy: ""
  bot:
    - "替换为Discord机器人令牌"
  autoConnect: true
  sendButton: false
```

| 字段 | 说明 |
| --- | --- |
| `bot` | 账号数组，每项填写令牌；首次上线后自动回填 `name` 与 `uin`（格式为 `dc_<BotID>`） |
| `autoConnect` | 默认 `true`。启动云崽时自动登录已配置账号；关闭后需手动执行 `#DC上线` |
| `sendButton` | 默认 `false`。是否允许发送 Discord 按钮组件（详见[按钮发送说明](#按钮发送说明)） |
| `proxy` | 可选 HTTP(S) 正向代理地址，REST 与 WebSocket 网关共用 |
| `reverseProxy` | 可选反向代理地址（字符串仅替换 REST；映射可分别替换 `api`、`gateway`、`cdn`、`media`） |

## 正向代理与反向代理

### 正向代理（`proxy`）

填写 HTTP(S) 代理地址，例如 `http://127.0.0.1:7890`：

```yaml
Discord:
  proxy: "http://127.0.0.1:7890"
```

- 仅作用于 Discord 的 REST 请求与网关连接（含 resume 重连），不会影响其他适配器或外部下载器。
- 如代理需要用户名与密码认证（如 `http://user:pass@127.0.0.1:7890`），请**只在本机 `Account.yaml` 填写**；锅巴面板不会回显也不允许修改含认证信息的代理地址。

### 反向代理（`reverseProxy`）

支持两种写法：

1. **字符串写法**（仅替换 REST API，未以 `/api` 结尾时自动补 `/api`）：
   ```yaml
   Discord:
     reverseProxy: "https://dc.example.com"
   ```
2. **映射写法**（分别指定 `api`、`gateway`、`cdn`、`media`，未填写的项自动回退官方地址）：
   ```yaml
   Discord:
     proxy: ""
     reverseProxy:
       api: https://dc.example.com/api
       gateway: wss://dc.example.com/gateway
       cdn: https://dc.example.com/cdn
       media: https://dc.example.com/media
   ```

- `proxy` 与 `reverseProxy` 同时配置时，会经由正向代理访问反向代理地址。
- 在映射写法下执行 `#DC反代 <地址>` 只更新 `api` 字段；执行不带地址的 `#DC反代` 会清空全部反向代理配置。
- `gateway` 代理路由依赖当前锁定的 `@discordjs/ws`（1.2.3）分片策略；若手动升级过 `discord.js` 或 `@discordjs/ws`，需重新验证代理兼容性。

> [!CAUTION]
> **仅使用自己控制或完全信任的代理 / 反向代理服务。** REST 与 Gateway 通信均会携带机器人认证凭据。

## 管理命令

以下命令均限 **主人** 使用；账号管理与网络配置命令**仅允许在主人私聊中执行**：

| 命令 | 作用域 | 说明 |
| --- | --- | --- |
| `#DC设置` / `#DC设置 <Token>`（兼容 `#DC添加`） | 主人私聊 | 校验并登录新账号，连接成功后写入 `Account.yaml`；不带参数进入引导上下文，发送「取消」退出 |
| `#DC删除 <序号>` | 主人私聊 | 按配置序号下线并移除对应账号，自动重排剩余序号 |
| `#DC账号` / `#DC状态列表` / `#DC列表` | 主人 | 查看所有已配置账号的序号、名称、UIN、在线状态及开关（群聊自动私聊发给主人，不回显令牌） |
| `#DC重连` / `#Lain重连DC` | 主人 | 仅启动新增或离线账号，跳过已在线账号（本机新增账号后即可热加载上线） |
| `#DC强制重连` / `#Lain强制重连DC` | 主人 | 断开并按最新代理与配置重连全部 Discord 账号 |
| `#DC上线` / `#DC<序号>上线` | 主人 | 上线全部账号，或按配置顺序上线第 `<序号>` 个账号（如 `#DC1上线`） |
| `#DC下线` / `#DC<序号>下线` | 主人 | 下线全部账号，或按配置顺序下线第 `<序号>` 个账号 |
| `#DC代理状态` | 主人私聊 | 查看当前已启用的代理项（不回显敏感地址细节） |
| `#DC代理 <URL>` | 主人私聊 | 设置 HTTP(S) 正向代理；不带地址（`#DC代理`）则清除正向代理 |
| `#DC反代 <URL>` | 主人私聊 | 设置 REST 反向代理（自动补 `/api`）；不带地址（`#DC反代`）则清除全部反代配置 |
| `#DC[序号]开启/关闭/默认(自动连接\|按钮发送)` | 主人 | 省略序号修改全局；指定序号（如 `#DC1关闭自动连接`、`#DC1默认按钮发送`）覆盖单账号或恢复跟随全局 |

修改代理或反代后，发送 `#DC强制重连` 或重启云崽使其生效；全局开关与单账号覆盖均可在锅巴面板的 **Discord 按账号配置** 中调整。

## 按钮发送说明

开启 `sendButton` 后，若 Miao-Yunzai 宿主中的 `lib/plugins/loader.js` 将 `segment.button` 定义为空函数，需要按需调整为返回 `{ type: 'button', data }` 才能透传按钮结构。修改全局 `segment.button` 可能影响主框架其他账号的消息发送，请谨慎评估并在修改后重启。

## 排查问题

| 常见现象 | 排查方式 |
| --- | --- |
| 提示 `Discord 网络配置无效` | 检查 `proxy`（必须是 `http://` 或 `https://` 且不带路径）与 `reverseProxy` 各字段格式，确认 `reverseProxy` 不含用户名/密码 |
| `Discord Gateway SDK 版本不兼容` | 检查 `package.json` 及 `node_modules` 中的 `@discordjs/ws` 是否为 `1.2.3`，重新执行 `pnpm install --filter lain-plugin` |
| 连接超时或无法登录 | 确认所在网络环境能访问 Discord，或配置可用的 `proxy` / `reverseProxy` 后执行 `#DC强制重连` |
| 收不到频道文字消息 | 检查 Discord Developer Portal 中是否已开启 **Message Content Intent** |

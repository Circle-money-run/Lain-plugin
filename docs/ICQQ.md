# 独立 ICQQ 适配器

`Lain-plugin` 内置完全独立的 **ICQQ 适配器**（`e.adapter === 'ICQQ'`），参考 [Yunzai-02/ICQQ-Plugin](https://github.com/Yunzai-02/ICQQ-Plugin) 实现：

- **不复用 Miao-Yunzai 本体 `icqq`**：仅从 `plugins/Lain-plugin/node_modules/` 加载独立安装的 `@icqqjs/icqq`，严禁向上回退到宿主旧版 `icqq`。未安装独立包时自动跳过，不影响其他适配器运行。
- **独立数据与配置目录**：账号配置存于 `plugins/Lain-plugin/config/config/ICQQ.yaml`，设备与 Token 数据存于 `data/lain-icqq/<QQ号>`，不与本体 `data/icqq/` 互相覆盖。
- **支持 `qsign-device` + prelogin 与全局自定义协议**：支持 `plugins/Lain-plugin/data/device.json` 覆写协议版本、验证码站点自动轮询、掉线指数退避重连及 BanState 风控止损。

[安装独立依赖](#安装独立依赖) · [配置账号与签名](#配置账号与签名) · [全局自定义协议](#全局自定义协议) · [管理命令](#管理命令) · [排查问题](#排查问题)

## 安装独立依赖

### 1. 建议跳过主框架登录

在 Miao-Yunzai 根目录的 `config/config/bot.yaml` 中设置：

```yaml
skip_login: true
```

避免主框架与本适配器同时登录同一 QQ 号导致互顶。

### 2. 登录 GitHub Packages 并安装 `@icqqjs/icqq`

先在 [GitHub Tokens](https://github.com/settings/tokens/new) 生成勾选 `read:packages` 权限的 Token，然后登录 GitHub npm 源：

```sh
npm login --scope=@icqqjs --auth-type=legacy --registry=https://npm.pkg.github.com
```

在 **`plugins/Lain-plugin`** 目录独立安装（以下任选一种写法，加载器均支持）：

```sh
cd plugins/Lain-plugin
pnpm add @icqqjs/icqq
# 或者以 icqq 别名安装在插件目录内：
# pnpm add icqq@npm:@icqqjs/icqq
```

## 配置账号与签名

配置文件位于 **`plugins/Lain-plugin/config/config/ICQQ.yaml`**（参考模板：[config/defSet/ICQQ.yaml](../config/defSet/ICQQ.yaml)）：

```yaml
autoConnect: true
parallel_load: false
sign_api_addr: "https://sign.example.com/?key=YOUR_KEY"

verify:
  endpoint: "https://qverify.94278.top"
  mode: "key"
  key: "mqv_3b060aea5106228c1e4fd8fe40a752bb76c16c25b7f9a822"

bot: {}

reconnect:
  enable: true
  kickoff: true
  interval: 5
  max_interval: 300
  max_attempts: 0
  notify_interval: 10

accounts:
  - uin: "123456789"
    password: ""          # 留空使用扫码登录
    platform: 2           # 1-安卓手机 2-安卓平板 3-安卓手表 4-MacOS 5-iPad 6-aPad
    ver: ""               # 例如 "9.3.60"，留空用默认或 data/device.json 第一项
    sign_api_addr: ""     # 可选：单账号独立签名地址
```

`accounts` 也支持紧凑字符串写法：`"QQ号:密码(留空扫码):登录设备:版本号:独立签名地址"`。

### `qsign-device` 与传统签名

- 全局或独立签名地址默认按 **`qsign-device`** HTTP 接口处理（支持 `/device` 上报与 `prelogin`）。
- 如签名服务使用 ICQQ 原有签名接口，请在签名 URL 末尾附带参数 `?sign_type=icqq`（已有参数则用 `&sign_type=icqq`），重新登录生效。

> [!CAUTION]
> 请勿将 `ICQQ.yaml` 提交到 Git，也不要在群聊、日志或截图中暴露密码或带 `key` 的签名地址。

## 全局自定义协议

编辑 **`plugins/Lain-plugin/data/device.json`**，填写协议版本 JSON 数组，重启或强制重连后统一应用于所有安卓手机（1）和平板（2）账号（平板自动使用 `apad_subid`）。设为 `[]` 关闭自定义协议。

```json
[
  {
    "name": "A9.3.60.e79a986c",
    "version": "9.3.60.41075",
    "ver": "9.3.60",
    "subid": 537389183,
    "apad_subid": 537389222,
    "qua": "V1_AND_SQ_9.3.60_16070_YYB_D",
    "channel": "GuanWang",
    "sdkver": "6.0.0.2591",
    "buildtime": 1784552169,
    "ssover": 22,
    "fekit_ver": "8.609.1086"
  }
]
```

## 管理命令

使用独立 `#ICQQ` 前缀（不与 `#QQBot` 冲突），以下命令均限 **主人** 使用：

| 命令 | 作用域 | 说明 |
| --- | --- | --- |
| `#ICQQ设置` / `#ICQQ设置 <QQ:密码:设备:版本:独立签名>` | 主人私聊 | 校验并登录新账号，登录成功后写入 `ICQQ.yaml`；不带参数进入引导上下文，发送「取消」退出 |
| `#ICQQ删除 <QQ号或序号>` | 主人私聊 | 下线并从 `ICQQ.yaml` 移除对应账号 |
| `#ICQQ账号` / `#ICQQ状态列表` / `#ICQQ列表` | 主人 | 查看所有已配置账号的状态、设备、版本与自动连接设置（群聊自动转私聊，不回显密码） |
| `#ICQQ重连` / `#Lain重连ICQQ` | 主人 | 仅启动新增或离线账号，跳过已在线账号 |
| `#ICQQ强制重连` / `#Lain强制重连ICQQ` | 主人 | 断开并按最新签名/协议配置重连全部账号 |
| `#ICQQ上线 [QQ号或序号]` / `#ICQQ下线 [QQ号或序号]` | 主人 | 上线或下线全部或指定账号 |
| `#ICQQ签名 <地址>` | 主人私聊 | 设置全局签名地址（留空清除，发送 `#ICQQ强制重连` 或重启生效） |
| `#ICQQ白名单` / `#ICQQ更新白名单` / `#ICQQ刷新白名单` | 主人 | 从各在线账号签名地址拉取全量 `cmd_whitelist` 并立即更新 `bot.signCmd` |
| `#ICQQ验证 <QQ号> <内容>` | 主人 | 提交登录验证指令（如设备锁 `继续登录` / `短信` / `<短信验证码>`，或非 NT 滑块 `网页反代` / `网页` / `请求码` / `<ticket>`） |
| `#ICQQ[序号或QQ号]开启/关闭/默认自动连接` | 主人 | 省略目标修改全局；指定序号或 QQ 号覆盖单账号或恢复跟随全局 |

全局参数、重连策略与单账号设备/协议/自动连接开关也可在锅巴面板的 **独立 ICQQ** 分组中调整（不回显密码）。

## 排查问题

| 常见现象 | 排查方式 |
| --- | --- |
| 提示「未在 plugins/Lain-plugin 目录独立安装 @icqqjs/icqq」 | 本适配器严格不复用本体 `icqq`，请按上方[安装独立依赖](#安装独立依赖)在 `plugins/Lain-plugin` 目录内安装 `@icqqjs/icqq` |
| 提示账号已被主框架登录并跳过 | 在 Miao-Yunzai 的 `config/config/bot.yaml` 中设置 `skip_login: true` 后重启 |
| 扫码登录二维码在控制台看不到 | 适配器会同步将二维码图片保存到 `data/lain-icqq/<QQ号>/qrcode.png`，打开该文件扫码即可 |
| 触发 BanState（`-10300 ~ -10200`）自动停止重连 | 属于风控止损保护，请先解除账号限制再发送 `#ICQQ上线 <QQ号>` 手动登录 |

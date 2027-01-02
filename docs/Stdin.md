# 标准输入（控制台）适配器

标准输入适配器（`e.adapter === 'stdin'`）允许直接在前台终端输入指令与 Miao-Yunzai 交互，适合无聊天账号登录、本地调试或执行锅巴登录、设置主人等管理操作。

> [!WARNING]
> 标准输入发出的消息**默认具有主人权限（`isMaster: true`）**。请严格限制对运行终端和服务器的访问权限；在多人共享或无需终端交互的环境中建议关闭此适配器。

## 启用与配置

在 `plugins/Lain-plugin/config/config/Config-Adapter.yaml` 中配置 `Stdin` 节点（重启后生效）：

```yaml
Stdin:
  state: true        # true 开启，false 关闭
  name: "标准输入"    # 昵称（用于状态插件显示）
```

- **向后兼容**：若 `Config-Adapter.yaml` 未设置 `Stdin.state`，插件会兼容读取旧版 `Config-Server.yaml` 中的 `stdin` 字段。
- **命令修改**：主人可发送 `#铃音设置标准输入 开启` / `#铃音设置标准输入 关闭`（下次启动生效），或 `#铃音设置标准输入名称 <昵称>`（在线时即时更新昵称）。
- **锅巴面板**：也可在锅巴的「全局与标准输入」分组中修改。

## 使用方式

前台启动 Miao-Yunzai（例如 `node app.js`）并看到日志 `标准输入已开启` 后，直接在终端输入任意云崽指令并按回车即可，例如：

```text
#Lain帮助
#锅巴登录
#QQBot账号
```

- 每次输入会在分发前打印日志 `收到输入：...`。
- 支持文本回复、转发消息展开以及基础管理指令；按 `Ctrl+C`（`SIGINT`）可退出进程。

## 媒体输出与自定义头像

- **媒体保存路径**：终端无法直接渲染富媒体，适配器收到机器人发出的**图片、语音、视频或文件**时，会自动写入 Miao-Yunzai 根目录下的 **`./resources/stdin/imgs/`**，并在控制台日志中输出保存后的完整路径与文件大小。
- **临时链接**：图片、语音、视频保存后还会调用内置 `Bot.FileToUrl` 生成临时访问链接，在日志中以 `路径:`、`网址:` 两行输出；链接的有效期与最大访问次数由 `Config-Server.yaml` 的 `InvalidTime` / `FileMaxTimes` 控制（生成失败不影响本地保存）。
- **自定义状态头像**：在 **`plugins/Lain-plugin/resources/stdin/`** 目录下放置名为 **`avatar.jpg`** 的图片即可替换默认头像（默认使用同目录下的 `default_avatar.jpg`）。

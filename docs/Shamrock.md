# Shamrock 适配器

`Lain-plugin` 通过反向 WebSocket（路径 `/Shamrock`）接入 [OpenShamrock](https://github.com/whitechi73/OpenShamrock)（`e.adapter === 'shamrock'`）。

> [!NOTE]
> Shamrock 依赖 Root / LSPosed 环境且搭建与维护成本较高；如果追求更简便的接入体验，推荐优先考虑 [OneBot v11 / LLOneBot](OneBot.md) 或 [QQBot 官方机器人](QQBot.md)。

## 接入步骤

1. 按 [OpenShamrock 文档](https://whitechi73.github.io/OpenShamrock/guide/getting-started.html) 完成安装并登录 QQ。
2. 打开 Shamrock 设置，启用 **被动 WebSocket（反向 WebSocket）**，填写地址：
   ```text
   ws://127.0.0.1:2955/Shamrock
   ```
   - `127.0.0.1`：同机地址。如果 Miao-Yunzai 运行在另一台设备或云服务器上，请改为服务器 IP / 域名，并在 `plugins/Lain-plugin/config/config/Config-Server.yaml` 中将 `host` 改为 `0.0.0.0`（做好防火墙 / 访问控制）。
   - `:2955`：与 `Config-Server.yaml` 中的 `port` 保持一致（修改端口后重启云崽）。
   - `/Shamrock`：固定路径，区分大小写。
3. 彻底关闭 QQ 与 Shamrock 后，重新启动 Shamrock 和 QQ。
4. 启动 Miao-Yunzai，在控制台看到连接建立并加载资源即接入成功。

## 可选配置

在 `plugins/Lain-plugin/config/config/Config-Adapter.yaml` 的 `Shamrock` 节点中可配置以下项：

```yaml
Shamrock:
  baseUrl:           # Shamrock 主动 HTTP 地址（例如 http://127.0.0.1:5700），用于反向 WS 不支持的扩展操作
  token:             # HTTP 鉴权 Token，开放公网时强烈建议配置
  githubKey:         # GitHub Personal Access Token，用于查询与下载 Shamrock 最新测试版安装包
```

> [!WARNING]
> `token` 与 `githubKey` 属于敏感凭据，请直接在本机 `Config-Adapter.yaml` 中填写，不要在群聊发送或提交到 Git。

## 内置命令

| 命令 | 权限 | 说明 |
| --- | --- | --- |
| `#三叶草版本` / `#shamrock版本` / `#三叶草更新日志` | 所有人 | 查看当前连接的 Shamrock 版本、QQ 版本及上游更新进度 |
| `#三叶草安装包` / `#三叶草发布安装包` | 所有人 | 下载并发送最新 Release 安装包（30 分钟后自动清理本地缓存） |
| `#三叶草测试安装包` / `#shamrock测试apk` | 所有人 | 下载并发送最新 GitHub Actions 测试版安装包（需先配置 `Shamrock.githubKey`） |
| `#清理缓存` | 主人 | 调用 Shamrock 接口清理所有群聊与好友的消息缓存 |

## 能力支持

- [x] 收发文本、表情、@、图片、语音、视频、文件及戳一戳
- [x] 主动发送好友消息（`Bot[qq].pickUser(uid).sendMsg(...)`）与群消息（`Bot[qq].pickGroup(gid).sendMsg(...)`）
- [x] 撤回消息、合并转发、聊天记录
- [x] 群管理（禁言、踢人、改群名片、精华消息、群头衔、设置管理员、查看群荣誉/系统消息）
- [x] 进退群、撤回、禁言等通知事件与点赞
- [x] Cookie（`Bot[qq].cookies`）与 `bkn`（`Bot[qq].bkn`）
- [x] 天气、音乐、位置及分享卡片
- [ ] 临时会话主动发送（当前仅支持接收）
- [ ] OCR 与加群/加好友申请审批

如需配合椰奶插件使用，请使用 Shamrock 适配分支：[Zyy955/yenai-plugin](https://github.com/Zyy955/yenai-plugin)。

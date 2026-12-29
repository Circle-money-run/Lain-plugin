## [1.8.0](https://github.com/Circle-money-run/Lain-plugin/releases/tag/v1.8.0) (2026-12-29)

### 新功能与升级提示

- QQBot 支持原生 Markdown、交互按钮、小按钮、分级帮助菜单和官方素材，修复账号私聊发送。
- KOOK 改用原生 v3 API 和网关，支持多账号。Discord 支持正向代理、反向代理和断线重连。
- KOOK 与 Discord 共用 `Account.yaml`。旧账号配置不会自动迁移，升级后请手动设置。
- 修复 `#Lain版本` 遇到未发布日志时显示空白的问题，当前版本以插件 `package.json` 为准。

### QQBot 与 QQ 频道

- 修复账号添加、Markdown 类型与其他设置命令将 AppID 固定为 9 位的问题，按纯数字校验并完整保留 10 位等 AppID。补充添加命令、鉴权失败和密钥泄露后的处理说明。
- 将 `qq-official-bot` 迁移至 `@windtrace/qq-group-bot`。升级后在云崽根目录运行 `pnpm install --filter lain-plugin`，为每个启用的账号配置 AppID 和 AppSecret，再重启云崽。仅有旧静态 Token 的账号需要补填 `secret`。
- 按账号选择 WebSocket 或 Webhook。支持多账号共享回调、地址验证、签名和时间戳检查。按 AppID 合并并发连接，修复重复事件、强制重连与停止后的资源清理问题。
- 增加群成员管理、黑名单、入群申请审批、单聊输入状态与流式回复、互动按钮回执、图片素材和分享链接。修正引用回复、私聊撤回与 Markdown 发送失败后的回退。
- 增加频道身份组、子频道权限、表情回应、置顶及频道私信处理，补充论坛和审核通知。
- 更新[接入指南](./docs/QQBot.md)和[默认配置](./config/defSet/token.yaml)。可选的 QQ 图床字段为 `other.QQ`，默认留空。普通图片在关闭自动 Markdown 时可直接交给 SDK。

## [1.7.2](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-09-21)

### Fix
* [Adapter] ICQQ多开([b9565ff](https://gitee.com/lylnspace/Lain-plugin/commit/b9565ff290ab0140432ccd0c1fb513907b81b7b0))

## [1.6.6](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-08-27)

### Fix
* [QQBot] 支持手动重连QQBot,防止某些情况下自动重连失效,请使用#铃音重连QQBot([b9565ff](https://gitee.com/lylnspace/Lain-plugin/commit/b9565ff290ab0140432ccd0c1fb513907b81b7b0))
* [Other] HTTP服务GET/POST日志打印([b9565ff](https://gitee.com/lylnspace/Lain-plugin/commit/b9565ff290ab0140432ccd0c1fb513907b81b7b0))


## [1.6.4](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-08-27)

### Fix
* [OneBotV11] 修复群禁言报错，修复部分图片发送失败，：部分poke添加描述([b9565ff](https://gitee.com/lylnspace/Lain-plugin/commit/b9565ff290ab0140432ccd0c1fb513907b81b7b0))
* [Lagrange]  支持戳一戳([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [其余配置项] 支持图片渲染精度调节([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))

## [1.6.0](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-08-18)

### Fix
* [OneBotV11] ws地址新增OneBotV11,将不会移除原LLOneBot地址([b9565ff](https://gitee.com/lylnspace/Lain-plugin/commit/b9565ff290ab0140432ccd0c1fb513907b81b7b0))
* [stdin] 标准输入实时响应,优化输入日志显示 ([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [QQBot] fix this.checkDisable is not afunction ([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [kook] fix:text card([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))




## [1.5.5](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-07-19)

### Fix
* [stdin] 修改标准保持图片位置([5544032](https://gitee.com/lylnspace/Lain-plugin/commit/5544032197aca3916ddab6424394614b7f4339ec))
* [config] 重构配置文件 ([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [锅巴] 适配锅巴，可以通过锅巴修改配置文件([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))


## [1.5.4](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-07-09)

### Bug Fixes

* [Lagrange] 优化LagrangeCore([d44f864](https://gitee.com/lylnspace/Lain-plugin/commit/d44f864f6ea3c4ee983b0af2e39bf40630554530))
* [QQBot] 修改日志输出([e5252c5](https://gitee.com/lylnspace/Lain-plugin/commit/e5252c592169dae3edfe73b14ec4c9aeac0c89ec))
* [help] 重构铃音帮助图([3d42f15](https://gitee.com/lylnspace/Lain-plugin/commit/3d42f15501e687792b19b0275b4e94013f1e180f))
* [白名单] 去除无用的指令白名单by 无语望仓天([67c814b](https://gitee.com/lylnspace/Lain-plugin/commit/67c814b4b6b0d62bc836a10456c6b357c0dee1a0))
* [设置主人] 优化了删除主人，防止自己误删自己主人权限 ([51662a5](https://gitee.com/lylnspace/Lain-plugin/commit/51662a558524f0f6764a0f6b434623c321a3d286/))
* [stdin] 将标准输入返回的图片之类储存到./resources/stdin/imgs中([67c814b](https://gitee.com/lylnspace/Lain-plugin/commit/67c814b4b6b0d62bc836a10456c6b357c0dee1a0))


## [1.5.3](https://github.com/Zyy955/Lain-plugin/compare/1.4.4...1.4.5) (2023-12-29)
  

### Bug Fixes

* [QQBot] 适配QQBot私聊 ([eb4e57f](https://github.com/Zyy955/Lain-plugin/commit/eb4e57fb3d64d902904a00d8449435ab0beaf2f6))

## [1.5.2](https://github.com/Zyy955/Lain-plugin/compare/1.4.4...1.4.5) (2023-12-29)
  

### Bug Fixes

* [KOOK] #kook状态列表显示错误 ([eb4e57f](https://github.com/Zyy955/Lain-plugin/commit/eb4e57fb3d64d902904a00d8449435ab0beaf2f6))
* [Lain] #铃音版本显示错误 ([2cf89f0](https://github.com/Zyy955/Lain-plugin/commit/2cf89f0a69d55d745817b452aa09b47ef200ae29))
* [Help] 重构铃音帮助 ([2222f3d](https://github.com/Zyy955/Lain-plugin/commit/2222f3db68c7485f5e4976c536ac4d227cf8684a))
* [render] 修复错误 ([ae1ccec](https://github.com/Zyy955/Lain-plugin/commit/ae1ccec12e810684ac2b3d047119e915a703f2bf))
* common not defined ([49e524f](https://github.com/Zyy955/Lain-plugin/commit/49e524f19969e56c13fc6e7467da9ff62d4038d4))

## [1.4.5](https://github.com/Zyy955/Lain-plugin/compare/1.4.4...1.4.5) (2023-12-29)
  

### Bug Fixes

* [Shamrock] debug日志;群员信息api补全；没啥意义的callback ([eb4e57f](https://github.com/Zyy955/Lain-plugin/commit/eb4e57fb3d64d902904a00d8449435ab0beaf2f6))
* [Shamrock] field error ([2cf89f0](https://github.com/Zyy955/Lain-plugin/commit/2cf89f0a69d55d745817b452aa09b47ef200ae29))
* [Shamrock] group.shareMusic ([2222f3d](https://github.com/Zyy955/Lain-plugin/commit/2222f3db68c7485f5e4976c536ac4d227cf8684a))
* [Shamrock]调整加载逻辑 ([ae1ccec](https://github.com/Zyy955/Lain-plugin/commit/ae1ccec12e810684ac2b3d047119e915a703f2bf))
* [Shamrock]修改加载逻辑和支持事件动态加载 ([a04baa6](https://github.com/Zyy955/Lain-plugin/commit/a04baa6a0f3a86a8d10a69582132103f6cb89aa0))
* 修复shamrock测试apk受docs影响 ([61d541e](https://github.com/Zyy955/Lain-plugin/commit/61d541e48e356629c45f2b7a74aed951b568556a))
* common not defined ([49e524f](https://github.com/Zyy955/Lain-plugin/commit/49e524f19969e56c13fc6e7467da9ff62d4038d4))


### Features

* [Shamrock] group sign ([e1de6a9](https://github.com/Zyy955/Lain-plugin/commit/e1de6a9d1c7f5ae3065d4e66b9fe8cdef9d08f6a))

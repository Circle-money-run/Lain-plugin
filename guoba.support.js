import { createConfigInfo } from './lib/config/guoba.js'

export function supportGuoba () {
  return {
    pluginInfo: {
      name: '铃音插件',
      title: 'Lain-plugin',
      author: '@Lain. @lylnspace',
      authorLink: 'https://gitee.com/lylnspace',
      link: 'https://gitee.com/lylnspace/Lain-plugin',
      isV3: true,
      isV2: false,
      description: '主要为云崽提供QQBot、OneBotv11、独立ICQQ、KOOK、Discord、Telegram和标准输入等适配器功能',
      // 显示图标，此为个性化配置
      // 图标可在 https://icon-sets.iconify.design 这里进行搜索
      icon: 'svg-spinners:wind-toy',
      // 图标颜色，例：#FF0000 或 rgb(255, 0, 0)
      iconColor: '#6bb9dd',
      // 如果想要显示成图片，也可以填写图标路径（绝对路径）
      iconPath: process.cwd() + '/plugins/Lain-plugin/resources/icon.png'
    },
    configInfo: createConfigInfo()
  }
}

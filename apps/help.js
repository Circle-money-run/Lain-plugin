import _ from 'lodash'
import Render from '../model/render.js'
import Version from '../model/version.js'
import { helpCfg, helpList, style, mainGuide, categoryGuide, category, categoryRule } from '../model/help.js'
import { modeFor } from '../adapter/QQBot/markdown.js'

function nativeHelp(e) {
  return e.adapter === 'QQBot' && ['auto', 'raw'].includes(modeFor(e.bot?.config?.markdown || {}, null, e))
}

function replyMarkdown(e, content, fallbackText) {
  return e.reply({ type: 'markdown', markdownMode: 'raw', content, fallbackText })
}

export class help extends plugin {
  constructor() {
    super({
      name: '铃音帮助',
      priority: -50,
      rule: [
        {
          reg: /^#(Lain|铃音)版本$/i,
          fnc: 'version'
        },
        {
          reg: categoryRule,
          fnc: 'categoryHelp',
          permission: 'master'
        },
        {
          reg: /^#(Lain|铃音)帮助$/i,
          fnc: 'help'
        }
      ]
    })
  }

  async version(e) {
    let image
    try {
      image = await Render.render('help/version-info', {
        currentVersion: Version.version,
        changelogs: Version.changelogs.slice(0, 2),
        name: 'Lain',
        elem: 'cryo'
      }, { e, scale: 1.2 })
    } catch {
      console.warn('[Lain] 版本图片渲染失败')
    }
    return e.reply(image || `Lain 当前版本 ${Version.version}，版本图片暂时无法生成。`)
  }

  async categoryHelp(e) {
    const key = category(e.msg)
    if (!e.isMaster || !key) return false
    const page = categoryGuide(key)
    return nativeHelp(e) ? replyMarkdown(e, page.markdown, page.text) : e.reply(page.text)
  }

  async help(e) {
    const helpGroup = []
    _.forEach(helpList, (group) => {
      if (group.auth === 'master' && !e.isMaster) return
      _.forEach(group.list, (help) => {
        let icon = help.icon * 1
        if (!icon) {
          help.css = 'display:none'
        } else {
          let x = (icon - 1) % 10
          let y = (icon - x - 1) / 10
          help.css = `background-position:-${x * 50}px -${y * 50}px`
        }
      })

      helpGroup.push(group)
    })

    let image
    try {
      const themeData = await this.getThemeData(helpCfg, helpCfg)
      image = await Render.render('help/index', {
        helpCfg,
        helpGroup,
        ...themeData,
        element: 'default'
      }, { e, scale: 1.6 })
    } catch {
      console.warn('[Lain] 帮助图片渲染失败')
    }
    return e.reply(image || mainGuide(e.isMaster))
  }

  async getThemeData(diyStyle, sysStyle) {
    let helpConfig = _.extend({}, sysStyle, diyStyle)
    let colCount = Math.min(5, Math.max(parseInt(helpConfig?.colCount) || 3, 2))
    let colWidth = Math.min(500, Math.max(100, parseInt(helpConfig?.colWidth) || 265))
    let width = Math.min(2500, Math.max(800, colCount * colWidth + 30))
    let resPath = '{{_res_path}}/help/imgs/'
    let theme = {
      main: `${resPath}/main.png`,
      bg: `${resPath}/bg.jpg`,
      style
    }
    let themeStyle = theme.style || {}
    let ret = [`
        body{background-image:url(${theme.bg});width:${width}px;}
        .container{background-image:url(${theme.main});width:${width}px;}
        .help-table .td,.help-table .th{width:${100 / colCount}%}
        `]
    let css = function (sel, css, key, def, fn) {
      let val = getDef(themeStyle[key], diyStyle[key], sysStyle[key], def)
      if (fn) {
        val = fn(val)
      }
      ret.push(`${sel}{${css}:${val}}`)
    }
    css('.help-title,.help-group', 'color', 'fontColor', '#ceb78b')
    css('.help-title,.help-group', 'text-shadow', 'fontShadow', 'none')
    css('.help-desc', 'color', 'descColor', '#eee')
    css('.cont-box', 'background', 'contBgColor', 'rgba(43, 52, 61, 0.8)')
    css('.cont-box', 'backdrop-filter', 'contBgBlur', 3, (n) => diyStyle.bgBlur === false ? 'none' : `blur(${n}px)`)
    css('.help-group', 'background', 'headerBgColor', 'rgba(34, 41, 51, .4)')
    css('.help-table .tr:nth-child(odd)', 'background', 'rowBgColor1', 'rgba(34, 41, 51, .2)')
    css('.help-table .tr:nth-child(even)', 'background', 'rowBgColor2', 'rgba(34, 41, 51, .4)')
    return {
      style: `<style>${ret.join('\n')}</style>`,
      colCount
    }
  }
}

function getDef() {
  for (let idx in arguments) {
    if (!_.isUndefined(arguments[idx])) {
      return arguments[idx]
    }
  }
}

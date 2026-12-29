import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginRoot = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
const pluginNodeModules = path.join(pluginRoot, 'node_modules')
const candidates = ['@icqqjs/icqq', 'icqq']

let cached

function findStandalonePackage () {
  for (const name of candidates) {
    const pkgDir = path.join(pluginNodeModules, ...name.split('/'))
    const pkgJson = path.join(pkgDir, 'package.json')
    if (!fs.existsSync(pkgJson)) continue
    return { name, pkgDir, pkgJson }
  }
  return null
}

/**
 * 仅从 plugins/Lain-plugin/node_modules 加载独立安装的 @icqqjs/icqq，
 * 严禁向上回退复用 Miao-Yunzai 本体的 icqq。
 */
export async function loadStandaloneIcqq (fontId) {
  if (cached) return cached
  const found = findStandalonePackage()
  if (!found) return null

  const requireFromPlugin = createRequire(found.pkgJson)
  const pkg = requireFromPlugin(found.pkgJson)
  const entry = requireFromPlugin.resolve(found.pkgDir)
  const mod = await import(pathToFileURL(entry).href)
  const icqq = mod?.Client ? mod : (mod?.default?.Client ? mod.default : mod)

  if (fontId !== undefined) {
    try {
      const { rich } = new icqq.Converter(null, ' ', { nt: false })
      const reserver = rich[2]?.find(e => e?.[37]?.[19])
      if (reserver) reserver[37][19][15] = Number(fontId) || 0
    } catch {}
  }

  let log4js = null
  try {
    log4js = requireFromPlugin('log4js')
  } catch {}

  cached = {
    icqq,
    log4js,
    pkgName: pkg.name || found.name,
    version: pkg.version || 'unknown',
    pkgDir: found.pkgDir,
    isElemType: type => Boolean(icqq?.Converter?.prototype && Object.prototype.hasOwnProperty.call(icqq.Converter.prototype, type))
  }
  return cached
}

export function hasStandaloneIcqq () {
  return Boolean(findStandalonePackage())
}

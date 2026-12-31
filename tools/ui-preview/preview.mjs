#!/usr/bin/env node
// Draws a mod's desktop scenes as an HTML page, and as a PNG when a Chrome is installed.
//
//   node tools/ui-preview/preview.mjs <mod folder> <scenes module, relative to the mod> [--out <dir>] [--no-shot]
//
// The scenes module exports `SCENES`: `{ name, columns, build }[]`, where `build($, on)`
// resolves to a pane mounted on the desktop surface (what `$.ui.mount` gives). The trees
// come from `claude plugin test`, so they are the ones the engine validated; nothing of
// the mod is changed: it is copied to a temporary folder and a test is added there.

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { page } from './render.mjs'

const MARK = 'UI-PREVIEW '
const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]
const DEFAULT_ROWS = 40
const METRICS_MODULE = 'hooks/surface-metrics'

const fail = message => {
  console.error(message)
  process.exit(1)
}

const args = process.argv.slice(2)
const flag = name => {
  const index = args.indexOf(name)
  return index === -1 ? undefined : args[index + 1]
}
const [modArg, scenesArg] = args.filter((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--out')
if (modArg === undefined || scenesArg === undefined) fail('usage: preview.mjs <mod folder> <scenes module> [--out <dir>] [--no-shot]')

const mod = resolve(modArg)
const out = resolve(flag('--out') ?? join(dirname(fileURLToPath(import.meta.url)), 'out'))
const scenesImport = `./${basename(scenesArg).replace(/\.tsx?$/, '')}`

// The test the copy gets: it mounts each scene and prints its tree, and the measured table, as one line each.
const dumpTest = `import { test } from 'claude-code/testing'
import { SCENES } from '${scenesImport}'
import { SURFACE_METRICS } from '../${METRICS_MODULE}'

test('preview: the measured table', () => {
  console.log('${MARK}' + JSON.stringify({ metrics: SURFACE_METRICS.desktop }))
})

for (const scene of SCENES) {
  test('preview: ' + scene.name, async ($, on) => {
    const pane = await scene.build($, on)
    console.log('${MARK}' + JSON.stringify({ name: scene.name, columns: scene.columns, rows: scene.rows, tree: await pane.find({ type: 'Box' }) }))
  })
}
`

const work = mkdtempSync(join(tmpdir(), 'ui-preview-'))
const copy = join(work, basename(mod))
cpSync(mod, copy, { recursive: true, filter: source => !source.includes('node_modules') })
writeFileSync(join(copy, dirname(scenesArg), 'zz-preview-dump.test.ts'), dumpTest)

const run = spawnSync('claude', ['plugin', 'test', copy], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
rmSync(work, { recursive: true, force: true })
const lines = `${run.stdout}\n${run.stderr}`.split('\n').filter(line => line.startsWith(MARK))
const records = lines.map(line => JSON.parse(line.slice(MARK.length)))
const metrics = records.find(record => record.metrics !== undefined)?.metrics
const scenes = records.filter(record => record.tree !== undefined).map(scene => ({ rows: DEFAULT_ROWS, ...scene }))
if (metrics === undefined || scenes.length === 0) fail(`no scene was drawn; the test run said:\n${run.stdout}\n${run.stderr}`)

mkdirSync(out, { recursive: true })
const html = join(out, `${basename(mod)}.html`)
writeFileSync(html, page(scenes, metrics, `${basename(mod)}: desktop preview (${metrics.status})`))
console.log(`page: ${html}`)
console.log(`scenes: ${scenes.map(scene => scene.name).join(', ')}`)
console.log(`figures: ${metrics.status}, from ${metrics.source}`)

const chrome = args.includes('--no-shot') ? undefined : CHROMES.find(path => existsSync(path))
if (chrome === undefined) {
  console.log('no picture: no Chrome found, or --no-shot given; open the page in a browser instead')
} else {
  const png = join(out, `${basename(mod)}.png`)
  const height = 120 + scenes.length * (DEFAULT_ROWS * metrics.text.body[1] + 60)
  const width = 72 + 2 * Math.max(...scenes.map(scene => scene.columns)) * metrics.columnPx
  const shot = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--window-size=${width},${height}`, `--screenshot=${png}`, `file://${html}`], { encoding: 'utf8' })
  console.log(existsSync(png) ? `picture: ${png}` : `no picture: the browser said ${shot.stderr.trim().split('\n').at(-1)}`)
}

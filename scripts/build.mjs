import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { readTrace } from '../src/io.ts'
import { serialize } from '../src/report.ts'
import { defaultBudget } from '../src/model.ts'

await mkdir('dist', { recursive: true })
const demo = {
  a: { label: '逐项读写', lab: 'slow', analysis: readTrace('examples/slow.trace.json.gz') },
  b: { label: '批量读写', lab: 'fast', analysis: readTrace('examples/fast.trace.json.gz') },
  budget: defaultBudget,
  demo: true,
}
async function bundle(name, define = {}) {
  const r = await build({
    entryPoints: ['src/' + name],
    bundle: true,
    write: false,
    minify: true,
    charset: 'utf8',
    target: 'es2022',
    platform: 'browser',
    define,
    legalComments: 'none',
  })
  return r.outputFiles[0].text
}
const worker = await bundle('worker.ts')
const app = await bundle('app.ts', { WORKER_CODE: JSON.stringify(worker), DEMO: JSON.stringify(demo) })
const css = await bundle('style.css')
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; worker-src blob:; base-uri 'none'; form-action 'none'">
<title>FrameSift · 主线程性能分析</title>
<style>${css}</style></head>
<body><div id="app"></div><dialog id="modal"></dialog><div id="notice" role="status" hidden></div>
<script id="fs-data" type="application/json">${serialize(demo)}</script>
<script id="fs-code">${app.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
await writeFile('dist/FrameSift.html', html)
await build({
  entryPoints: ['src/cli.ts'],
  bundle: true,
  charset: 'utf8',
  platform: 'node',
  format: 'esm',
  target: 'node24',
  outfile: 'dist/framesift.mjs',
})
console.log('Built dist/FrameSift.html', Buffer.byteLength(html), 'bytes and dist/framesift.mjs')

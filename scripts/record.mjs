import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { launch } from './chrome.mjs'
import assert from 'node:assert/strict'

const count = Number(process.argv[2] || 5)
assert.ok(count >= 1 && count <= 20 && Number.isInteger(count))
await mkdir('artifacts', { recursive: true })
const browser = await launch()
async function record(mode, number) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN' })
  // A fresh profile and a static, intercepted origin keep captures self-contained.
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    if (url === 'https://framesift.test/' || url === 'https://framesift.test/gallery.js') {
      const js = url.endsWith('.js')
      await route.fulfill({
        status: 200,
        contentType: js ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
        body: await readFile(js ? 'lab/gallery.js' : 'lab/index.html'),
      })
    } else await route.abort()
  })
  await page.goto('https://framesift.test/', { waitUntil: 'load' })
  await page.waitForTimeout(140)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Tracing.start', {
    categories:
      '-*,toplevel,devtools.timeline,blink.user_timing,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack,v8.execute',
    transferMode: 'ReturnAsStream',
  })
  const result = await page.evaluate((m) => window.run(m), mode)
  const finished = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve))
  await cdp.send('Tracing.end')
  const { stream, dataLossOccurred } = await finished
  assert.ok(!dataLossOccurred)
  const buffers = []
  while (true) {
    const part = await cdp.send('IO.read', { handle: stream })
    buffers.push(Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8'))
    if (part.eof) break
  }
  await cdp.send('IO.close', { handle: stream })
  await page.close()
  const data = Buffer.concat(buffers)
  const file = 'artifacts/' + mode + '-' + number + '.trace.json.gz'
  await writeFile(file, gzipSync(data))
  console.log(
    file,
    'bytes',
    data.length,
    'durations',
    result.samples.map((x) => x.toFixed(1)).join('/'),
    'sum',
    result.checksum,
  )
  return { mode, number, file, ...result }
}
try {
  const results = []
  for (let i = 1; i <= count; i++) {
    for (const mode of i % 2 ? ['slow', 'fast'] : ['fast', 'slow']) results.push(await record(mode, i))
  }
  assert.equal(new Set(results.map((r) => r.checksum)).size, 1)
  await writeFile(
    'artifacts/recordings.json',
    JSON.stringify({ chrome: browser.version(), results }, null, 2),
  )
} finally {
  await browser.close()
}

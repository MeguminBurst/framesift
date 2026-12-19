import { launch } from '../scripts/chrome.mjs'
import { mkdir, readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'

await mkdir('artifacts', { recursive: true })
const browser = await launch()
const errors = []
const network = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, acceptDownloads: true })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) network.push(req.url())
  })
  page.setDefaultTimeout(5000)
  const find = (sel) => page.locator(sel)
  const click = async (name) =>
    find('[data-do="' + name + '"]')
      .first()
      .click()
  const capture = async (name) => {
    await page.waitForTimeout(200)
    await page.screenshot({ path: 'artifacts/' + name + '.png', fullPage: true })
  }
  async function save(format) {
    const [file] = await Promise.all([page.waitForEvent('download'), click('download:' + format)])
    const path = 'artifacts/browser.' + format
    await file.saveAs(path)
    return readFile(path, 'utf8')
  }
  try {
    await page.goto(pathToFileURL('dist/FrameSift.html').href)
    await find('.hot-row.chosen').waitFor()
    await capture('dashboard')
    assert.match(await find('.file-box').innerText(), /gallery.js:18/)
    await click('side:b')
    assert.match(await find('.file-box').innerText(), /gallery.js:29/)
    await click('swap')
    assert.match(await find('.budget-link').innerText(), /0\/3/)
    await click('swap')
    await find('#search').fill('Paint')
    assert.ok((await find('.rows button').count()) >= 2)
    await click('hot:Paint')
    await click('tab:tasks')
    await find('#long').check()
    assert.equal(await find('.rows button').count(), 3)
    await find('.rows button').first().click()
    await find('.inspector .text-link').click()
    await capture('task')
    await click('reset')
    const box = await find('canvas').boundingBox()
    await page.mouse.move(box.x + 30, box.y + 50)
    await page.mouse.down()
    await page.mouse.move(box.x + 360, box.y + 66)
    await page.mouse.up()
    assert.notEqual(await find('.zoom button').nth(1).innerText(), '1.0×')
    await click('reset')
    await click('tab:sites')
    assert.match(await find('.rows').innerText(), /resizeOne/)
    await click('tab:budget')
    await find('#b-longestMs').fill('10')
    await find('#limits button[type="submit"]').click()
    assert.match(await find('.budget-link').innerText(), /2\/3/)
    await click('defaults')
    console.log('PASS chart, brush, task details, sites, swap, budget gates')
    await click('import')
    await find('[data-file=a]').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{'),
    })
    await click('mode:one')
    await click('load')
    await find('#dialog-error:not([hidden])').waitFor()
    await click('mode:two')
    const raw = gunzipSync(await readFile('examples/slow.trace.json.gz'))
      .toString()
      .replaceAll('gallery.js', 'internal-filename.js')
      .replaceAll('resizeOne', 'secretFn')
    await find('[data-file=a]').setInputFiles({
      name: 'private-file.json',
      mimeType: 'application/json',
      buffer: Buffer.from(raw),
    })
    await find('[data-file=b]').setInputFiles('examples/fast.trace.json.gz')
    await click('load')
    await find('dialog').waitFor({ state: 'hidden' })
    assert.match(await find('.file-box').innerText(), /internal-filename.js/)
    await click('export')
    const doc = await save('html')
    assert.doesNotMatch(doc, /internal-filename|secretFn|private-file/)
    await page.goto(pathToFileURL('artifacts/browser.html').href)
    await find('.hot-row.chosen').waitFor()
    assert.match(await find('.file-box').innerText(), /隐藏/)
    await click('export')
    const json = JSON.parse(await save('json'))
    assert.equal(json.a.metrics.layouts, 680)
    assert.equal(json.b.metrics.layouts, 4)
    assert.ok(json.pass)
    console.log('PASS file Worker, invalid input, JSON + gzip, redacted HTML reopen and JSON export')
    await click('import')
    await click('mode:one')
    const record = (name) => ({
      name,
      ph: 'X',
      pid: 10,
      tid: 42,
      ts: 2,
      dur: 78000,
      args: {
        data: { url: 'https://example.invalid/test.js', functionName: '</script><b id="bad">test</b>' },
      },
    })
    await find('[data-file=a]').setInputFiles({
      name: 'single.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify([
          record('RunTask'),
          record('FunctionCall'),
          { ...record('RunTask'), tid: 43, dur: 20000 },
        ]),
      ),
    })
    await click('load')
    await find('dialog').waitFor({ state: 'hidden' })
    assert.equal(await find('#bad').count(), 0)
    await click('source:a')
    await find('#thread').selectOption('10:43')
    await click('thread:a')
    await find('dialog').waitFor({ state: 'hidden' })
    assert.match(await find('.metric').first().innerText(), /20\.0/)
    await click('demo')
    for (const width of [1280, 1024, 800, 390, 360]) {
      await page.setViewportSize({ width, height: 860 })
      await page.waitForTimeout(120)
      for (const tab of ['hot', 'tasks', 'sites', 'budget']) {
        await click('tab:' + tab)
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          'overflow ' + width + ' ' + tab,
        )
        if (tab === 'hot' && width === 390) await capture('mobile')
      }
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(network, [])
    console.log(
      'PASS single input, markup escaping, thread switch, responsive layouts, zero external requests',
    )
  } catch (e) {
    console.error(errors, (await find('body').innerText()).slice(-650))
    await capture('failure')
    throw e
  }
} finally {
  await browser.close()
}

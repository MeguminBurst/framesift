import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const slow = 'examples/slow.trace.json.gz',
  fast = 'examples/fast.trace.json.gz'
const dir = mkdtempSync(join(tmpdir(), 'framesift-cli-'))
function run(code, ...args) {
  const r = spawnSync(process.execPath, ['dist/framesift.mjs', ...args], {
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(r.status, code, r.stderr)
  return r.stdout
}
try {
  const file = join(dir, 'comparison.html')
  const output = JSON.parse(run(0, slow, fast, '--check', '--budget', 'examples/budget.json'))
  assert.equal(output.pass, true)
  assert.deepEqual(output.a.hotspots[0].sites, [])
  assert.equal(JSON.parse(run(2, fast, slow, '--check')).pass, false)
  assert.match(run(0, fast, '--format', 'md'), /FrameSift/)
  assert.match(run(0, slow, '--list-threads'), /1:1/)
  run(1, slow, '--thread-a', '3:4')
  run(1, 'missing.json')
  run(0, slow, '--out', file, '--format', 'html', '--sources')
  const contents = readFileSync(file, 'utf8')
  const data = JSON.parse(
    contents.match(/<script id="fs-data" type="application\/json">([\s\S]*?)<\/script>/)[1],
  )
  assert.equal(data.a.analysis.metrics.layouts, 680)
  assert.equal(data.b, undefined)
  run(1, slow, '--out', file)
  run(0, fast, '--out', file, '--force')
  console.log('PASS CLI budget exit 0, 1 and 2, thread selection, JSON, Markdown, HTML, overwrite behavior')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

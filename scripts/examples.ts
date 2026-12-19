import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { analyze } from '../src/trace.ts'
import { operations, schedulerNames, startMark, endMark } from '../src/model.ts'

const log = JSON.parse(readFileSync('artifacts/recordings.json', 'utf8'))
type Recording = { mode: string; number: number; file: string; checksum: number }
function raw(row: Recording) {
  return JSON.parse(gunzipSync(readFileSync(row.file)).toString())
}
const results = (log.results as Recording[]).map((row) => {
  const r = analyze(raw(row))
  assert.ok(r.marked)
  return { mode: row.mode, number: row.number, checksum: row.checksum, ...r.metrics }
})
mkdirSync('examples', { recursive: true })
for (const mode of ['slow', 'fast']) {
  const rows = results.filter((r) => r.mode === mode).sort((a, b) => a.longestMs - b.longestMs)
  const median = rows[Math.floor(rows.length / 2)]
  const row = log.results.find((x: Recording) => x.mode === mode && x.number === median.number)
  const trace = raw(row)
  const ref = analyze(trace)
  const events = trace.traceEvents.filter(
    (e: any) =>
      e.pid + ':' + e.tid === ref.thread &&
      ((e.ph === 'X' && (Object.hasOwn(operations, e.name) || schedulerNames.includes(e.name))) ||
        (e.ph === 'I' && [startMark, endMark].includes(e.name))),
  )
  const origin = events.reduce((t: number, e: any) => Math.min(t, e.ts), Infinity)
  const safeFrame = (f: any) => {
    assert.ok(!f.url || f.url === 'https://framesift.test/gallery.js')
    return {
      url: f.url || '',
      functionName: f.functionName || '',
      lineNumber: f.lineNumber ?? 0,
      columnNumber: f.columnNumber ?? 0,
    }
  }
  const safeEvents = events.map((e: any) => {
    const data = e.args?.beginData ?? e.args?.data
    const args = data?.stackTrace
      ? { beginData: { stackTrace: data.stackTrace.slice(0, 4).map(safeFrame) } }
      : data?.url
        ? { data: safeFrame(data) }
        : {}
    return { pid: 1, tid: 1, ts: e.ts - origin, ph: e.ph, name: e.name, dur: e.dur, args }
  })
  const sample = {
    traceEvents: [
      { name: 'thread_name', pid: 1, tid: 1, ph: 'M', ts: 0, args: { name: 'CrRendererMain' } },
      ...safeEvents,
    ],
  }
  const safe = analyze(sample)
  for (const k of ['metrics', 'tasks', 'totals', 'hot'] as const) assert.deepEqual(safe[k], ref[k])
  const file = 'examples/' + mode + '.trace.json.gz'
  writeFileSync(file, gzipSync(JSON.stringify(sample), { level: 9 }))
  console.log(file, 'median sample', median.number, safe.metrics)
}
writeFileSync('examples/measurements.json', JSON.stringify({ chrome: log.chrome, results }, null, 2) + '\n')

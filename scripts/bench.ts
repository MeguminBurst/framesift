import { analyze } from '../src/trace.ts'
import assert from 'node:assert/strict'

const n = 40000
const list = []
for (let i = 0; i < n; i++) {
  const base = { pid: 1, tid: 1, ph: 'X', ts: i * 1500 }
  list.push(
    { ...base, name: 'RunTask', dur: 1000 },
    { ...base, name: 'FunctionCall', dur: 900 },
    { ...base, name: 'Layout', ts: base.ts + 100, dur: 100 },
    { ...base, name: 'Paint', ts: base.ts + 300, dur: 500 },
    { ...base, name: 'UpdateLayoutTree', ts: base.ts + 750, dur: 20 },
  )
}
const json = JSON.stringify({ traceEvents: list })
const elapsed = []
for (let j = 0; j < 5; j++) {
  const start = performance.now()
  const result = analyze(JSON.parse(json))
  elapsed.push(Math.round(performance.now() - start))
  assert.equal(result.tasks.length, n)
  assert.equal(result.metrics.busyMs, n)
  assert.equal(result.metrics.layouts, n)
  assert.equal(result.metrics.layoutMs, n / 10)
}
console.log({
  events: list.length,
  bytes: Buffer.byteLength(json),
  tasks: n,
  parseAndAnalyzeMs: elapsed,
  medianMs: elapsed.slice().sort((a, b) => a - b)[2],
})

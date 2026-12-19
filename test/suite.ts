import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, parseText } from '../src/trace.ts'
import { readTrace } from '../src/io.ts'
import { taskTotals, budgetOf, evaluate, defaultBudget, maxEvents, type Pair } from '../src/model.ts'
import { buckets, hit, zoomed } from '../src/chart.ts'
import { summary, shareable, serialize, markdown } from '../src/report.ts'
const event = (name: string, ts: number, dur: number, tid = 1, ph = 'X') => ({
  name,
  ts,
  dur,
  tid,
  pid: 1,
  ph,
})
const task = (ts = 0, dur = 100000, tid = 1) => event('RunTask', ts, dur, tid)
const mark = (name: string, ts: number, tid = 1) => event('framesift:' + name, ts, 0, tid, 'I')
const renderer = (tid = 1) => ({ ...event('thread_name', 0, 0, tid, 'M'), args: { name: 'CrRendererMain' } })
const pair: Pair = {
  a: { label: 'A', analysis: readTrace('examples/slow.trace.json.gz') },
  b: { label: 'B', analysis: readTrace('examples/fast.trace.json.gz') },
  budget: defaultBudget,
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)

test('trace object, leading BOM and plain array yield identical analysis', () => {
  const list = [task()]
  assert.deepEqual(analyze(list), analyze(parseText('\uFEFF' + JSON.stringify({ traceEvents: list }))))
})
test('invalid, missing boundaries, unknown threads, and size limits fail clearly', () => {
  assert.throws(() => parseText('!'), /JSON/)
  assert.throws(() => analyze({ nodes: [] }), /traceEvents/)
  assert.throws(() => analyze([event('FunctionCall', 0, 200)]), /RunTask/)
  assert.throws(() => analyze([task()], '404'), /线程/)
  assert.throws(() => analyze(new Array(maxEvents + 1)), /70/)
})
test('strict long-task boundary and microsecond precision', () => {
  const r = analyze([task(0, 50000), task(80000, 50001)])
  assert.equal(r.metrics.longTasks, 1)
  assert.equal(r.metrics.blockedMs, 0.001)
  assert.equal(r.metrics.busyMs, 100.001)
  assert.equal(r.metrics.durationMs, 130.001)
})
test('one scheduler family prevents wrapper inflation and honors older aliases', () => {
  const alias = event('ThreadControllerImpl::RunTask', 0, 125000)
  assert.equal(analyze([alias, task(20, 100000)]).metrics.busyMs, 100)
  assert.equal(analyze([alias]).metrics.busyMs, 125)
})
test('overlapping tasks are unioned, neighboring tasks remain distinct', () => {
  const r = analyze([task(2000, 3000), task(0, 4000), task(5000, 100)])
  assert.equal(r.tasks.length, 2)
  assert.equal(r.metrics.busyMs, 5.1)
  assert.match(r.notes.join(''), /重叠/)
})
test('B/E stacks include unknown wrappers and stay thread-local', () => {
  const b = (name: string, t: number, tid = 1) => event(name, t, 0, tid, 'B'),
    e = (t: number, tid = 1) => event('', t, 0, tid, 'E')
  const r = analyze(
    [b('RunTask', 0), b('RunTask', 1, 2), b('Other', 3), b('Layout', 10), e(80), e(100), e(110), e(150, 2)],
    '1:1',
  )
  assert.equal(r.totals[1], 70)
  assert.equal(r.metrics.busyMs, 0.11)
  assert.equal(r.threads.length, 2)
})
test('last complete measured region clips scheduler tasks and keeps partial marker harmless', () => {
  const r = analyze([
    task(),
    mark('start', 0),
    mark('end', 50),
    mark('start', 1000),
    mark('end', 60000),
    mark('start', 61000),
    event('Layout', 500, 1000),
  ])
  assert.equal(r.duration, 59000)
  assert.equal(r.tasks[0].start, 0)
  assert.equal(r.metrics.layoutMs, 0.5)
  assert.equal(r.metrics.blockedMs, 9)
})
test('thread selection favors a marked lane, then a main thread, then busy time', () => {
  const list = [task(), task(5, 5000, 2), renderer(2)]
  assert.equal(analyze(list).thread, '1:2')
  assert.equal(analyze([...list, mark('start', 1), mark('end', 60)]).thread, '1:1')
  assert.equal(analyze(list, '1:1').metrics.busyMs, 100)
})
test('nested scripts, GC, layout and paint conserve duration without double counting', () => {
  const r = analyze([
    task(0, 100),
    event('TimerFire', 0, 100),
    event('FunctionCall', 5, 80),
    event('Layout', 10, 50),
    event('MinorGC', 12, 5),
    event('Paint', 70, 20),
  ])
  assert.deepEqual(r.totals, [30, 45, 0, 20, 5, 0, 0])
  assert.deepEqual(taskTotals(r.tasks[0]), r.totals)
  assert.equal(sum(r.hot.map((h) => h.self)), 100)
})
test('invalid timestamps and zero spans do not poison valid tasks', () => {
  const r = analyze([
    null,
    task(),
    task(-2, -50),
    task(4, 0),
    event('Layout', NaN, 4),
    event('__proto__', 10, 6),
  ])
  assert.equal(r.metrics.busyMs, 100)
  assert.equal(r.hot.length, 1)
  assert.match(r.notes.join(''), /无效/)
})
test('random crossing intervals agree with an independent per-microsecond oracle', () => {
  let seed = 182736
  const rand = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % limit
  }
  for (let k = 0; k < 140; k++) {
    const list = Array.from({ length: rand(40) + 1 }, () =>
      event(['TimerFire', 'Layout', 'UpdateLayoutTree', 'Paint'][rand(4)], rand(110) - 10, rand(60) + 1),
    )
    const sorted = list.slice().sort((a, b) => a.ts - b.ts || b.dur - a.dur)
    const oracle = [0, 0, 0, 0, 0, 0, 0]
    for (let t = 0; t < 100; t++) {
      const winner = sorted.filter((e) => e.ts <= t && t < e.ts + e.dur).at(-1)
      oracle[winner ? ['TimerFire', 'Layout', 'UpdateLayoutTree', 'Paint'].indexOf(winner.name) : 6]++
    }
    const r = analyze([task(0, 100), ...list])
    assert.deepEqual(r.totals, oracle)
    assert.equal(sum(taskTotals(r.tasks[0])), 100)
  }
})
test('chart time buckets conserve fractional occupancy and selected domain limits', () => {
  const r = analyze([task(0, 100), event('Layout', 11, 20), task(110, 40)])
  const totals = buckets(r.tasks, { lo: 5, hi: 125 }, 9)
  assert.ok(Math.abs((sum([...totals[1]]) * 120) / 9 - 20) < 1e-9)
  assert.ok(Math.abs((sum(totals.map((b) => sum([...b]))) * 120) / 9 - 110) < 1e-9)
  assert.equal(hit(r.tasks, 100), -1)
  assert.equal(hit(r.tasks, 110), 1)
  assert.deepEqual(zoomed({ lo: 200, hi: 1000 }, 1000, 4), { lo: 0, hi: 1000 })
})
test('source grouping strips path, query, and fragment; sharing removes imported identifiers', () => {
  const frame = {
    functionName: 'hiddenFunction',
    url: 'file:///Example/Private/rare.js?user=private#page',
    lineNumber: 9,
  }
  const r = analyze([
    task(),
    ...[0, 100].map((t) => ({ ...event('Layout', t, 10), args: { beginData: { stackTrace: [frame] } } })),
  ])
  const site = r.hot.find((x) => x.name === 'Layout')!.sites[0]
  assert.equal(site.calls, 2)
  assert.equal(site.file, 'rare.js')
  assert.equal(site.line, 9)
  const p: Pair = { a: { label: '</script><img>', analysis: r }, budget: defaultBudget }
  assert.doesNotMatch(serialize(p), /<\/script>|Private|user=/)
  assert.doesNotMatch(serialize(shareable(p, true)), /rare.js|hiddenFunction|img/)
  assert.equal(p.a.analysis.hot.find((x) => x.name === 'Layout')?.sites.length, 1)
})
test('budget equality passes; unknown, fractional count and empty rules are rejected', () => {
  const p = { ...pair, budget: { longestMs: pair.b!.analysis.metrics.longestMs } }
  assert.equal(evaluate(p)[0].pass, true)
  for (const bad of [null, [], {}, { longTasks: 0.05 }, { foo: 1 }, { blockedMs: -2 }])
    assert.throws(() => budgetOf(bad))
})
test('missing baseline fails delta gate, and rounded subtraction respects equality', () => {
  const a = { label: 'x', analysis: analyze([task(0, 100)]) },
    b = { label: 'y', analysis: analyze([task(0, 300)]) }
  const budget = { busyDeltaMs: 0.2 }
  assert.equal(evaluate({ a, budget })[0].pass, false)
  assert.equal(evaluate({ a, b, budget })[0].pass, true)
})
test('recorded, minimized examples retain real source evidence and reverse a failing budget', () => {
  const { a, b } = pair
  assert.equal(a.analysis.metrics.layouts, 680)
  assert.equal(b!.analysis.metrics.layouts, 4)
  assert.equal(a.analysis.hot.find((h) => h.name === 'Layout')?.sites[0].fn, 'resizeOne')
  assert.equal(summary(pair).pass, true)
  assert.equal(summary({ ...pair, a: b!, b: a }).pass, false)
  assert.ok(markdown(pair).includes('Layout'))
})

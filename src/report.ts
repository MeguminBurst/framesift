import { evaluate, budgetName, operations, type Pair, type Sample, type Analysis } from './model.ts'

export function differences(pair: Pair) {
  const a = pair.a.analysis.hot,
    b = pair.b?.analysis.hot ?? []
  const names = Array.from(new Set([...a, ...b].map((r) => r.name)))
  return names
    .map((name) => {
      const left = a.find((x) => x.name === name),
        right = b.find((x) => x.name === name)
      const before = left?.self ?? 0,
        after = right?.self ?? 0
      return { name, left, right, before, after, delta: after - before, category: operations[name][0] }
    })
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.before - a.before)
}
function cleaned(r: Analysis): Analysis {
  return { ...r, thread: '已隐藏', threads: [], hot: r.hot.map((h) => ({ ...h, sites: [] })) }
}
export function shareable(p: Pair, hide: boolean): Pair {
  if (!hide || p.demo) return p
  return {
    a: { label: '记录 A', analysis: cleaned(p.a.analysis) },
    b: p.b ? { label: '记录 B', analysis: cleaned(p.b.analysis) } : undefined,
    budget: p.budget,
    hidden: true,
  }
}
export function serialize(p: Pair) {
  return JSON.stringify(p).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')
}
function overview(s: Sample) {
  const r = s.analysis
  return {
    label: s.label,
    thread: r.thread,
    marked: r.marked,
    notes: r.notes,
    taskCount: r.tasks.length,
    metrics: r.metrics,
    hotspots: r.hot.map((h) => ({
      event: h.name,
      calls: h.calls,
      selfMs: h.self / 1000,
      sourceCount: h.withStack,
      sites: h.sites.map((x) => ({
        file: x.file,
        fn: x.fn,
        line: x.line,
        column: x.column,
        selfMs: x.self / 1000,
        calls: x.calls,
      })),
    })),
  }
}
export function summary(p: Pair) {
  const checks = evaluate(p)
  return {
    schema: 'framesift/1',
    a: overview(p.a),
    b: p.b ? overview(p.b) : undefined,
    changes: p.b ? differences(p).map((d) => ({ event: d.name, deltaMs: d.delta / 1000 })) : undefined,
    checks,
    pass: checks.every((c) => c.pass),
  }
}
export function markdown(p: Pair) {
  const { checks, pass } = summary(p)
  const samples = p.b ? [p.a, p.b] : [p.a]
  const lines = [
    '# FrameSift · 主线程分析',
    '',
    '| 记录 | 时长 ms | 忙碌 ms | 最长任务 ms | 长任务数 | 超额阻塞 ms | 布局次数 |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ]
  for (const [i, s] of samples.entries()) {
    const m = s.analysis.metrics
    lines.push(
      `| ${i ? 'B' : 'A'} | ${m.durationMs} | ${m.busyMs} | ${m.longestMs} | ${m.longTasks} | ${m.blockedMs} | ${m.layouts} |`,
    )
  }
  lines.push('', '## ' + (p.b ? '自耗时变化最大的事件' : '自耗时最高的事件'), '')
  for (const d of differences(p).slice(0, 8))
    lines.push(
      '- ' +
        d.name +
        ' · ' +
        (d.before / 1000).toFixed(3) +
        ' ms' +
        (p.b ? ' → ' + (d.after / 1000).toFixed(3) + ' ms' : ''),
    )
  lines.push('', '## 预算' + (pass ? '通过' : '未通过'), '')
  for (const c of checks)
    lines.push(
      '- ' +
        (c.pass ? '✓' : '×') +
        ' ' +
        budgetName(c.key) +
        '　' +
        (c.actual ?? '缺少对照') +
        ' / ' +
        c.limit +
        (['longTasks', 'layouts'].includes(c.key) ? ' 次' : ' ms'),
    )
  lines.push('', '超额阻塞为每个任务中超过 50 ms 部分之和。时间以选中线程的任务窗口为准。')
  for (const [i, s] of samples.entries())
    for (const note of s.analysis.notes) lines.push('- ' + (i ? 'B' : 'A') + ' · ' + note)
  return lines.join('\n') + '\n'
}

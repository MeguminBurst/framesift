import {
  blankTotals,
  check,
  operations,
  schedulerNames,
  LONG,
  startMark,
  endMark,
  maxBytes,
  maxTasks,
  maxEvents,
  type Analysis,
  type Hot,
  type Task,
  type Thread,
  type Site,
} from './model.ts'

type Frame = { url?: unknown; functionName?: unknown; lineNumber?: unknown; columnNumber?: unknown }
type Data = Frame & { stackTrace?: unknown }
type Raw = {
  name: string
  ts: number
  dur: number
  ph: string
  pid: number
  tid: number
  args?: { name?: unknown; data?: Data; beginData?: Data }
}
type Interval = { lo: number; hi: number }
type Span = Interval & { name: string; site?: Site; row?: Accumulator; location?: Site }
type Accumulator = { hot: Hot; map: Map<string, Site>; max: number; local: number; index: number }
type Lane = {
  id: string
  main: boolean
  boundaries: Interval[][]
  spans: Span[]
  marks: { t: number; start: boolean }[]
  unmatched: number
}
type Prepared = { lane: Lane; window: Interval; tasks: Interval[]; info: Thread; merged: number }

function location(e: Raw): Site | undefined {
  const data = e.args?.beginData ?? e.args?.data
  const stack = data?.stackTrace
  const frames: Frame[] = Array.isArray(stack) ? stack.slice(0, 4) : data ? [data] : []
  for (const f of frames) {
    if (!f || typeof f !== 'object') continue
    const raw = typeof f.url === 'string' ? f.url : ''
    const file = /^(data|blob|javascript):/i.test(raw)
      ? ''
      : (raw.split(/[?#]/, 1)[0].split(/[\\/]/).at(-1)?.slice(-90) ?? '')
    const fn =
      typeof f.functionName === 'string'
        ? f.functionName.replace(/[\u0000-\u001f\u202a-\u202e]/g, '').slice(0, 80)
        : ''
    if (!file && !fn) continue
    const num = (x: unknown) => (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : 0)
    return { file, fn, line: num(f.lineNumber), column: num(f.columnNumber), self: 0, calls: 0, example: 0 }
  }
}
const order = (a: Interval, b: Interval) => a.lo - b.lo || b.hi - a.hi
function prepare(lane: Lane): Prepared | undefined {
  // Scheduler aliases often wrap each other. Take one canonical family.
  const candidate = lane.boundaries.find((list) => list.length)
  if (!candidate) return
  candidate.sort(order)
  let start: number | undefined, region: Interval | undefined
  for (const m of lane.marks.sort((a, b) => a.t - b.t)) {
    if (m.start) start = m.t
    else if (start !== undefined && m.t > start) {
      region = { lo: start, hi: m.t }
      start = undefined
    }
  }
  const tasks: Interval[] = []
  let merged = 0
  for (const item of candidate) {
    const lo = region ? Math.max(region.lo, item.lo) : item.lo
    const hi = region ? Math.min(region.hi, item.hi) : item.hi
    if (hi <= lo) continue
    const prev = tasks.at(-1)
    if (prev && lo < prev.hi) {
      prev.hi = Math.max(prev.hi, hi)
      merged++
    } else tasks.push({ lo, hi })
  }
  if (!tasks.length) return
  const window = region ?? { lo: tasks[0].lo, hi: tasks.at(-1)!.hi }
  const info: Thread = {
    id: lane.id,
    main: lane.main,
    busy: tasks.reduce((n, t) => n + t.hi - t.lo, 0),
    count: tasks.length,
    marked: !!region,
  }
  return { lane, window, info, tasks, merged }
}

export function parseText(text: string): unknown {
  check(text.length <= maxBytes, '记录解压后超过 128 MiB')
  let value
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('JSON 格式无效，请导入完整的 Chrome 性能记录')
  }
  return value
}
export function analyze(input: unknown, threadId?: string): Analysis {
  const list = Array.isArray(input) ? input : (input as { traceEvents?: unknown })?.traceEvents
  check(Array.isArray(list), '需要 traceEvents 数组或 Chrome Trace Event 数组')
  check(list.length <= maxEvents, '事件超过 70 万，请缩短录制时间')
  const lanes = new Map<string, Lane>()
  const pending = new Map<string, Raw[]>()
  let malformed = 0
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      malformed++
      continue
    }
    let e = raw as Raw
    if (!['M', 'X', 'B', 'E', 'I', 'i', 'R'].includes(e.ph)) continue
    if (!Number.isSafeInteger(e.pid) || !Number.isSafeInteger(e.tid)) {
      malformed++
      continue
    }
    const id = e.pid + ':' + e.tid
    if (!lanes.has(id)) {
      check(lanes.size < 4096, '记录包含过多线程，请缩短录制时间')
      lanes.set(id, {
        id,
        main: false,
        boundaries: schedulerNames.map(() => []),
        marks: [],
        spans: [],
        unmatched: 0,
      })
    }
    const lane = lanes.get(id)!
    if (e.ph === 'M') {
      if (e.name === 'thread_name' && e.args?.name === 'CrRendererMain') lane.main = true
      continue
    }
    if (!Number.isFinite(e.ts) || Math.abs(e.ts) > Number.MAX_SAFE_INTEGER / 2) {
      malformed++
      continue
    }
    if (e.ph === 'I' || e.ph === 'i' || e.ph === 'R') {
      if (e.name === startMark || e.name === endMark)
        lane.marks.push({ t: Math.round(e.ts), start: e.name === startMark })
      continue
    }
    if (e.ph === 'B') {
      if (!pending.has(id)) pending.set(id, [])
      pending.get(id)!.push(e)
      continue
    }
    if (e.ph === 'E') {
      // Keep unrecognized begin records on the same stack as recognized ones.
      const first = pending.get(id)?.pop()
      if (!first) {
        lane.unmatched++
        continue
      }
      e = {
        name: first.name,
        args: first.args,
        pid: first.pid,
        tid: first.tid,
        ts: first.ts,
        dur: e.ts - first.ts,
        ph: 'X',
      }
    }
    if (
      typeof e.name !== 'string' ||
      !Number.isFinite(e.dur) ||
      e.dur < 0 ||
      e.dur > Number.MAX_SAFE_INTEGER / 2
    ) {
      malformed++
      continue
    }
    const lo = Math.round(e.ts),
      hi = Math.round(e.ts + e.dur)
    if (hi <= lo) continue
    const rank = schedulerNames.indexOf(e.name)
    if (rank >= 0) lane.boundaries[rank].push({ lo, hi })
    else if (Object.hasOwn(operations, e.name)) lane.spans.push({ lo, hi, name: e.name, site: location(e) })
  }
  const candidates = [...lanes.values()].map(prepare).filter((p): p is Prepared => !!p)
  candidates.sort(
    (a, b) =>
      Number(b.info.marked) - Number(a.info.marked) ||
      Number(b.info.main) - Number(a.info.main) ||
      b.info.busy - a.info.busy ||
      a.info.id.localeCompare(b.info.id),
  )
  check(
    candidates.length,
    '未找到有效的 RunTask。请在 Chrome DevTools 的 Performance 面板录制并导出，CPU Profile 或 HAR 无法计算任务边界。',
  )
  const target = threadId ? candidates.find((c) => c.info.id === threadId) : candidates[0]
  check(target, '没有匹配的线程 ID，请确认 pid:tid')
  const { lane, window, info, merged } = target
  check(target.tasks.length <= maxTasks, '任务超过 8 万个，请截取较短的一段记录')
  const notes: string[] = []
  if (!lane.main) notes.push('当前线程没有 CrRendererMain 标识，结论只适用于该线程。')
  if (!threadId && candidates.filter((c) => c.info.main).length > 1)
    notes.push('记录含多个渲染主线程，已优先选取带完整标记或忙碌时间较长的线程。')
  if (merged) notes.push('合并了 ' + merged + ' 个相互重叠的任务区间。')
  if (malformed) notes.push('忽略了 ' + malformed + ' 个格式或时间无效的事件。')
  if (lane.unmatched || pending.get(lane.id)?.length) notes.push('存在不成对的 B/E 事件，已忽略未闭合部分。')
  if (lane.marks.length && !info.marked) notes.push('没有完整的 FrameSift 标记对，按任务范围分析。')

  const spans = lane.spans.sort(order)
  const totals = blankTotals()
  const rows = new Map<string, Accumulator>()
  const tasks: Task[] = []
  const stack: Span[] = []
  let i = 0,
    longest = 0,
    longTasks = 0,
    blocked = 0
  function accumulator(name: string) {
    let r = rows.get(name)
    if (!r) {
      r = {
        hot: { name, category: operations[name][0], calls: 0, self: 0, sites: [], withStack: 0, example: 0 },
        map: new Map(),
        max: 0,
        local: 0,
        index: -1,
      }
      rows.set(name, r)
    }
    return r
  }
  // Process each boundary once. Later starts take precedence; an earlier span
  // resumes after a child ends, including when input intervals cross.
  for (const { lo, hi } of target.tasks) {
    const idx = tasks.length,
      duration = hi - lo
    const task: Task = {
      start: lo - window.lo,
      duration,
      cuts: [],
      main: 'RunTask',
      title: 'RunTask',
      layouts: 0,
    }
    let cursor = lo,
      winner = 0,
      entry = 0
    const root = accumulator('RunTask')
    root.hot.calls++
    while (cursor < hi) {
      while (i < spans.length && spans[i].lo <= cursor) {
        const s = spans[i++]
        if (s.hi <= cursor) continue
        const r = accumulator(s.name)
        s.row = r
        r.hot.calls++
        if (s.name === 'Layout') task.layouts++
        if (s.site) {
          const key = JSON.stringify([s.site.file, s.site.fn, s.site.line, s.site.column])
          let site = r.map.get(key)
          if (!site) {
            site = s.site
            site.example = idx
            r.map.set(key, site)
          }
          site.calls++
          r.hot.withStack++
          s.location = site
        }
        if (
          !['RunMicrotasks', 'V8.Execute'].includes(s.name) &&
          operations[s.name][0] === 0 &&
          s.hi - s.lo > entry
        ) {
          task.title = s.name
          entry = s.hi - s.lo
        }
        stack.push(s)
      }
      while (stack.length && stack.at(-1)!.hi <= cursor) stack.pop()
      const active = stack.at(-1)
      const stop = Math.min(hi, active?.hi ?? Infinity, spans[i]?.lo ?? Infinity)
      const us = stop - cursor
      const r = active?.row ?? root
      const cat = r.hot.category
      totals[cat] += us
      r.hot.self += us
      if (r.index !== idx) {
        r.index = idx
        r.local = 0
      }
      r.local += us
      if (r.local > r.max) {
        r.max = r.local
        r.hot.example = idx
      }
      if (r.local > winner) {
        winner = r.local
        task.main = r.hot.name
      }
      if (active?.location) active.location.self += us
      if (task.cuts.at(-1) === cat) task.cuts[task.cuts.length - 2] = stop - lo
      else task.cuts.push(stop - lo, cat)
      cursor = stop
    }
    longest = Math.max(longest, duration)
    if (duration > LONG) {
      longTasks++
      blocked += duration - LONG
    }
    tasks.push(task)
  }
  const hot = [...rows.values()]
    .map((r) => {
      r.hot.sites = [...r.map.values()].sort((a, b) => b.self - a.self || b.calls - a.calls).slice(0, 8)
      return r.hot
    })
    .sort((a, b) => b.self - a.self || b.calls - a.calls)
  const duration = window.hi - window.lo
  const metrics = {
    busyMs: info.busy / 1000,
    blockedMs: blocked / 1000,
    longestMs: longest / 1000,
    longTasks,
    layouts: rows.get('Layout')?.hot.calls ?? 0,
    layoutMs: totals[1] / 1000,
    durationMs: duration / 1000,
  }
  return {
    duration,
    thread: lane.id,
    marked: info.marked,
    threads: candidates.map((c) => c.info),
    notes,
    inputEvents: list.length,
    tasks,
    hot,
    totals,
    metrics,
  }
}

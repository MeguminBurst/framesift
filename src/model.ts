export const categories = [
  { name: '脚本', color: '#f7b343' },
  { name: '布局', color: '#a394ff' },
  { name: '样式', color: '#ed8daf' },
  { name: '绘制', color: '#41c7a5' },
  { name: '垃圾回收', color: '#ff805b' },
  { name: '解析', color: '#64b9fe' },
  { name: '其他', color: '#91a2b6' },
] as const

export const operations: Record<string, [number, string]> = {
  FunctionCall: [0, '函数调用'],
  EvaluateScript: [0, '执行脚本'],
  CompileScript: [0, '编译脚本'],
  EventDispatch: [0, '事件分发'],
  TimerFire: [0, '定时器回调'],
  FireAnimationFrame: [0, '动画帧回调'],
  FireIdleCallback: [0, '空闲回调'],
  RunMicrotasks: [0, '微任务'],
  'V8.Execute': [0, '执行脚本'],
  'v8.compile': [0, '编译脚本'],
  BackgroundDeserialize: [0, '脚本反序列化'],
  Layout: [1, '布局计算'],
  UpdateLayoutTree: [2, '更新样式树'],
  RecalculateStyles: [2, '样式重算'],
  PrePaint: [3, '绘制准备'],
  Paint: [3, '绘制'],
  PaintImage: [3, '图像绘制'],
  Layerize: [3, '图层划分'],
  CompositeLayers: [3, '图层合成'],
  UpdateLayer: [3, '更新图层'],
  Commit: [3, '提交图层'],
  DecodeImage: [3, '解码图像'],
  'Decode Image': [3, '解码图像'],
  RasterTask: [3, '栅格化'],
  MinorGC: [4, '小型 GC'],
  MajorGC: [4, '大型 GC'],
  GCEvent: [4, '垃圾回收'],
  'V8.GCScavenger': [4, '新生代 GC'],
  'V8.GCCompactor': [4, '压缩式 GC'],
  ParseHTML: [5, '解析 HTML'],
  ParseAuthorStyleSheet: [5, '解析 CSS'],
  'Parse Stylesheet': [5, '解析 CSS'],
  RunTask: [6, '未分类任务时间'],
}
export const schedulerNames = [
  'RunTask',
  'ThreadControllerImpl::RunTask',
  'TaskQueueManager::ProcessTaskFromWorkQueue',
]
export const startMark = 'framesift:start',
  endMark = 'framesift:end'
export const LONG = 50_000
export const maxBytes = 128 * 1024 * 1024
export const maxEvents = 700_000
export const maxTasks = 80_000

// All stored durations use integer microseconds. A cut is a pair consisting
// of a task-relative end time and a category index. Adjacent equal colors coalesce.
export type Task = {
  start: number
  duration: number
  cuts: number[]
  title: string
  main: string
  layouts: number
}
export type Site = {
  file: string
  fn: string
  line: number
  column: number
  calls: number
  self: number
  example: number
}
export type Hot = {
  name: string
  category: number
  self: number
  calls: number
  withStack: number
  sites: Site[]
  example: number
}
export type Thread = { id: string; main: boolean; busy: number; count: number; marked: boolean }
export type Metrics = {
  busyMs: number
  blockedMs: number
  longestMs: number
  longTasks: number
  layouts: number
  layoutMs: number
  durationMs: number
}
export type Analysis = {
  duration: number
  thread: string
  marked: boolean
  threads: Thread[]
  notes: string[]
  inputEvents: number
  tasks: Task[]
  hot: Hot[]
  totals: number[]
  metrics: Metrics
}
export type Sample = { label: string; analysis: Analysis; lab?: 'slow' | 'fast' }
export type Pair = { a: Sample; b?: Sample; budget: Budget; demo?: boolean; hidden?: boolean }
export type Budget = Partial<Record<keyof Metrics | 'busyDeltaMs' | 'blockedDeltaMs', number>>

export function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}
export const blankTotals = () => categories.map(() => 0 as number)
export function taskTotals(task: Task) {
  let t = 0
  const totals = blankTotals()
  for (let i = 0; i < task.cuts.length; i += 2) {
    totals[task.cuts[i + 1]] += task.cuts[i] - t
    t = task.cuts[i]
  }
  return totals
}
export function budgetName(key: string) {
  const names: Record<string, string> = {
    busyMs: '主线程忙碌',
    blockedMs: '超额阻塞',
    longestMs: '最长任务',
    longTasks: '长任务数',
    layouts: '布局次数',
    layoutMs: '布局自耗时',
    durationMs: '记录时长',
    busyDeltaMs: '忙碌增量',
    blockedDeltaMs: '阻塞增量',
  }
  return names[key] ?? key
}
export const budgetKeys = [
  'longestMs',
  'blockedMs',
  'longTasks',
  'busyMs',
  'layouts',
  'layoutMs',
  'durationMs',
  'busyDeltaMs',
  'blockedDeltaMs',
] as const
export const defaultBudget: Budget = { longestMs: 50, blockedMs: 100, layouts: 80 }
export function budgetOf(value: unknown): Budget {
  check(
    value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length,
    '预算至少需要一条规则',
  )
  for (const [k, v] of Object.entries(value)) {
    check((budgetKeys as readonly string[]).includes(k), '未知预算项 ' + k)
    check(
      typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 86400000,
      '预算须为 0 至 86400000 之间的数值',
    )
    if (k === 'longTasks' || k === 'layouts') check(Number.isInteger(v), '次数必须是整数')
  }
  return value as Budget
}
export function evaluate(pair: Pair) {
  const a = pair.a.analysis.metrics,
    b = pair.b?.analysis.metrics
  const budget = budgetOf(pair.budget)
  return budgetKeys
    .filter((k) => budget[k] !== undefined)
    .map((k) => {
      const limit = budget[k]!
      const val =
        k === 'busyDeltaMs'
          ? b
            ? b.busyMs - a.busyMs
            : null
          : k === 'blockedDeltaMs'
            ? b
              ? b.blockedMs - a.blockedMs
              : null
            : (b ?? a)[k]
      const actual = val === null ? null : Math.round(val * 1000) / 1000
      return { key: k, limit, actual, pass: actual !== null && actual <= limit }
    })
}

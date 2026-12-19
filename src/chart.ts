import { categories, LONG, type Task, type Sample, type Pair } from './model.ts'
export type Side = 'a' | 'b'
export type Range = { lo: number; hi: number }
export type Selection = { side: Side; index: number }
const color = '#a7b2c0'
const clamp = (n: number, l: number, r: number) => Math.min(r, Math.max(l, n))
export function domain(p: Pair) {
  return Math.max(p.a.analysis.duration, p.b?.analysis.duration ?? 0)
}
export function zoomed(range: Range, length: number, factor: number, focal = 0.5) {
  const span = range.hi - range.lo
  const target = clamp(span * factor, Math.min(500, length), length)
  const lo = clamp(range.lo + (span - target) * focal, 0, length - target)
  return { lo, hi: lo + target }
}
// Each column is a time bucket. Account for partial occupancy at either edge
// so a tiny slice never paints an entire column as busy.
export function buckets(tasks: Task[], view: Range, count: number) {
  const output = categories.map(() => new Float64Array(count))
  const k = count / (view.hi - view.lo)
  for (const t of tasks) {
    if (t.start >= view.hi) break
    if (t.start + t.duration <= view.lo) continue
    let start = t.start
    for (let i = 0; i < t.cuts.length; i += 2) {
      const end = t.start + t.cuts[i],
        band = t.cuts[i + 1]
      const from = Math.max(0, (start - view.lo) * k),
        to = Math.min(count, (end - view.lo) * k)
      for (let x = Math.floor(from); x < to; x++) output[band][x] += Math.min(to, x + 1) - Math.max(from, x)
      start = end
    }
  }
  return output
}
export function hit(tasks: Task[], t: number) {
  let left = 0,
    right = tasks.length - 1
  while (left <= right) {
    const mid = (left + right) >> 1,
      s = tasks[mid]
    if (t < s.start) right = mid - 1
    else if (t >= s.start + s.duration) left = mid + 1
    else return mid
  }
  return -1
}
export function draw(canvas: HTMLCanvasElement, p: Pair, range: Range, selection?: Selection) {
  const width = Math.floor(canvas.clientWidth),
    height = Math.floor(canvas.clientHeight)
  if (!width || !height) return
  const ratio = Math.min(3, window.devicePixelRatio || 1)
  canvas.width = width * ratio
  canvas.height = height * ratio
  const g = canvas.getContext('2d')!
  g.scale(ratio, ratio)
  const span = range.hi - range.lo,
    right = width - 1
  const x = (t: number) => ((t - range.lo) * right) / span
  const lines = Math.max(2, Math.min(9, Math.floor(width / 108)))
  const step = span / lines
  const magnitude = 10 ** Math.floor(Math.log10(step))
  const unit = [1, 2, 2.5, 5, 10].map((n) => n * magnitude).find((n) => n >= step) ?? step
  const top = 25,
    h = (height - top) / (p.b ? 2 : 1)
  g.font = '11px Consolas, monospace'
  for (let t = Math.ceil(range.lo / unit) * unit; t <= range.hi; t += unit) {
    const tx = Math.round(x(t)) + 0.5
    g.strokeStyle = '#36404f'
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(tx, top)
    g.lineTo(tx, height)
    g.stroke()
    g.fillStyle = color
    const label =
      span >= 10000000 ? (t / 1e6).toFixed(1) + ' s' : Number((t / 1000).toFixed(unit < 1000 ? 3 : 2)) + ' ms'
    if (tx + g.measureText(label).width < width) g.fillText(label, tx + 2, 14)
  }
  function lane(s: Sample, side: Side, offset: number) {
    const y = top + offset * h,
      bottom = y + h - 7,
      area = h - 33,
      tasks = s.analysis.tasks
    g.fillStyle = '#2f3949'
    g.fillRect(0, bottom, width, 1)
    const end = Math.max(0, x(s.analysis.duration))
    if (end < width - 5) {
      g.fillStyle = '#ffffff04'
      g.fillRect(end, y, width - end, h - 7)
      g.setLineDash([2, 4])
      g.strokeStyle = '#718095'
      g.beginPath()
      g.moveTo(end, y + 7)
      g.lineTo(end, bottom)
      g.stroke()
      g.setLineDash([])
      if (width - end > 76) {
        g.fillStyle = '#8292a3'
        g.fillText('记录结束', end + 9, y + h * 0.58)
      }
    }
    const n = Math.max(4, Math.floor(right / 2))
    const samples = buckets(tasks, range, n)
    const w = right / n
    for (let i = 0; i < n; i++) {
      let cursor = bottom
      for (const band of [1, 2, 0, 3, 5, 4, 6]) {
        const amount = samples[band][i] * area
        if (amount < 0.05) continue
        g.fillStyle = categories[band].color
        cursor -= amount
        const a = Math.round(i * w),
          b = Math.round((i + 1) * w)
        g.fillRect(a, cursor, b - a, amount + 0.15)
      }
    }
    let prev = -50
    for (const t of tasks) {
      if (t.duration <= LONG || t.start + t.duration <= range.lo || t.start >= range.hi) continue
      const a = clamp(x(t.start), 0, right),
        b = clamp(x(t.start + t.duration), 0, right)
      g.fillStyle = '#ffb566'
      g.fillRect(a, y + 17, Math.max(1, b - a - 1), 2)
      const label = (t.duration / 1000).toFixed(1) + ' ms'
      if (b - a > 46 && a > prev) {
        g.font = '11px Consolas, monospace'
        g.fillText(label, a + 1, y + 12)
        prev = a + g.measureText(label).width + 6
      }
    }
    if (selection?.side === side) {
      const task = tasks[selection.index]
      if (!task) return
      const a = x(task.start),
        b = x(task.start + task.duration)
      g.fillStyle = '#ffffff20'
      g.fillRect(a, y + 20, b - a, h - 25)
      g.strokeStyle = '#ffffff'
      g.lineWidth = 1.5
      g.strokeRect(a + 0.5, y + 20, Math.max(b - a - 1, 2), h - 25)
    }
  }
  lane(p.a, 'a', 0)
  if (p.b) lane(p.b, 'b', 1)
}

export function bindChart(
  canvas: HTMLCanvasElement,
  p: Pair,
  range: Range,
  selected: Selection | undefined,
  onRange: (r: Range) => void,
  onTask: (s: Selection) => void,
) {
  const box = canvas.parentElement!,
    tip = box.querySelector<HTMLElement>('.chart-tip')!,
    cursor = box.querySelector<HTMLElement>('.cursor')!,
    mask = box.querySelector<HTMLElement>('.mask')!
  const paint = () => draw(canvas, p, range, selected)
  const observer = new ResizeObserver(paint)
  observer.observe(canvas)
  paint()
  let drag: number | undefined
  const pos = (e: PointerEvent | WheelEvent) =>
    clamp((e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth, 0, 1)
  const time = (x: number) => range.lo + x * (range.hi - range.lo)
  function point(e: PointerEvent) {
    const side: Side =
      p.b && e.clientY - canvas.getBoundingClientRect().top >= 25 + (canvas.clientHeight - 25) / 2 ? 'b' : 'a'
    const index = hit(p[side]!.analysis.tasks, time(pos(e)))
    return { side, index }
  }
  function reset() {
    tip.hidden = true
    cursor.hidden = true
    mask.hidden = true
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    drag = pos(e)
    reset()
  }
  canvas.onpointermove = (e) => {
    const n = pos(e)
    if (drag !== undefined) {
      mask.hidden = false
      mask.style.left = Math.min(drag, n) * 100 + '%'
      mask.style.width = Math.abs(n - drag) * 100 + '%'
      return
    }
    const { side, index } = point(e)
    const t = p[side]!.analysis.tasks[index]
    cursor.hidden = false
    cursor.style.left = n * 100 + '%'
    tip.hidden = false
    tip.textContent =
      side.toUpperCase() +
      ' · ' +
      (time(n) / 1000).toFixed(1) +
      ' ms' +
      (t ? '   ' + t.main + ' · ' + (t.duration / 1000).toFixed(2) + ' ms' : '   无任务')
    tip.style.left =
      clamp(n * canvas.clientWidth + 14, 0, Math.max(0, canvas.clientWidth - tip.offsetWidth)) + 'px'
    tip.style.top = side === 'a' && p.b ? '67%' : '8%'
  }
  canvas.onpointerleave = () => {
    if (drag === undefined) reset()
  }
  canvas.onpointercancel = () => {
    drag = undefined
    reset()
  }
  canvas.onpointerup = (e) => {
    if (drag === undefined) return
    reset()
    const a = drag,
      b = pos(e)
    drag = undefined
    if (Math.abs(b - a) * canvas.clientWidth > 5) {
      const lo = time(Math.min(a, b)),
        hi = time(Math.max(a, b))
      if (hi - lo >= 100) onRange({ lo, hi })
    } else {
      const selection = point(e)
      if (selection.index >= 0) onTask(selection)
    }
  }
  canvas.onwheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    onRange(zoomed(range, domain(p), e.deltaY > 0 ? 1.6 : 0.64, pos(e)))
  }
  return () => observer.disconnect()
}

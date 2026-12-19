import {
  budgetKeys,
  budgetName,
  defaultBudget,
  evaluate,
  categories,
  operations,
  taskTotals,
  LONG,
  type Pair,
  type Metrics,
  type Hot,
  type Site,
  type Sample,
} from './model.ts'
import { differences } from './report.ts'
import { domain, type Range, type Selection, type Side } from './chart.ts'

export type Tab = 'hot' | 'tasks' | 'sites' | 'budget'
export interface State {
  pair: Pair
  range: Range
  tab: Tab
  op: string
  side: Side
  task?: Selection
  longOnly: boolean
  page: number
  query: string
  sort: 'delta' | 'a' | 'b'
}
export const esc = (s: unknown) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const paths: Record<string, string> = {
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M3 10h18',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  down: 'm6 9 6 6 6-6',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  help: 'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 2.8c-1 .4-1 1-1 2M12 17h.01',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  check: 'm5 12 4 4 10-10',
  zoomIn: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5M7.5 10.5h6M10.5 7.5v6',
  zoomOut: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5M7.5 10.5h6',
  reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  code: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  layers: 'M3 7l9-4 9 4-9 5-9-5M3 12l9 5 9-5M3 17l9 5 9-5',
  timer: 'M9 2h6M12 13l3-4M20 13a8 8 0 1 1-16 0 8 8 0 1 1 16 0M18 7l2-2',
  signal: 'M4 20V9m5 11V4m6 16v-6m5 6V7',
  close: 'M6 6l12 12M6 18 18 6',
  chevron: 'm9 6 6 6-6 6',
  lock: 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1M8 10V7a4 4 0 0 1 8 0v3m-4 4v2',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v5m0 12v5M1 12h5m12 0h5M12 12h.01',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
}
export const ic = (name: string) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
const logo = `<svg width="33" height="33" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#182237"/><path fill="#b5a8ff" d="M6 10h24l-3 5H6z"/><path fill="#78ebc6" d="M6 18h19l-3 5H6z"/><path fill="#ffb961" d="M6 26h14l-3 4H6z"/></svg>`
export const format = (n: number, d = 1) =>
  n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
export const ms = (us: number) => (us > 0 && us < 100 ? '&lt;0.1 ms' : format(us / 1000) + ' ms')
const sign = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '')
const unit = (key: string) => (key === 'layouts' || key === 'longTasks' ? '次' : 'ms')
export const chip = (side: Side) => `<span class="letter ${side}">${side.toUpperCase()}</span>`
const categoryDot = (cat: number) => `<i class="dot" style="background:${categories[cat].color}"></i>`
function delta(v: number, text: string) {
  return `<span class="delta ${v < 0 ? 'good' : v > 0 ? 'bad' : 'idle'}">${text}</span>`
}
function metric(s: State, key: keyof Metrics, label: string, icon: string) {
  const { a, b } = s.pair
  const prev = a.analysis.metrics[key],
    now = b?.analysis.metrics[key] ?? prev
  const places = unit(key) === 'ms' ? 1 : 0
  const relative = prev === 0 ? '' : format((Math.abs(now - prev) / prev) * 100, 1) + '%'
  const change = prev === now ? '持平' : relative ? (now > prev ? '↑ ' : '↓ ') + relative : '新增'
  const before = b
    ? `<div class="before">${chip('a')} ${format(prev, places)} ${unit(key)} ${ic('arrow')} ${chip('b')} ${format(now, places)} ${unit(key)}</div>`
    : ''
  return `<div class="metric"><div class="metric-title">${ic(icon)}${label}</div><div class="numbers"><strong>${format(now, places)}</strong><small>${unit(key)}</small>${b ? delta(now - prev, change) : ''}</div>${before}</div>`
}
function summaryNote(s: State) {
  const { a, b } = s.pair
  const x = a.analysis,
    y = b?.analysis
  if (!y)
    return `记录包含 ${x.tasks.length} 个任务，主线程在所选窗口内忙碌了 ${format((x.metrics.busyMs / x.metrics.durationMs) * 100)}%。`
  const biggest = differences(s.pair)[0]
  if (!biggest || !biggest.delta) return '两次记录中已识别事件的自耗时一致。'
  return `变化最大的事件是 <b>${biggest.name}</b>，自耗时${biggest.delta < 0 ? '减少' : '增加'} <b>${ms(Math.abs(biggest.delta))}</b>。`
}
function track(s: State, side: Side) {
  const sample = s.pair[side]!
  return `<button class="track-name" data-do="source:${side}" title="${esc(sample.label)} · 线程选择与记录信息"><span>${chip(side)}<b>${esc(sample.label)}</b></span><small>${ms(sample.analysis.duration)}<span> · ${sample.analysis.tasks.length} 个任务</span></small></button>`
}
export function frame(s: State) {
  const { a, b, demo } = s.pair
  const checks = evaluate(s.pair),
    pass = checks.filter((c) => c.pass).length
  const width = domain(s.pair)
  const msgs = [...a.analysis.notes, ...(b?.analysis.notes ?? [])]
  const zone = [s.range.lo, s.range.hi]
  const zoom = width / (zone[1] - zone[0])
  return `<header class="top"><div class="wrap bar"><div class="brand">${logo}<b>FrameSift</b><small>0.1.0</small></div>
   <div class="actions"><button data-do="help" class="bare help">${ic('help')}<span>使用说明</span></button><button data-do="import">${ic('folder')}导入记录</button><button data-do="export" class="primary">${ic('export')}导出报告</button></div></div></header>
  <main class="wrap">
   <div class="headline"><div><div class="inline wrapline"><h1>主线程${b ? '对比' : '分析'}</h1>${demo ? '<span class="pill">内置实测</span>' : ''}${s.pair.hidden ? '<span class="pill">已隐藏来源</span>' : ''}</div>
   <p>${summaryNote(s)}${msgs.length ? '<button class="text-link" data-do="notes">查看解析提示</button>' : ''}</p></div>
   <div class="actions">${b ? `<button class="swap" data-do="swap" title="交换基准和对照">${ic('swap')}交换 A / B</button>` : ''}
   <button data-do="tab:budget" class="budget-link ${pass === checks.length ? 'ok' : 'warn'}">${ic('target')}预算检查 <b>${pass}/${checks.length}</b>${ic('chevron')}</button></div></div>
   <section class="stats panel" aria-label="${b ? '记录 B 的指标，对照记录 A' : '记录 A 的指标'}">${metric(s, 'busyMs', '主线程忙碌', 'activity')}${metric(s, 'longestMs', '最长任务', 'timer')}${metric(s, 'longTasks', '长任务数', 'signal')}${metric(s, 'blockedMs', '超额阻塞', 'layers')}</section>
   <section class="timeline panel">
    <div class="chart-head"><div class="inline"><h2>主线程时间轴</h2><span class="marker">${a.analysis.marked && (!b || b.analysis.marked) ? '标记区间' : '相对起点'}</span></div>
    <div class="actions"><small>拖选放大 · 点击任务查看详情</small><div class="zoom"><button data-do="out" title="缩小" ${zoom <= 1 ? 'disabled' : ''}>${ic('zoomOut')}</button>
    <button data-do="reset" title="恢复全览">${format(zoom, zoom > 9 ? 0 : 1)}×</button><button data-do="in" title="放大">${ic('zoomIn')}</button></div></div></div>
    <div class="plot ${b ? '' : 'single'}"><div class="track-list">${track(s, 'a')}${b ? track(s, 'b') : ''}</div>
    <div class="canvas-shell"><canvas id="chart" aria-label="按时间和类别堆叠主线程忙碌占比。下方可切换到任务明细。" role="img"></canvas>
      <span class="chart-tip" hidden></span><span class="cursor" hidden></span><span class="mask" hidden></span>
    </div></div>
    <div class="legend">${categories.map((c, i) => `<span>${categoryDot(i)}${c.name}</span>`).join('')}<span class="long-key"><i></i>长任务 &gt; 50 ms</span>
    <button class="bare" data-do="reset" ${zoom <= 1 ? 'hidden' : ''}>${ic('reset')}全览</button></div>
   </section>
   <div id="lower"></div>
   <footer><span>${ic('lock')}文件仅在本机解析</span><span>时间单位为毫秒 · 自耗时扣除已识别的子事件</span><button data-do="demo" class="text-link">加载内置案例</button></footer>
  </main>`
}
function location(site: Site) {
  return (
    (site.file || '匿名脚本') + (site.line ? ':' + site.line + (site.column ? ':' + site.column : '') : '')
  )
}
function evidence(s: State, row: Hot, side: Side) {
  const sample = s.pair[side]!,
    site = row.sites[0],
    category = row.category
  const title = site ? esc(location(site)) : s.pair.hidden ? '已隐藏文件与函数' : '没有直接调用位置'
  const info = site
    ? `<b>${esc(site.fn || '匿名函数')}</b><small>${format(site.calls, 0)} 次 · ${ms(site.self)}</small>`
    : '<small>可在录制时启用 JavaScript 调用栈</small>'
  let tip = [
    '先检查耗时较长的脚本回调，尝试将独立计算拆成更小的任务。',
    '检查尺寸、位置读取之前的 DOM 写入。集中写入后再读取几何信息，重新录制以验证效果。',
    '检查连续样式修改及频繁读取计算样式的代码，确认是否可以合并。',
    '检查大面积重绘、阴影和图片解码，尝试缩小失效区域。',
    '结合内存分配记录检查短寿命对象的创建位置。',
    '检查大段 HTML 或 CSS 的解析成本。',
    '这一部分缺少可识别的子事件，请对照原始性能记录。',
  ][category]
  if (s.pair.hidden) tip = '此报告只保留聚合信息。可在本机重新导入原始文件查看调用位置。'
  return `<div class="evidence">
  <div class="line"><h3>${ic('code')}调用线索</h3>${chip(side)}</div>
  <div class="file-box"><code>${title}</code><div class="line">${info}</div></div>
  ${site && sample.lab === 'slow' && site.file === 'gallery.js' && site.line === 18 ? `<div class="snippet"><div><i>17</i>card.style.width = <em>…</em></div><div><i>18</i>const width = <em>card.offsetWidth</em></div></div>` : ''}
  <p>${tip}</p>
  <button data-do="task:${side}:${row.example}" class="text-link">定位该事件自耗时最高的任务 ${ic('arrow')}</button>
  </div>`
}
function tabs(s: State) {
  return `<nav class="tabs">${(
    [
      ['hot', '耗时排行'],
      ['tasks', '任务明细'],
      ['sites', '调用位置'],
      ['budget', '性能预算'],
    ] as const
  )
    .map(
      ([k, label]) => `<button data-do="tab:${k}" class="${s.tab === k ? 'active' : ''}">${label}</button>`,
    )
    .join('')}</nav>`
}
function toggleSide(s: State) {
  return s.pair.b
    ? `<div class="toggle">${(['a', 'b'] as const).map((k) => `<button data-do="side:${k}" class="${s.side === k ? 'on' : ''}">${k.toUpperCase()}</button>`).join('')}</div>`
    : ''
}
function hot(s: State) {
  const all = differences(s.pair),
    dual = !!s.pair.b
  const scale = Math.max(...all.flatMap((d) => [d.before, d.after]), 1)
  if (s.sort !== 'delta') all.sort((a, b) => (s.sort === 'a' ? b.before - a.before : b.after - a.after))
  const filtered = all.filter((x) =>
    (x.name + operations[x.name][1]).toLowerCase().includes(s.query.toLowerCase()),
  )
  const cur = all.find((d) => d.name === s.op) ?? all[0]
  const dominant = cur.before >= cur.after && cur.left ? 'a' : 'b'
  const side = s.side === 'b' && cur.right ? 'b' : s.side === 'a' && cur.left ? 'a' : dominant
  const row = (side === 'a' ? cur.left : cur.right)!
  const value = (n: number) => (n === 0 ? '—' : format(n / 1000, 1))
  const rows = filtered
    .map(
      (d) => `<button class="hot-row ${s.op === d.name ? 'chosen' : ''}" data-do="hot:${d.name}">
    <span class="op">${categoryDot(d.category)}<span>${d.name}</span></span>
    <span class="twobars"><i style="width:${(d.before / scale) * 100}%"></i>${dual ? `<i style="width:${(d.after / scale) * 100}%"></i>` : ''}</span>
    <span>${value(d.before)}</span>
    ${dual ? `<span>${value(d.after)}</span><span class="${d.delta > 0 ? 'red' : d.delta < 0 ? 'green' : ''}">${sign(d.delta)}${format(Math.abs(d.delta) / 1000)}</span>` : `<span>${format(d.left!.calls, 0)}</span><span>${format(d.before / (s.pair.a.analysis.metrics.busyMs * 10))}%</span>`}
    </button>`,
    )
    .join('')
  return `<section class="panel analysis"><div class="line controls">${tabs(s)}<label class="search">${ic('search')}<input id="search" aria-label="筛选事件" placeholder="筛选事件" value="${esc(s.query)}"></label></div>
   <div class="hot-row head"><span>事件</span><span class="left">自耗时分布</span>
   <button data-do="sort:a">A (ms) ${s.sort === 'a' ? ic('down') : ''}</button>
   ${dual ? `<button data-do="sort:b">B (ms) ${s.sort === 'b' ? ic('down') : ''}</button><button data-do="sort:delta">变化 ${s.sort === 'delta' ? ic('down') : ''}</button>` : '<span>次数</span><span>占比</span>'}</div>
   <div class="rows">${rows || '<div class="empty">未找到匹配事件</div>'}</div>
   </section>
   <section class="panel inspector"><div class="line"><h2>${categoryDot(cur.category)}${esc(cur.name)}</h2><small>${operations[cur.name][1]}</small></div>
   <div class="compare-box">${[cur.left, cur.right].map((h, i) => (!h ? '' : `<button data-do="side:${i ? 'b' : 'a'}" class="${row === h ? 'picked' : ''}">${chip(i ? 'b' : 'a')}<b>${ms(h.self)}</b><small>${format(h.calls, 0)} 次</small></button>`)).join('')}</div>
   ${evidence(s, row, side)}</section>`
}

const paginate = (n: number, page: number) =>
  n > 12
    ? `<div class="line pager"><small>共 ${n} 条</small><div class="actions"><button data-do="prev" ${page === 0 ? 'disabled' : ''}>上一页</button>${page + 1} / ${Math.ceil(n / 12)}<button data-do="next" ${(page + 1) * 12 >= n ? 'disabled' : ''}>下一页</button></div></div>`
    : ''
export function taskList(s: State) {
  return s.pair[s.side]!.analysis.tasks.map((t, index) => ({ ...t, index }))
    .filter(
      (t) => (!s.longOnly || t.duration > LONG) && t.start < s.range.hi && t.start + t.duration > s.range.lo,
    )
    .sort((a, b) => b.duration - a.duration)
}
function tasks(s: State) {
  const list = taskList(s)
  const pick = list.find((t) => t.index === s.task?.index && s.task.side === s.side) ?? list[0]
  const rows = list
    .slice(s.page * 12, s.page * 12 + 12)
    .map(
      (t) => `<button data-do="task:${s.side}:${t.index}" class="task-row ${pick === t ? 'chosen' : ''}">
  <span>#${t.index + 1}</span><span>${ms(t.start)}</span><span>${t.main}</span>
  <span class="${t.duration > LONG ? 'red' : ''}">${ms(t.duration)}</span><span>${ms(Math.max(0, t.duration - LONG))}</span></button>`,
    )
    .join('')
  return `<section class="panel analysis"><div class="line controls">${tabs(s)}${toggleSide(s)}</div>
   <div class="sub-controls line"><small>仅列出与可见区间相交的任务 · 共 ${list.length} 个</small><label><input type="checkbox" id="long" ${s.longOnly ? 'checked' : ''}>仅看长任务</label></div>
   <div class="task-row head"><span>编号</span><span>开始</span><span>主要事件</span><span>时长 ↓</span><span>超额阻塞</span></div>
   <div class="rows">${rows || '<div class="empty">当前区间没有匹配的任务</div>'}</div>${paginate(list.length, s.page)}</section>
   <section class="panel inspector">${
     pick
       ? `<div class="line"><h2>${chip(s.side)}任务 #${pick.index + 1}</h2><small>${ms(pick.duration)}</small></div>
   <p>${pick.title} · 布局 ${pick.layouts} 次</p>
   <div class="segments">${taskTotals(pick)
     .map((n, i) =>
       n ? `<span style="width:${(100 * n) / pick.duration}%;background:${categories[i].color}"></span>` : '',
     )
     .join('')}</div>
   ${taskTotals(pick)
     .map((n, i) => ({ n, i }))
     .sort((a, b) => b.n - a.n)
     .map(({ n, i }) =>
       n
         ? `<div class="line timing"><span class="inline">${categoryDot(i)}${categories[i].name}</span><b>${ms(n)}</b></div>`
         : '',
     )
     .join('')}
   <button data-do="focus:${s.side}:${pick.index}" class="text-link">${ic('zoomIn')}放大到这个任务</button>`
       : '<p>切换记录或重置时间范围后重试。</p>'
   }</section>`
}
function sites(s: State) {
  const info = s.pair[s.side]!.analysis
  const list = info.hot
    .flatMap((h) => h.sites.map((site) => ({ site, h })))
    .sort((a, b) => b.site.self - a.site.self)
  const rows = list
    .slice(s.page * 12, s.page * 12 + 12)
    .map(
      ({ site, h }) =>
        `<button data-do="hot:${h.name}:${s.side}" class="site-row"><span>${esc(location(site))}</span><span>${esc(site.fn || '匿名')}</span><span>${h.name}</span><span>${site.calls}</span><span>${ms(site.self)}</span></button>`,
    )
    .join('')
  return `<section class="panel analysis"><div class="line controls">${tabs(s)}${toggleSide(s)}</div><div class="site-row head"><span>文件位置</span><span>函数</span><span>事件</span><span>次数</span><span>自耗时 ↓</span></div>
 <div class="rows">${rows || '<div class="empty">没有可显示的调用位置。可尝试导入包含调用栈的记录。</div>'}</div>${paginate(list.length, s.page)}</section>
 <section class="panel inspector"><h2>${ic('code')}如何读调用栈</h2><p>这里只显示记录中直接携带的函数或栈帧，按事件保留自耗时最高的 8 个位置。同一文件名和坐标会合并统计。</p>
 <p>行号和列号沿用记录中的数值。打包、压缩和同名文件会影响定位，请回到原始记录核实。</p></section>`
}
function budget(s: State) {
  const report = evaluate(s.pair)
  const target = s.pair.b ? 'B' : 'A'
  const fields = budgetKeys
    .map((k) => {
      const c = report.find((c) => c.key === k)
      return `<div class="budget-row"><label for="b-${k}">${budgetName(k)} <small>${unit(k)}</small></label><input id="b-${k}" name="${k}" type="number" min="0" max="86400000" step="${unit(k) === '次' ? '1' : 'any'}" placeholder="不检查" value="${c?.limit ?? ''}">
    <span>${c?.actual === null ? '缺少 A/B' : (c?.actual ?? '—')}</span><span>${!c ? '—' : c.pass ? delta(-1, '通过') : delta(1, '未通过')}</span></div>`
    })
    .join('')
  return `<section class="panel analysis"><div class="line controls">${tabs(s)}</div>
   <form id="limits"><div class="budget-row head"><span>预算规则</span><span>允许上限</span><span>实测值</span><span>结果</span></div>${fields}
   <div class="actions form-foot"><button class="primary" type="submit">应用预算</button><button type="button" data-do="defaults">恢复默认</button></div></form></section>
  <section class="panel inspector"><h2>${ic('target')}检查记录 ${target}</h2><p>阈值包含上限。留空可停用单项。增量按 B − A 计算，单条记录缺少对照时会判为未通过。预算按整个记录窗口计算。</p>
   <p>默认预算是示例值，可根据设备和交互路径调整。应用后可下载 JSON 供命令行复用。</p>
   <button data-do="download:budget">${ic('export')}下载当前预算</button>
   <pre>node dist/framesift.mjs A.json B.json --budget budget.json --check</pre></section>`
}
export function lower(s: State) {
  return s.tab === 'tasks' ? tasks(s) : s.tab === 'sites' ? sites(s) : s.tab === 'budget' ? budget(s) : hot(s)
}
export function dialog(title: string, body: string, foot = '') {
  return `<div class="line dialog-head"><h2>${esc(title)}</h2><button class="bare" data-do="close" aria-label="关闭">${ic('close')}</button></div>
 <div class="dialog-body">${body}<div id="dialog-error" role="alert" hidden></div></div>${foot ? `<div class="actions dialog-foot">${foot}</div>` : ''}`
}
export const help = `<h3>如何录制</h3><p>打开 Chrome 开发者工具中的 Performance 面板。开始录制，完成一次操作，停止后将性能记录保存到本地。请在相同设备、窗口和节流设置下分别录制两次。</p>
<h3>读取哪些时间</h3><p>优先读取最后一对 <code>framesift:start</code> 和 <code>framesift:end</code> 标记之间的任务。无标记时，从所选线程的首个任务到最后一个任务。两条记录使用同一比例，各自从 0 开始。点时间轴左侧的名称可查看线程信息。</p>
<h3>指标口径</h3><p>忙碌时间是任务区间的并集长度。超过 50 ms 的任务记为长任务。「超额阻塞」累计每个任务中超出 50 ms 的部分，使用当前分析窗口，不等同于 Lighthouse TBT 或 INP。</p>
<p>自耗时把每个时间片分配给最内层的已识别事件。时间轴按时间桶显示各类活动的忙碌占比。缩放只影响时间轴与任务明细。点击「耗时排行」中的一行可查看其来源。</p>
<h3>文件与数据</h3><p>支持 Chrome Trace Event JSON 或 Gzip，单份解压后最多 128 MiB，最多 70 万事件、8 万任务。全程离线。分享报告前检查文件名和函数名。网页刷新后重新回到打开文件时的记录。</p>`

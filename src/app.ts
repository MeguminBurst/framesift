import { budgetKeys, budgetOf, defaultBudget, check, type Analysis, type Sample, type Pair } from './model.ts'
import { domain, bindChart, zoomed, type Side, type Selection } from './chart.ts'
import { frame, lower, esc, ic, chip, ms, help, dialog, taskList, type Tab, type State } from './view.ts'
import { shareable, markdown, summary, serialize, differences } from './report.ts'

declare const WORKER_CODE: string
declare const DEMO: Pair
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const app = get('app'),
  modal = get<HTMLDialogElement>('modal')
let files: Partial<Record<Side, File>> = {}
let draft: Partial<Record<Side, File>> = {}
let mode: 'one' | 'two' = 'two'
let chartCleanup: (() => void) | undefined
let stopWorker: (() => void) | undefined
let request = 0
let s: State
let toastTimer: number

function notify(text: string) {
  const el = get('notice')
  el.textContent = text
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (el.hidden = true), 3500)
}
function updateLower() {
  get('lower').innerHTML = lower(s)
}
function repaint() {
  chartCleanup?.()
  app.innerHTML = frame(s)
  updateLower()
  chartCleanup = bindChart(
    get('chart'),
    s.pair,
    s.range,
    s.task,
    (r) => {
      s.range = r
      s.page = 0
      s.task = undefined
      repaint()
    },
    (select) => selectTask(select, false),
  )
}
function reset(pair: Pair) {
  const first = differences(pair)[0]
  s = {
    pair,
    tab: 'hot',
    range: { lo: 0, hi: domain(pair) },
    side: first.after > first.before ? 'b' : 'a',
    query: '',
    op: first.name,
    sort: pair.b ? 'delta' : 'a',
    longOnly: false,
    page: 0,
  }
  repaint()
  window.scrollTo(0, 0)
}
function selectTask(pick: Selection, zoom: boolean) {
  s.side = pick.side
  s.task = pick
  s.tab = 'tasks'
  s.longOnly = false
  const task = s.pair[s.side]!.analysis.tasks[pick.index]
  if (!task) return
  const end = task.start + task.duration
  if (zoom) {
    const pad = Math.max(task.duration * 0.15, 100)
    s.range = { lo: Math.max(0, task.start - pad), hi: Math.min(domain(s.pair), end + pad) }
  } else if (task.start >= s.range.hi || end <= s.range.lo) s.range = { lo: 0, hi: domain(s.pair) }
  s.page = Math.max(0, Math.floor(taskList(s).findIndex((item) => item.index === pick.index) / 12))
  repaint()
  if (zoom) get('chart').scrollIntoView({ block: 'center' })
  else if (get('lower').getBoundingClientRect().top > innerHeight - 180)
    get('lower').scrollIntoView({ block: 'start' })
}
function show(html: string) {
  modal.innerHTML = html
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
function close() {
  request++
  stopWorker?.()
  modal.close()
}
function displayError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (modal.open && get('dialog-error')) {
    get('dialog-error').hidden = false
    get('dialog-error').textContent = message
  } else notify(message)
}
function importDialog() {
  const slots: Side[] = mode === 'two' ? ['a', 'b'] : ['a']
  show(
    dialog(
      '导入性能记录',
      `<div class="toggle"><button class="${mode === 'two' ? 'on' : ''}" data-do="mode:two">对比两份</button>
   <button class="${mode === 'one' ? 'on' : ''}" data-do="mode:one">单份分析</button></div>
   <p>从 Chrome Performance 面板导出 JSON 或 .json.gz，支持拖放。每份解压后最多 128 MiB。</p>
   ${slots
     .map(
       (
         k,
       ) => `<label class="drop" data-drop="${k}"><input type="file" data-file="${k}" accept=".json,.gz,.gzip" ${k === 'a' ? 'multiple' : ''}>
    ${chip(k)}<span><b>${esc(draft[k]?.name ?? (k === 'a' ? '选择基准记录' : '选择对照记录'))}</b>
    <small>${draft[k] ? '点击替换 · ' + (draft[k]!.size / 1024).toFixed(1) + ' KiB' : '点击选择或拖放到此处'}</small></span>${ic('upload')}</label>`,
     )
     .join('')}
    <small>文件仅在当前页面的工作线程处理。按 Esc 可取消。</small>`,
      `<button data-do="demo">打开内置案例</button><button id="start" class="primary" data-do="load">开始分析</button>`,
    ),
  )
}
function choose(k: Side, list: FileList) {
  if (!list.length) return
  draft[k] = list[0]
  if (k === 'a' && list.length > 1) {
    draft.b = list[1]
    mode = 'two'
  }
  importDialog()
}
function processFile(file: File, thread?: string) {
  return new Promise<Sample>((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([WORKER_CODE], { type: 'text/javascript' }))
    let worker: Worker
    try {
      worker = new Worker(url)
    } catch (e) {
      URL.revokeObjectURL(url)
      reject(e)
      return
    }
    const finish = () => {
      worker.terminate()
      URL.revokeObjectURL(url)
      stopWorker = undefined
    }
    stopWorker = () => {
      finish()
      reject(new Error('已取消'))
    }
    worker.onerror = () => {
      finish()
      reject(new Error('工作线程异常退出，请尝试缩短录制范围或使用最新 Chrome'))
    }
    worker.onmessage = (e: MessageEvent<{ result?: Analysis; error?: string }>) => {
      finish()
      if (e.data.result) resolve({ label: file.name, analysis: e.data.result })
      else reject(new Error(e.data.error ?? '无法读取记录'))
    }
    worker.postMessage({ file, thread })
  })
}
async function loadFiles() {
  check(draft.a && (mode === 'one' || draft.b), '请为每个位置选择记录文件')
  const id = ++request
  const incoming = { ...draft }
  const twin = mode === 'two'
  show(dialog('正在分析', '<p id="loading">正在读取记录 A…</p>', '<button data-do="close">取消</button>'))
  try {
    const a = await processFile(incoming.a!)
    if (id !== request) return
    get('loading').textContent = '正在读取记录 B…'
    const b = twin ? await processFile(incoming.b!) : undefined
    if (id !== request) return
    files = { a: incoming.a, b: twin ? incoming.b : undefined }
    close()
    reset({ a, b, budget: s.pair.budget })
  } catch (e) {
    if (id === request) {
      importDialog()
      displayError(e)
    }
  }
}
function sourceDialog(side: Side) {
  const sample = s.pair[side]!,
    r = sample.analysis
  const chooser = !!files[side] && r.threads.length > 1
  show(
    dialog(
      '记录 ' + side.toUpperCase(),
      `<b>${esc(sample.label)}</b>
 <p>${r.inputEvents.toLocaleString()} 个输入事件 · ${ms(r.duration)} · ${r.tasks.length} 个任务</p>
 <p>${r.marked ? '采用最后一组 framesift:start / framesift:end 标记' : '采用该线程首个任务到最后一个任务'}</p>
 <p>当前线程　${esc(r.thread)}</p>${r.notes.map((n) => `<p>${esc(n)}</p>`).join('')}
 ${chooser ? `<label>选择线程<select id="thread">${r.threads.map((t) => `<option value="${esc(t.id)}" ${t.id === r.thread ? 'selected' : ''}>${t.main ? 'CrRendererMain' : 'Thread'} · ${esc(t.id)} · ${ms(t.busy)}</option>`).join('')}</select></label>` : '<small>只能对当前导入的多线程原文件重新选取线程。</small>'}`,
      chooser
        ? `<button class="primary" data-do="thread:${side}">分析选中线程</button>`
        : '<button data-do="close">关闭</button>',
    ),
  )
}
async function changeThread(k: Side) {
  const thread = get<HTMLSelectElement>('thread').value
  const id = ++request
  show(dialog('正在分析', '<p>读取所选线程…</p>', '<button data-do="close">取消</button>'))
  try {
    const next = await processFile(files[k]!, thread)
    if (id !== request) return
    close()
    reset({ ...s.pair, [k]: next })
  } catch (e) {
    if (id === request) {
      sourceDialog(k)
      displayError(e)
    }
  }
}
function download(format: string) {
  const hide = get<HTMLInputElement>('hide')?.checked ?? true
  const pair = shareable(s.pair, hide)
  let body: string,
    type: string = 'application/json',
    name = 'framesift.' + format
  if (format === 'html') {
    const doc = document.implementation.createHTMLDocument('FrameSift · 主线程分析')
    doc.documentElement.lang = 'zh-CN'
    doc.head.innerHTML = document.head.innerHTML
    doc.body.innerHTML =
      '<div id="app"></div><dialog id="modal"></dialog><div id="notice" role="status" hidden></div>'
    for (const id of ['fs-data', 'fs-code']) {
      const copy = get(id).cloneNode(true) as HTMLScriptElement
      if (id === 'fs-data') copy.textContent = serialize(pair)
      doc.body.append(copy)
    }
    type = 'text/html'
    body = '<!doctype html>\n' + doc.documentElement.outerHTML
  } else if (format === 'md') {
    body = markdown(pair)
    type = 'text/markdown'
  } else if (format === 'budget') {
    body = JSON.stringify(pair.budget, null, 2)
    name = 'budget.json'
  } else body = JSON.stringify(summary(pair), null, 2)
  const url = URL.createObjectURL(new Blob([body], { type: type + ';charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 3000)
  close()
}
async function action(value: string) {
  const [op, key, extra] = value.split(':')
  const side = key as Side
  switch (op) {
    case 'close':
      close()
      return
    case 'import':
      draft = { ...files }
      mode = 'two'
      importDialog()
      return
    case 'mode':
      mode = key as 'one' | 'two'
      importDialog()
      return
    case 'load':
      return loadFiles()
    case 'help':
      return show(dialog('使用说明', help, '<button data-do="close">知道了</button>'))
    case 'source':
      return sourceDialog(side)
    case 'thread':
      return changeThread(side)
    case 'notes':
      return show(
        dialog(
          '解析提示',
          (['a', 'b'] as const)
            .map((k) => s.pair[k]?.analysis.notes.map((n) => `<p>${chip(k)} ${esc(n)}</p>`).join('') ?? '')
            .join(''),
        ),
      )
    case 'demo':
      close()
      files = {}
      reset(structuredClone(DEMO))
      return
    case 'export':
      return show(
        dialog(
          '导出分析报告',
          `<p>HTML 保留可交互的分析图表，JSON 提供指标与热点，Markdown 适合贴进代码评审。</p>
    <label class="privacy"><input type="checkbox" id="hide" checked ${s.pair.hidden ? 'disabled' : ''}>隐藏导入的文件名、线程 ID 和调用位置</label>
    <small>报告不包含原始 Trace。内置演示仅使用公开的测试脚本信息。Markdown 始终省略调用位置。</small>`,
          `<button data-do="download:md">Markdown</button><button data-do="download:json">JSON</button><button data-do="download:html" class="primary">交互 HTML</button>`,
        ),
      )
    case 'download':
      return download(key)
    case 'swap':
      if (!s.pair.b) return
      files = { a: files.b, b: files.a }
      reset({ ...s.pair, a: s.pair.b, b: s.pair.a })
      return
    case 'tab':
      s.tab = key as Tab
      s.page = 0
      s.query = ''
      s.task = undefined
      s.longOnly = false
      repaint()
      if (key === 'budget') get('lower').scrollIntoView({ block: 'start' })
      return
    case 'reset':
      s.range = { lo: 0, hi: domain(s.pair) }
      s.page = 0
      break
    case 'in':
    case 'out':
      s.range = zoomed(s.range, domain(s.pair), op === 'in' ? 0.5 : 2)
      s.page = 0
      break
    case 'task':
    case 'focus':
      return selectTask({ side, index: Number(extra) }, op === 'focus')
    case 'hot': {
      s.op = key
      s.tab = 'hot'
      const d = differences(s.pair).find((d) => d.name === key)!
      s.side = (extra as Side) || ((!d.left || d.after > d.before) && d.right ? 'b' : 'a')
      updateLower()
      return
    }
    case 'sort':
      s.sort = key as State['sort']
      updateLower()
      return
    case 'side':
      s.side = side
      s.page = 0
      s.task = undefined
      break
    case 'defaults':
      s.pair.budget = { ...defaultBudget }
      break
    case 'prev':
      s.page = Math.max(0, s.page - 1)
      updateLower()
      return
    case 'next':
      s.page++
      updateLower()
      return
  }
  repaint()
}
document.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-do]')
  if (button) action(button.dataset.do!).catch(displayError)
})
document.addEventListener('submit', (e) => {
  e.preventDefault()
  try {
    const data = new FormData(e.target as HTMLFormElement)
    s.pair.budget = budgetOf(
      Object.fromEntries(budgetKeys.filter((k) => data.get(k) !== '').map((k) => [k, Number(data.get(k))])),
    )
    repaint()
    notify('预算已应用')
  } catch (e) {
    displayError(e)
  }
})
document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement
  if (el.id === 'search') {
    s.query = el.value
    const temp = document.createElement('div')
    temp.innerHTML = lower(s)
    get('lower').querySelector('.rows')!.replaceWith(temp.querySelector('.rows')!)
  }
})
document.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement
  if (el.id === 'long') {
    s.longOnly = el.checked
    s.page = 0
    s.task = undefined
    repaint()
  }
  if (el.dataset.file && el.files) choose(el.dataset.file as Side, el.files)
})
document.addEventListener('dragover', (e) => {
  e.preventDefault()
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  if (!e.dataTransfer?.files.length || stopWorker) return
  const key = (e.target as Element).closest<HTMLElement>('[data-drop]')?.dataset.drop as Side | undefined
  if (!key) {
    draft = {}
    mode = e.dataTransfer.files.length > 1 ? 'two' : 'one'
  }
  choose(key ?? 'a', e.dataTransfer.files)
})
modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  close()
})
reset(JSON.parse(get('fs-data').textContent!))

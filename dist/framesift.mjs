// src/cli.ts
import { readFileSync as readFileSync2, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";

// src/model.ts
var categories = [
  { name: "脚本", color: "#f7b343" },
  { name: "布局", color: "#a394ff" },
  { name: "样式", color: "#ed8daf" },
  { name: "绘制", color: "#41c7a5" },
  { name: "垃圾回收", color: "#ff805b" },
  { name: "解析", color: "#64b9fe" },
  { name: "其他", color: "#91a2b6" }
];
var operations = {
  FunctionCall: [0, "函数调用"],
  EvaluateScript: [0, "执行脚本"],
  CompileScript: [0, "编译脚本"],
  EventDispatch: [0, "事件分发"],
  TimerFire: [0, "定时器回调"],
  FireAnimationFrame: [0, "动画帧回调"],
  FireIdleCallback: [0, "空闲回调"],
  RunMicrotasks: [0, "微任务"],
  "V8.Execute": [0, "执行脚本"],
  "v8.compile": [0, "编译脚本"],
  BackgroundDeserialize: [0, "脚本反序列化"],
  Layout: [1, "布局计算"],
  UpdateLayoutTree: [2, "更新样式树"],
  RecalculateStyles: [2, "样式重算"],
  PrePaint: [3, "绘制准备"],
  Paint: [3, "绘制"],
  PaintImage: [3, "图像绘制"],
  Layerize: [3, "图层划分"],
  CompositeLayers: [3, "图层合成"],
  UpdateLayer: [3, "更新图层"],
  Commit: [3, "提交图层"],
  DecodeImage: [3, "解码图像"],
  "Decode Image": [3, "解码图像"],
  RasterTask: [3, "栅格化"],
  MinorGC: [4, "小型 GC"],
  MajorGC: [4, "大型 GC"],
  GCEvent: [4, "垃圾回收"],
  "V8.GCScavenger": [4, "新生代 GC"],
  "V8.GCCompactor": [4, "压缩式 GC"],
  ParseHTML: [5, "解析 HTML"],
  ParseAuthorStyleSheet: [5, "解析 CSS"],
  "Parse Stylesheet": [5, "解析 CSS"],
  RunTask: [6, "未分类任务时间"]
};
var schedulerNames = [
  "RunTask",
  "ThreadControllerImpl::RunTask",
  "TaskQueueManager::ProcessTaskFromWorkQueue"
];
var startMark = "framesift:start";
var endMark = "framesift:end";
var LONG = 5e4;
var maxBytes = 128 * 1024 * 1024;
var maxEvents = 7e5;
var maxTasks = 8e4;
function check(value, message) {
  if (!value) throw new Error(message);
}
var blankTotals = () => categories.map(() => 0);
function budgetName(key) {
  const names = {
    busyMs: "主线程忙碌",
    blockedMs: "超额阻塞",
    longestMs: "最长任务",
    longTasks: "长任务数",
    layouts: "布局次数",
    layoutMs: "布局自耗时",
    durationMs: "记录时长",
    busyDeltaMs: "忙碌增量",
    blockedDeltaMs: "阻塞增量"
  };
  return names[key] ?? key;
}
var budgetKeys = [
  "longestMs",
  "blockedMs",
  "longTasks",
  "busyMs",
  "layouts",
  "layoutMs",
  "durationMs",
  "busyDeltaMs",
  "blockedDeltaMs"
];
var defaultBudget = { longestMs: 50, blockedMs: 100, layouts: 80 };
function budgetOf(value) {
  check(
    value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length,
    "预算至少需要一条规则"
  );
  for (const [k, v] of Object.entries(value)) {
    check(budgetKeys.includes(k), "未知预算项 " + k);
    check(
      typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 864e5,
      "预算须为 0 至 86400000 之间的数值"
    );
    if (k === "longTasks" || k === "layouts") check(Number.isInteger(v), "次数必须是整数");
  }
  return value;
}
function evaluate(pair) {
  const a = pair.a.analysis.metrics, b = pair.b?.analysis.metrics;
  const budget = budgetOf(pair.budget);
  return budgetKeys.filter((k) => budget[k] !== void 0).map((k) => {
    const limit = budget[k];
    const val = k === "busyDeltaMs" ? b ? b.busyMs - a.busyMs : null : k === "blockedDeltaMs" ? b ? b.blockedMs - a.blockedMs : null : (b ?? a)[k];
    const actual = val === null ? null : Math.round(val * 1e3) / 1e3;
    return { key: k, limit, actual, pass: actual !== null && actual <= limit };
  });
}

// src/report.ts
function differences(pair) {
  const a = pair.a.analysis.hot, b = pair.b?.analysis.hot ?? [];
  const names = Array.from(new Set([...a, ...b].map((r) => r.name)));
  return names.map((name) => {
    const left = a.find((x) => x.name === name), right = b.find((x) => x.name === name);
    const before = left?.self ?? 0, after = right?.self ?? 0;
    return { name, left, right, before, after, delta: after - before, category: operations[name][0] };
  }).sort((a2, b2) => Math.abs(b2.delta) - Math.abs(a2.delta) || b2.before - a2.before);
}
function cleaned(r) {
  return { ...r, thread: "已隐藏", threads: [], hot: r.hot.map((h) => ({ ...h, sites: [] })) };
}
function shareable(p, hide) {
  if (!hide || p.demo) return p;
  return {
    a: { label: "记录 A", analysis: cleaned(p.a.analysis) },
    b: p.b ? { label: "记录 B", analysis: cleaned(p.b.analysis) } : void 0,
    budget: p.budget,
    hidden: true
  };
}
function serialize(p) {
  return JSON.stringify(p).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026");
}
function overview(s) {
  const r = s.analysis;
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
      selfMs: h.self / 1e3,
      sourceCount: h.withStack,
      sites: h.sites.map((x) => ({
        file: x.file,
        fn: x.fn,
        line: x.line,
        column: x.column,
        selfMs: x.self / 1e3,
        calls: x.calls
      }))
    }))
  };
}
function summary(p) {
  const checks = evaluate(p);
  return {
    schema: "framesift/1",
    a: overview(p.a),
    b: p.b ? overview(p.b) : void 0,
    changes: p.b ? differences(p).map((d) => ({ event: d.name, deltaMs: d.delta / 1e3 })) : void 0,
    checks,
    pass: checks.every((c) => c.pass)
  };
}
function markdown(p) {
  const { checks, pass } = summary(p);
  const samples = p.b ? [p.a, p.b] : [p.a];
  const lines = [
    "# FrameSift · 主线程分析",
    "",
    "| 记录 | 时长 ms | 忙碌 ms | 最长任务 ms | 长任务数 | 超额阻塞 ms | 布局次数 |",
    "|---|---:|---:|---:|---:|---:|---:|"
  ];
  for (const [i, s] of samples.entries()) {
    const m = s.analysis.metrics;
    lines.push(
      `| ${i ? "B" : "A"} | ${m.durationMs} | ${m.busyMs} | ${m.longestMs} | ${m.longTasks} | ${m.blockedMs} | ${m.layouts} |`
    );
  }
  lines.push("", "## " + (p.b ? "自耗时变化最大的事件" : "自耗时最高的事件"), "");
  for (const d of differences(p).slice(0, 8))
    lines.push(
      "- " + d.name + " · " + (d.before / 1e3).toFixed(3) + " ms" + (p.b ? " → " + (d.after / 1e3).toFixed(3) + " ms" : "")
    );
  lines.push("", "## 预算" + (pass ? "通过" : "未通过"), "");
  for (const c of checks)
    lines.push(
      "- " + (c.pass ? "✓" : "×") + " " + budgetName(c.key) + "　" + (c.actual ?? "缺少对照") + " / " + c.limit + (["longTasks", "layouts"].includes(c.key) ? " 次" : " ms")
    );
  lines.push("", "超额阻塞为每个任务中超过 50 ms 部分之和。时间以选中线程的任务窗口为准。");
  for (const [i, s] of samples.entries())
    for (const note of s.analysis.notes) lines.push("- " + (i ? "B" : "A") + " · " + note);
  return lines.join("\n") + "\n";
}

// src/io.ts
import { readFileSync, statSync } from "node:fs";
import { gunzipSync } from "node:zlib";

// src/trace.ts
function location(e) {
  const data = e.args?.beginData ?? e.args?.data;
  const stack = data?.stackTrace;
  const frames = Array.isArray(stack) ? stack.slice(0, 4) : data ? [data] : [];
  for (const f of frames) {
    if (!f || typeof f !== "object") continue;
    const raw = typeof f.url === "string" ? f.url : "";
    const file = /^(data|blob|javascript):/i.test(raw) ? "" : raw.split(/[?#]/, 1)[0].split(/[\\/]/).at(-1)?.slice(-90) ?? "";
    const fn = typeof f.functionName === "string" ? f.functionName.replace(/[\u0000-\u001f\u202a-\u202e]/g, "").slice(0, 80) : "";
    if (!file && !fn) continue;
    const num = (x) => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0;
    return { file, fn, line: num(f.lineNumber), column: num(f.columnNumber), self: 0, calls: 0, example: 0 };
  }
}
var order = (a, b) => a.lo - b.lo || b.hi - a.hi;
function prepare(lane) {
  const candidate = lane.boundaries.find((list) => list.length);
  if (!candidate) return;
  candidate.sort(order);
  let start, region;
  for (const m of lane.marks.sort((a, b) => a.t - b.t)) {
    if (m.start) start = m.t;
    else if (start !== void 0 && m.t > start) {
      region = { lo: start, hi: m.t };
      start = void 0;
    }
  }
  const tasks = [];
  let merged = 0;
  for (const item of candidate) {
    const lo = region ? Math.max(region.lo, item.lo) : item.lo;
    const hi = region ? Math.min(region.hi, item.hi) : item.hi;
    if (hi <= lo) continue;
    const prev = tasks.at(-1);
    if (prev && lo < prev.hi) {
      prev.hi = Math.max(prev.hi, hi);
      merged++;
    } else tasks.push({ lo, hi });
  }
  if (!tasks.length) return;
  const window = region ?? { lo: tasks[0].lo, hi: tasks.at(-1).hi };
  const info = {
    id: lane.id,
    main: lane.main,
    busy: tasks.reduce((n, t) => n + t.hi - t.lo, 0),
    count: tasks.length,
    marked: !!region
  };
  return { lane, window, info, tasks, merged };
}
function parseText(text) {
  check(text.length <= maxBytes, "记录解压后超过 128 MiB");
  let value;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("JSON 格式无效，请导入完整的 Chrome 性能记录");
  }
  return value;
}
function analyze(input, threadId) {
  const list = Array.isArray(input) ? input : input?.traceEvents;
  check(Array.isArray(list), "需要 traceEvents 数组或 Chrome Trace Event 数组");
  check(list.length <= maxEvents, "事件超过 70 万，请缩短录制时间");
  const lanes = /* @__PURE__ */ new Map();
  const pending = /* @__PURE__ */ new Map();
  let malformed = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") {
      malformed++;
      continue;
    }
    let e = raw;
    if (!["M", "X", "B", "E", "I", "i", "R"].includes(e.ph)) continue;
    if (!Number.isSafeInteger(e.pid) || !Number.isSafeInteger(e.tid)) {
      malformed++;
      continue;
    }
    const id = e.pid + ":" + e.tid;
    if (!lanes.has(id)) {
      check(lanes.size < 4096, "记录包含过多线程，请缩短录制时间");
      lanes.set(id, {
        id,
        main: false,
        boundaries: schedulerNames.map(() => []),
        marks: [],
        spans: [],
        unmatched: 0
      });
    }
    const lane2 = lanes.get(id);
    if (e.ph === "M") {
      if (e.name === "thread_name" && e.args?.name === "CrRendererMain") lane2.main = true;
      continue;
    }
    if (!Number.isFinite(e.ts) || Math.abs(e.ts) > Number.MAX_SAFE_INTEGER / 2) {
      malformed++;
      continue;
    }
    if (e.ph === "I" || e.ph === "i" || e.ph === "R") {
      if (e.name === startMark || e.name === endMark)
        lane2.marks.push({ t: Math.round(e.ts), start: e.name === startMark });
      continue;
    }
    if (e.ph === "B") {
      if (!pending.has(id)) pending.set(id, []);
      pending.get(id).push(e);
      continue;
    }
    if (e.ph === "E") {
      const first = pending.get(id)?.pop();
      if (!first) {
        lane2.unmatched++;
        continue;
      }
      e = {
        name: first.name,
        args: first.args,
        pid: first.pid,
        tid: first.tid,
        ts: first.ts,
        dur: e.ts - first.ts,
        ph: "X"
      };
    }
    if (typeof e.name !== "string" || !Number.isFinite(e.dur) || e.dur < 0 || e.dur > Number.MAX_SAFE_INTEGER / 2) {
      malformed++;
      continue;
    }
    const lo = Math.round(e.ts), hi = Math.round(e.ts + e.dur);
    if (hi <= lo) continue;
    const rank = schedulerNames.indexOf(e.name);
    if (rank >= 0) lane2.boundaries[rank].push({ lo, hi });
    else if (Object.hasOwn(operations, e.name)) lane2.spans.push({ lo, hi, name: e.name, site: location(e) });
  }
  const candidates = [...lanes.values()].map(prepare).filter((p) => !!p);
  candidates.sort(
    (a, b) => Number(b.info.marked) - Number(a.info.marked) || Number(b.info.main) - Number(a.info.main) || b.info.busy - a.info.busy || a.info.id.localeCompare(b.info.id)
  );
  check(
    candidates.length,
    "未找到有效的 RunTask。请在 Chrome DevTools 的 Performance 面板录制并导出，CPU Profile 或 HAR 无法计算任务边界。"
  );
  const target = threadId ? candidates.find((c) => c.info.id === threadId) : candidates[0];
  check(target, "没有匹配的线程 ID，请确认 pid:tid");
  const { lane, window, info, merged } = target;
  check(target.tasks.length <= maxTasks, "任务超过 8 万个，请截取较短的一段记录");
  const notes = [];
  if (!lane.main) notes.push("当前线程没有 CrRendererMain 标识，结论只适用于该线程。");
  if (!threadId && candidates.filter((c) => c.info.main).length > 1)
    notes.push("记录含多个渲染主线程，已优先选取带完整标记或忙碌时间较长的线程。");
  if (merged) notes.push("合并了 " + merged + " 个相互重叠的任务区间。");
  if (malformed) notes.push("忽略了 " + malformed + " 个格式或时间无效的事件。");
  if (lane.unmatched || pending.get(lane.id)?.length) notes.push("存在不成对的 B/E 事件，已忽略未闭合部分。");
  if (lane.marks.length && !info.marked) notes.push("没有完整的 FrameSift 标记对，按任务范围分析。");
  const spans = lane.spans.sort(order);
  const totals = blankTotals();
  const rows = /* @__PURE__ */ new Map();
  const tasks = [];
  const stack = [];
  let i = 0, longest = 0, longTasks = 0, blocked = 0;
  function accumulator(name) {
    let r = rows.get(name);
    if (!r) {
      r = {
        hot: { name, category: operations[name][0], calls: 0, self: 0, sites: [], withStack: 0, example: 0 },
        map: /* @__PURE__ */ new Map(),
        max: 0,
        local: 0,
        index: -1
      };
      rows.set(name, r);
    }
    return r;
  }
  for (const { lo, hi } of target.tasks) {
    const idx = tasks.length, duration2 = hi - lo;
    const task = {
      start: lo - window.lo,
      duration: duration2,
      cuts: [],
      main: "RunTask",
      title: "RunTask",
      layouts: 0
    };
    let cursor = lo, winner = 0, entry = 0;
    const root = accumulator("RunTask");
    root.hot.calls++;
    while (cursor < hi) {
      while (i < spans.length && spans[i].lo <= cursor) {
        const s = spans[i++];
        if (s.hi <= cursor) continue;
        const r2 = accumulator(s.name);
        s.row = r2;
        r2.hot.calls++;
        if (s.name === "Layout") task.layouts++;
        if (s.site) {
          const key = JSON.stringify([s.site.file, s.site.fn, s.site.line, s.site.column]);
          let site = r2.map.get(key);
          if (!site) {
            site = s.site;
            site.example = idx;
            r2.map.set(key, site);
          }
          site.calls++;
          r2.hot.withStack++;
          s.location = site;
        }
        if (!["RunMicrotasks", "V8.Execute"].includes(s.name) && operations[s.name][0] === 0 && s.hi - s.lo > entry) {
          task.title = s.name;
          entry = s.hi - s.lo;
        }
        stack.push(s);
      }
      while (stack.length && stack.at(-1).hi <= cursor) stack.pop();
      const active = stack.at(-1);
      const stop = Math.min(hi, active?.hi ?? Infinity, spans[i]?.lo ?? Infinity);
      const us = stop - cursor;
      const r = active?.row ?? root;
      const cat = r.hot.category;
      totals[cat] += us;
      r.hot.self += us;
      if (r.index !== idx) {
        r.index = idx;
        r.local = 0;
      }
      r.local += us;
      if (r.local > r.max) {
        r.max = r.local;
        r.hot.example = idx;
      }
      if (r.local > winner) {
        winner = r.local;
        task.main = r.hot.name;
      }
      if (active?.location) active.location.self += us;
      if (task.cuts.at(-1) === cat) task.cuts[task.cuts.length - 2] = stop - lo;
      else task.cuts.push(stop - lo, cat);
      cursor = stop;
    }
    longest = Math.max(longest, duration2);
    if (duration2 > LONG) {
      longTasks++;
      blocked += duration2 - LONG;
    }
    tasks.push(task);
  }
  const hot = [...rows.values()].map((r) => {
    r.hot.sites = [...r.map.values()].sort((a, b) => b.self - a.self || b.calls - a.calls).slice(0, 8);
    return r.hot;
  }).sort((a, b) => b.self - a.self || b.calls - a.calls);
  const duration = window.hi - window.lo;
  const metrics = {
    busyMs: info.busy / 1e3,
    blockedMs: blocked / 1e3,
    longestMs: longest / 1e3,
    longTasks,
    layouts: rows.get("Layout")?.hot.calls ?? 0,
    layoutMs: totals[1] / 1e3,
    durationMs: duration / 1e3
  };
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
    metrics
  };
}

// src/io.ts
function readTrace(file, thread) {
  const info = statSync(file);
  check(info.isFile() && info.size <= maxBytes, "请选择不超过 128 MiB 的普通文件");
  let bytes = readFileSync(file);
  if (bytes[0] === 31 && bytes[1] === 139) bytes = gunzipSync(bytes, { maxOutputLength: maxBytes });
  return analyze(parseText(bytes.toString("utf8")), thread);
}

// src/cli.ts
var help = `FrameSift 0.1.0
node dist/framesift.mjs A.json[.gz] [B.json[.gz]] [options]

--budget file.json       Limits, tested against B when supplied, otherwise A
--check                  Exit 2 for a failed limit (including a missing baseline)
--format json|md|html    Default json. HTML is an interactive offline report
--out path               Write a new file instead of stdout
--force                  Allow replacement of an existing output
--sources                Include file basenames, function names and line numbers
--list-threads           Print detected thread ids, activity and auto selection
--thread-a pid:tid       Override automatic thread selection for A
--thread-b pid:tid       Override automatic thread selection for B
--help                   Show this help`;
try {
  const { values, positionals: files } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean" },
      format: { type: "string", default: "json" },
      out: { type: "string" },
      budget: { type: "string" },
      sources: { type: "boolean" },
      check: { type: "boolean" },
      force: { type: "boolean" },
      "list-threads": { type: "boolean" },
      "thread-a": { type: "string" },
      "thread-b": { type: "string" }
    }
  });
  if (values.help) {
    console.log(help);
    process.exit();
  }
  check(files.length === 1 || files.length === 2, help);
  check(["json", "html", "md"].includes(values.format), "Use --format json, html or md");
  check(!values["thread-b"] || files[1], "--thread-b requires B");
  const limits = values.budget ? budgetOf(JSON.parse(readFileSync2(values.budget, "utf8").replace(/^\uFEFF/, ""))) : defaultBudget;
  const pair = {
    a: { label: basename(files[0]), analysis: readTrace(files[0], values["thread-a"]) },
    b: files[1] ? { label: basename(files[1]), analysis: readTrace(files[1], values["thread-b"]) } : void 0,
    budget: limits
  };
  const p = shareable(pair, !values.sources);
  let body = "";
  if (values["list-threads"]) {
    body = JSON.stringify(
      [pair.a, pair.b].filter((x) => !!x).map((x) => ({ selected: x.analysis.thread, threads: x.analysis.threads })),
      null,
      2
    ) + "\n";
  } else if (values.format === "html") {
    const source = readFileSync2(new URL("./FrameSift.html", import.meta.url), "utf8");
    body = source.replace(
      /(<script id="fs-data" type="application\/json">)[\s\S]*?<\/script>/,
      (_, prefix) => prefix + serialize(p) + "</script>"
    );
    check(body !== source, "Web template missing or invalid");
  } else if (values.format === "md") body = markdown(p);
  else body = JSON.stringify(summary(p), null, 2) + "\n";
  if (values.out) {
    const { realpathSync, existsSync } = await import("node:fs");
    if (existsSync(values.out)) {
      const dst = realpathSync(values.out);
      const inputs = values.budget ? [...files, values.budget] : files;
      check(
        inputs.every((f) => realpathSync(f) !== dst),
        "Cannot replace an input file"
      );
    }
    writeFileSync(values.out, body, { flag: values.force ? "w" : "wx" });
  } else process.stdout.write(body);
  if (values.check && !summary(pair).pass) process.exitCode = 2;
} catch (e) {
  console.error("FrameSift:", e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}

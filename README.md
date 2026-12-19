# FrameSift

[下载 v0.1.0](https://github.com/MeguminBurst/framesift/releases/tag/v0.1.0)　·　下载单个 HTML 后可在本地浏览器离线打开。源码与预构建版本包含在 ZIP 文件中。

**Which main-thread work changed, by how much, and where should I look first?**

把两份 Chrome 性能记录拖进一个 HTML，在本机对比主线程任务、区间自耗时和调用位置。附带可复现的浏览器实验与 CI 预算检查。无需服务端，运行时无第三方依赖。

![相册排版案例的主线程时间轴和热点对比](docs/dashboard.png)

## 直接使用

- 预构建包中双击 `dist/FrameSift.html`，无需安装 Node。默认展示两次真实浏览器录制，页面可离线运行。
- 选择「导入记录」，拖入一份或两份 Chrome Performance 导出的 JSON 或 JSON.GZ。A 是基准，B 是待检查版本。也可以直接将文件拖到主页面。
- 拖动时间轴放大，点击任务检查占比，点击记录名称选择线程。「耗时排行」按自耗时差异绝对值排序，点一行可查看对应脚本位置。用「交换 A / B」模拟一次回退。
- 在「性能预算」录入上限，应用后可以下载 JSON。预算与总览始终使用整段窗口，缩放只改变时间轴及任务列表。
- 在「导出报告」下载 HTML、JSON 或 Markdown。默认移除导入文件名、线程 ID 和调用位置，原始 Trace 不会嵌入报告。时长、事件名和任务分布仍会保留，请根据分享对象自行检查。

## 自己复现相册排版问题

打开 [lab/index.html](lab/index.html)。按 F12 切换到 Performance。开始录制，点击「逐项读写」，出现校验和后停止并导出。再为「批量读写」单独录制。最好保持相同的浏览器、窗口大小和性能节流设置。

在 [gallery.js](lab/gallery.js) 中，第一种方式每写一次宽度就读取 `offsetWidth`。第二种方式先统一写宽度，再读取宽度，最后更新装饰条。两种方式使用相同数量的卡片和相同的宽度计算。完整实验见 [测量笔记](docs/EXPERIMENT.md)。

| 对比项 | 逐项读写 | 批量读写 |
| --- | ---: | ---: |
| Layout 事件 | 680 | 4 |
| Layout 自耗时 | 395.039 ms | 9.453 ms |
| 主线程忙碌 | 555.956 ms | 99.056 ms |
| 最长任务 | 204.909 ms | 25.122 ms |
| 长任务 | 3 | 0 |
| 超额阻塞 | 273.445 ms | 0 ms |

内置样本取自两种写法各自最长任务中位数对应的录像。数据来自合成实验，包含录制开销，仅用于说明这组页面和设备上的现象。

## 命令行

预构建包的命令行使用 Node.js 24.14+。从源码检出后，先执行 `npm ci` 和 `npm run build`。

```sh
node dist/framesift.mjs examples/slow.trace.json.gz examples/fast.trace.json.gz --format md
node dist/framesift.mjs examples/slow.trace.json.gz examples/fast.trace.json.gz --budget examples/budget.json --check
node dist/framesift.mjs examples/fast.trace.json.gz --format html --out report.html --sources
node dist/framesift.mjs examples/slow.trace.json.gz --list-threads
```

- 输入一份文件检查 A，输入两份时检查 B。默认输出 JSON。`--format html` 需要同目录的 `FrameSift.html` 模板。`--sources` 允许保留文件基名、函数名与坐标。写入已有文件需要 `--force`。
- `--thread-a pid:tid` 和 `--thread-b pid:tid` 可覆盖自动选择。请引用 `--list-threads` 中的 ID。
- 退出码 0 表示分析完成，1 表示解析或操作失败。启用 `--check` 后违反任一规则返回 2，可直接用于 CI。
- 默认上限为最长任务 50 ms、超额阻塞 100 ms、布局 80 次。建议按项目实测设定。自定义 JSON 替代默认规则，支持 `busyMs`、`blockedMs`、`longestMs`、`layoutMs`、`durationMs`、`longTasks`、`layouts`、`busyDeltaMs` 和 `blockedDeltaMs`。增量为 B − A，只有单条记录时增量规则判定失败。相等即通过。

## 口径与局限

时间单位为微秒的 Trace Event 对象或数组都可读取。支持完整事件 X 及同线程同步 B/E 对。优先选择包含完整标记的线程，其次选择标为 CrRendererMain 的渲染线程，再比较忙碌时间。选择器需要原始文件。

```js
performance.mark('framesift:start')
// 在这里触发交互，并等待目标更新完成
performance.mark('framesift:end')
```

有标记时使用同线程最后一个完整区间，裁剪边界任务。无标记时从第一个任务起点到最后一个任务终点。两次记录分别从 0 对齐。每个任务超过 50 ms 的部分计入超额阻塞，不等同于 Lighthouse TBT，也不能代替 INP。

- 需要 `RunTask`、`ThreadControllerImpl::RunTask` 或 `TaskQueueManager::ProcessTaskFromWorkQueue`。CPU Profile、HAR 和只有异步事件的记录不适用。
- 单文件解压前后各限制 128 MiB，最多 70 万个事件、8 万个任务、4096 条线程。网页通过 Web Worker 处理。内存受限时建议缩短录制。
- 分类来自明确的事件白名单。最内层已识别事件优先，其余区间归入未分类任务。调用位置来自事件自带的数据，不推断完整 JS 火焰图，不做 Source Map 还原。行号与列号沿用原值。文件基名相同的位置可能合并。
- 更具体的算法、测试和可复现命令见 [设计与验证](docs/DESIGN.md)。

## 开发

```sh
npm ci
npm run build
npm test
node test/cli.mjs
npm run test:browser
npm run bench
```

浏览器脚本使用已安装的 Chrome、Edge 或 Chromium，必要时设置 `CHROME_PATH`。运行 `npm run record -- 5` 重录五组数据，原始记录仅留在被忽略的 `artifacts/`。运行 `node scripts/examples.ts` 会用重新采集的样本替换示例，请在副本上操作并核对结果。应用允许的操作定义在 [src/model.ts](src/model.ts)，重叠区间处理在 [src/trace.ts](src/trace.ts)。

采用 [MIT](LICENSE) 许可。请勿在公开 issue 中附带未检查的真实浏览器记录。

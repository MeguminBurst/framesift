import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultBudget, check, budgetOf, type Pair } from './model.ts'
import { shareable, serialize, summary, markdown } from './report.ts'
import { readTrace } from './io.ts'

const help = `FrameSift 0.1.0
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
--help                   Show this help`
try {
  const { values, positionals: files } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      format: { type: 'string', default: 'json' },
      out: { type: 'string' },
      budget: { type: 'string' },
      sources: { type: 'boolean' },
      check: { type: 'boolean' },
      force: { type: 'boolean' },
      'list-threads': { type: 'boolean' },
      'thread-a': { type: 'string' },
      'thread-b': { type: 'string' },
    },
  })
  if (values.help) {
    console.log(help)
    process.exit()
  }
  check(files.length === 1 || files.length === 2, help)
  check(['json', 'html', 'md'].includes(values.format), 'Use --format json, html or md')
  check(!values['thread-b'] || files[1], '--thread-b requires B')
  const limits = values.budget
    ? budgetOf(JSON.parse(readFileSync(values.budget, 'utf8').replace(/^\uFEFF/, '')))
    : defaultBudget
  const pair: Pair = {
    a: { label: basename(files[0]), analysis: readTrace(files[0], values['thread-a']) },
    b: files[1]
      ? { label: basename(files[1]), analysis: readTrace(files[1], values['thread-b']) }
      : undefined,
    budget: limits,
  }
  const p = shareable(pair, !values.sources)
  let body = ''
  if (values['list-threads']) {
    body =
      JSON.stringify(
        [pair.a, pair.b]
          .filter((x) => !!x)
          .map((x) => ({ selected: x.analysis.thread, threads: x.analysis.threads })),
        null,
        2,
      ) + '\n'
  } else if (values.format === 'html') {
    const source = readFileSync(new URL('./FrameSift.html', import.meta.url), 'utf8')
    body = source.replace(
      /(<script id="fs-data" type="application\/json">)[\s\S]*?<\/script>/,
      (_, prefix) => prefix + serialize(p) + '</script>',
    )
    check(body !== source, 'Web template missing or invalid')
  } else if (values.format === 'md') body = markdown(p)
  else body = JSON.stringify(summary(p), null, 2) + '\n'
  if (values.out) {
    const { realpathSync, existsSync } = await import('node:fs')
    if (existsSync(values.out)) {
      const dst = realpathSync(values.out)
      const inputs = values.budget ? [...files, values.budget] : files
      check(
        inputs.every((f) => realpathSync(f) !== dst),
        'Cannot replace an input file',
      )
    }
    writeFileSync(values.out, body, { flag: values.force ? 'w' : 'wx' })
  } else process.stdout.write(body)
  if (values.check && !summary(pair).pass) process.exitCode = 2
} catch (e) {
  console.error('FrameSift:', e instanceof Error ? e.message : String(e))
  process.exitCode = 1
}

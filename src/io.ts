import { readFileSync, statSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { check, maxBytes } from './model.ts'
import { analyze, parseText } from './trace.ts'

export function readTrace(file: string, thread?: string) {
  const info = statSync(file)
  check(info.isFile() && info.size <= maxBytes, '请选择不超过 128 MiB 的普通文件')
  let bytes: Buffer = readFileSync(file)
  if (bytes[0] === 31 && bytes[1] === 139) bytes = gunzipSync(bytes, { maxOutputLength: maxBytes })
  return analyze(parseText(bytes.toString('utf8')), thread)
}

import { maxBytes, check } from './model.ts'
import { analyze, parseText } from './trace.ts'
async function decompress(file: File) {
  check(file.size <= maxBytes, '文件超过 128 MiB，请缩短录制区间')
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  let stream = file.stream()
  if (head[0] === 31 && head[1] === 139) {
    check('DecompressionStream' in self, '此浏览器不支持 Gzip 解压，请先解压为 JSON')
    stream = stream.pipeThrough(new DecompressionStream('gzip'))
  }
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = '',
    n = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > maxBytes) {
      await reader.cancel()
      throw new Error('记录解压后超过 128 MiB，请缩短录制区间')
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}
self.onmessage = async (e: MessageEvent<{ file: File; thread?: string }>) => {
  try {
    const data = parseText(await decompress(e.data.file))
    const result = analyze(data, e.data.thread)
    self.postMessage({ result })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '解析失败' })
  }
}

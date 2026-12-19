const album = document.getElementById('album')
const score = document.getElementById('score')
const items = Array.from({ length: 600 }, (_, i) => {
  const card = document.createElement('div')
  card.className = 'photo'
  card.style.setProperty('--h', String([162, 215, 30, 265, 192][(i * 7 + Math.floor(i / 9)) % 5] + (i % 19)))
  card.append(document.createElement('span'), document.createElement('em'))
  card.firstChild.textContent = String(i + 1).padStart(3, '0')
  album.append(card)
  return card
})
const widthAt = (index, pass) => 64 + ((index * 37 + pass * 13) % 63)

function interleaveWritesAndReads(cards, pass) {
  let checksum = 0
  cards.forEach(function resizeOne(card, index) {
    card.style.width = widthAt(index, pass) + 'px'
    const width = card.offsetWidth
    card.lastChild.style.transform = 'scaleX(' + width / 130 + ')'
    checksum += width
  })
  return checksum
}

function batchWritesThenRead(cards, pass) {
  cards.forEach((card, index) => {
    card.style.width = widthAt(index, pass) + 'px'
  })
  const widths = cards.map((card) => card.offsetWidth)
  cards.forEach((card, index) => {
    card.lastChild.style.transform = 'scaleX(' + widths[index] / 130 + ')'
  })
  return widths.reduce((total, value) => total + value, 0)
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function run(mode) {
  if (window.busy) return
  window.busy = true
  document.querySelectorAll('button').forEach((button) => (button.disabled = true))
  score.textContent = '正在排版…'
  for (const card of items) {
    card.style.width = ''
    card.lastChild.style.transform = ''
  }
  await wait(160)
  const layout = mode === 'fast' ? batchWritesThenRead : interleaveWritesAndReads
  const samples = []
  let checksum = 0
  performance.mark('framesift:start')
  for (const [pass, count] of [60, 185, 320, 120].entries()) {
    await wait(90)
    const before = performance.now()
    checksum += layout(items.slice(0, count), pass)
    samples.push(performance.now() - before)
  }
  await wait(100)
  performance.mark('framesift:end')
  score.textContent =
    '四轮脚本共 ' + samples.reduce((a, b) => a + b, 0).toFixed(1) + ' ms · 校验和 ' + checksum
  document.querySelectorAll('button').forEach((button) => (button.disabled = false))
  window.busy = false
  return { checksum, samples }
}
document.getElementById('slow').onclick = () => run('slow')
document.getElementById('fast').onclick = () => run('fast')
window.run = run

const $ = (s) => document.querySelector(s)
const status = $('footer')
const editor = $('textarea')
const files = ['Page.tsx', 'Card.tsx']
const read = async (name) => (await fetch(name)).text()
const [page, card, template, runtime] = await Promise.all(
  [...files, 'preview.html', 'runtime.js'].map(read),
)
const defaults = { 'Page.tsx': page, 'Card.tsx': card }
let sources = JSON.parse(localStorage.getItem('lab.sources')) ?? { ...defaults }
let current = files[0]
function select(i) {
  current = files[i]
  editor.value = sources[current]
  $('#page').classList.toggle('active', !i)
  $('#card').classList.toggle('active', !!i)
}
select(0)
$('#page').onclick = () => select(0)
$('#card').onclick = () => select(1)
editor.oninput = () => {
  sources[current] = editor.value
  localStorage.setItem('lab.sources', JSON.stringify(sources))
}
const sdk = `
export function query(id) {
  if(id!=='field-notes') throw Error('Unknown collection: '+id)
  return [
    {id:'01',title:'退潮以后的礁石',text:'海水从石缝里退去，留下三座掌心大小的湖。'},
    {id:'02',title:'雾里的灯塔',text:'每隔十二秒，雾里就亮起一小片橙色。'},
    {id:'03',title:'渡轮的最后一班',text:'甲板上的风比去时柔和，身后的岛渐渐变成一条线。'}
  ]
}`
let worker, frame, timer, report
function finish(error) {
  clearTimeout(timer)
  $('#run').disabled = false
  status.className = error ? 'error' : ''
  status.textContent = error ? String(error) : report
}
window.onmessage = (e) => {
  if (frame && e.source === frame.contentWindow) finish(e.data.error)
}
function run() {
  if ($('#run').disabled) return
  $('#run').disabled = true
  frame = null
  const start = performance.now()
  status.textContent = '浏览器正在准备模块…'
  timer = setTimeout(() => {
    worker?.terminate()
    worker = null
    finish('预览超时')
  }, 20000)
  worker ??= new Worker('./worker.js', { type: 'module' })
  worker.onerror = (e) => {
    finish(e.message || 'Worker failed')
    worker.terminate()
    worker = null
  }
  worker.onmessage = ({ data }) => {
    if (data.error) return finish(data.error)
    report =
      '转译准备 ' +
      Math.round(performance.now() - start) +
      ' ms  ·  缓存 ' +
      data.hits +
      '/2  ·  主 Worker 累计载入 ' +
      Math.round(data.bytes / 1024) +
      ' KiB'
    frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.title = 'Preview'
    const target = frame
    target.addEventListener(
      'load',
      () => target.contentWindow?.postMessage({ modules: data.modules, runtime, sdk }, '*'),
      { once: true },
    )
    frame.srcdoc = template
    $('#view').replaceChildren(frame)
  }
  worker.postMessage(sources)
}
$('#run').onclick = run
$('#reset').onclick = () => {
  sources = { ...defaults }
  localStorage.removeItem('lab.sources')
  select(0)
  run()
}
editor.onkeydown = (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault()
    run()
  }
}

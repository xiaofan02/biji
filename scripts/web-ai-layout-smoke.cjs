const { app, BrowserWindow, globalShortcut } = require('electron')
const { once } = require('node:events')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const assert = require('node:assert/strict')
process.env.MOQI_TEST_USER_DATA = mkdtempSync(join(tmpdir(), 'moqi-layout-'))
BrowserWindow.prototype.show = () => {}
BrowserWindow.prototype.focus = () => {}
globalShortcut.register = () => true
// Use real native child views, but do not contact providers or sign in.
app.on('web-contents-created', (_, wc) => {
  const load = wc.loadURL.bind(wc)
  wc.loadURL = (url, opts) => load(url.startsWith('https:') ? 'about:blank' : url, opts)
})
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function test() {
  const ready = once(app, 'browser-window-created')
  require('../app-build/main/index.js')
  const [, win] = await ready
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  await once(wc, 'did-finish-load')
  const js = (code) => wc.executeJavaScript(code)
  const wait = async (fn) => {
    for (let n = 0; n < 75; n++) {
      if (await fn()) return
      await delay(80)
    }
    throw Error(String(fn))
  }
  await wait(() => js('!!document.querySelector(\'[title^="网页 AI 中心"]\')'))
  await js(
    'window.requestAnimationFrame=fn=>setTimeout(()=>fn(performance.now()),16);window.cancelAnimationFrame=clearTimeout;document.querySelector(\'[title^="网页 AI 中心"]\').click()'
  )
  await wait(() => js("!!document.querySelector('.context-menu-item')"))
  await js("[...document.querySelectorAll('.context-menu-item')].find(b=>b.innerText.includes('豆包')).click()")
  const child = () => win.contentView.children.find((v) => v.webContents && v.webContents !== wc)
  async function check() {
    await delay(800)
    await wait(() => !!child())
    const rect = await js("document.querySelector('.web-ai-view-host').getBoundingClientRect().toJSON()")
    const actual = child().getBounds()
    const zoom = wc.getZoomFactor()
    for (const key of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(actual[key] - rect[key] * zoom) < 2, JSON.stringify({ zoom, key, actual, rect }))
    }
    console.log('Aligned', zoom, actual)
  }
  for (const zoom of [1, 1.1, 0.8, 1.25]) {
    wc.setZoomFactor(zoom)
    await check()
  }
  win.setContentSize(1180, 800)
  await check()
  const old = child()
  await js(
    "const sel=document.querySelector('.web-ai-provider-select');sel.value='gemini';sel.dispatchEvent(new Event('change',{bubbles:true}))"
  )
  await check()
  assert.notEqual(child(), old)
  await js("document.querySelector('.pane:has(.web-ai-panel) .pane-actions button').click()")
  await check()
  await js("document.querySelector('.pane:has(.web-ai-panel) [title=关闭面板]').click()")
  await wait(() => !child())
}
setTimeout(() => app.exit(2), 30000)
test().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  }
)

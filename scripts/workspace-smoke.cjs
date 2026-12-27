const { app, BrowserWindow, globalShortcut, dialog, Menu } = require('electron')
const { once } = require('node:events')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const root = fs.mkdtempSync(join(require('node:os').tmpdir(), 'moqi-ws-'))
process.env.MOQI_TEST_USER_DATA = root
const first = join(root, 'BijiNotes'),
  second = join(root, '第二目录')
for (const path of [first, second]) {
  fs.mkdirSync(join(path, 'folder'), { recursive: true })
  fs.writeFileSync(join(path, 'folder', 'original.txt'), 'test')
}
BrowserWindow.prototype.show = () => {}
BrowserWindow.prototype.focus = () => {}
globalShortcut.register = () => true
dialog.showOpenDialog = async () => ({ filePaths: [second], canceled: false })
async function test() {
  const ready = once(app, 'browser-window-created')
  require('../app-build/main/index.js')
  const [, win] = await ready
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  await once(wc, 'did-finish-load')
  const js = (code) => wc.executeJavaScript(code)
  const wait = async (code) => {
    for (let n = 0; n < 80; n++) {
      if (await js(code)) return
      await new Promise((r) => setTimeout(r, 80))
    }
    throw Error(code + ' ' + (await js('document.body.innerText.slice(-450)')))
  }
  const menu = Menu.getApplicationMenu().items.find((i) => i.label === '文件').submenu
  const shortcut = (key) => {
    const item = menu.items.find((i) => i.accelerator === 'CmdOrCtrl+Alt+' + key)
    assert.ok(item)
    item.click()
  }
  const go = async (run, path) => {
    const done = once(wc, 'did-finish-load')
    await run()
    await done
    await wait("!!document.querySelector('.workspace-trigger')")
    assert.equal(await js('window.biji.fs.workspace()'), path)
  }
  await wait("document.querySelectorAll('.tree-row').length===2")
  await js("document.querySelector('.tree-row').click()")
  await js(
    "document.querySelector('.sidebar .resizer').dispatchEvent(new PointerEvent('pointerdown',{clientX:100,bubbles:true}));window.dispatchEvent(new PointerEvent('pointermove',{clientX:160}));window.dispatchEvent(new PointerEvent('pointerup'))"
  )
  await js('document.querySelector(\'[title="笔记与远程终端左右分屏"]\').click()')
  await wait("!!document.querySelector('.term-layout')")
  await js(
    "const s=document.querySelector('.term-layout');s.value='四格';s.dispatchEvent(new Event('change',{bubbles:true}))"
  )
  shortcut('W')
  await wait("!!document.querySelector('.ws-add')")
  await js("document.querySelector('.ws-add').click()")
  await wait("document.querySelectorAll('.ws-select').length===2")
  await js("window.biji.settings.set('workflows',[{name:'only-first'}])")
  await go(() => js("document.querySelectorAll('.ws-select')[1].click()"), second)
  await wait("document.querySelectorAll('.tree-row').length===2")
  assert.equal(await js("document.querySelector('.sidebar').style.width"), '260px')
  assert.equal(await js("window.biji.settings.get('syncIntervalHours')"), 0)
  assert.deepEqual(await js("window.biji.settings.get('workflows')"), [])
  assert.equal(await js("!!document.querySelector('.term-panel')"), false)
  await go(() => shortcut('1'), first)
  await wait("document.querySelector('.term-layout')?.value==='四格'")
  assert.equal(await js("document.querySelector('.sidebar').style.width"), '320px')
  assert.equal(await js("window.biji.settings.get('syncIntervalHours')"), 1)
  assert.equal(await js("window.biji.settings.get('workflows').then(x=>x[0].name)"), 'only-first')
  assert.equal(await js("document.querySelectorAll('.tree-row').length"), 1)
  fs.renameSync(second, second + '-moved')
  shortcut('2')
  await wait("document.body.innerText.includes('目录不可访问')")
  assert.equal(await js('window.biji.fs.workspace()'), first)
  fs.renameSync(second + '-moved', second)
  await js("document.querySelector('.workspace-trigger').click()")
  await wait("!!document.querySelector('.ws-forget')")
  await js("document.querySelector('.ws-forget').click()")
  await wait("document.querySelectorAll('.ws-select').length===1")
  assert.equal(fs.readFileSync(join(second, 'folder', 'original.txt'), 'utf8'), 'test')
  console.log(
    'Workspace switch, menu shortcuts, layout restore, sync defaults, missing directory and forget passed'
  )
}
setTimeout(() => app.exit(2), 40000)
test().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  }
)

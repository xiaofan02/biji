// Run after build with electron scripts/desktop-smoke.cjs. No real desktops.
const {app, BrowserWindow, globalShortcut} = require('electron')
const net = require('node:net')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { once, EventEmitter } = require('node:events')
process.env.MOQI_TEST_USER_DATA = mkdtempSync(join(tmpdir(), 'moqi-view-'))
BrowserWindow.prototype.show = () => {}
BrowserWindow.prototype.focus = () => {}
globalShortcut.register = () => true
const {spawn} = require('node:child_process')
let launch
require('node:child_process').spawn = (path,args,...rest) => {
  if (!/mstsc\.exe$|\/usr\/bin\/open/i.test(path)) return spawn(path,args,...rest)
  launch = args
  const child = new EventEmitter()
  child.unref = () => {}
  process.nextTick(() => { child.emit('spawn'); child.emit('exit',0) })
  return child
}
const server = net.createServer(socket => {
  let stage = 0
  socket.write('RFB 003.008\n')
  socket.on('data', data => {
    if (stage === 0) {
      assert.equal(data.toString(), 'RFB 003.008\n')
      socket.write(Buffer.from([1,1]))
    } else if (stage === 1) socket.write(Buffer.alloc(4))
    else if (stage === 2) {
      const header = Buffer.from([0,16,0,16,32,24,0,1,0,255,0,255,0,255,16,8,0,0,0,0,0,0,0,2,65,66])
      socket.write(header)
    } else if (stage === 3) {
      const frame = Buffer.from([0,0,0,1,0,0,0,0,0,16,0,16,0,0,0,0])
      socket.write(Buffer.concat([frame,Buffer.alloc(1024,255)]))
    } else if (data[0] === 4 && data.length % 8 === 0) receivedKeys = true
    stage++
  })
})
let receivedKeys = false
const delay = ms => new Promise(resolve => setTimeout(resolve,ms))
async function test() {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const ready = once(app, 'browser-window-created')
  require('../app-build/main/index.js')
  const [,win] = await ready
  const wc = win.webContents
  wc.on('console-message', (_,level,msg) => { if (level >= 2) console.log(msg.slice(0,250)) })
  await once(wc, 'did-finish-load')
  const js = code => wc.executeJavaScript(code)
  const wait = async code => {
    for (let i=0; i<70; i++) {
      if (await js(code)) return
      await delay(100)
    }
    throw Error(code + ' ' + await js("document.body.innerText.slice(-350)"))
  }
  await wait("!!document.querySelector('[title=远程终端]')")
  await js("document.querySelector('[title=远程终端]').click()")
  await wait("!!document.querySelector('.term-tabs button.term-tab')")
  await js("document.querySelector('.term-tabs button.term-tab').click()")
  await wait("!!document.querySelector('.desktop-form')")
  await assert.rejects(js("window.biji.desktop.rdp('/bad',3389)"))
  assert.equal(launch,undefined)
  if (process.platform === 'win32') {
    await js("window.biji.desktop.rdp('127.0.0.1',3390)")
    assert.deepEqual(launch,['/v:127.0.0.1:3390','/prompt'])
  }
  await js("document.querySelectorAll('.desktop-form button')[1].click()")
  await js("window.fill = (i,value) => {const el=document.querySelectorAll('.desktop-form input')[i]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value); el.dispatchEvent(new Event('input',{bubbles:true}))};true")
  await js("fill(0,'127.0.0.1');fill(1,'" + server.address().port + "')")
  await js("document.querySelector('.desktop-form').requestSubmit()")
  await wait("!!document.querySelector('.desktop-top input:checked')")
  await wait("Array.from(document.querySelectorAll('.desktop-screen canvas')).some(c=>c.width===16 && c.getContext('2d').getImageData(0,0,1,1).data[0]===255)")
  await js("document.querySelector('.desktop-top input').click()")
  await js("document.querySelector('.desktop-top button').click()")
  await delay(250)
  assert(receivedKeys)
  await js("document.querySelectorAll('.desktop-top button')[1].click()")
  await wait("!!document.querySelector('.desktop-form')")
  console.log('RDP validation/launch stub and loopback VNC screen, view-only default, keys, disconnect passed')
}
setTimeout(()=>app.exit(2),25000)
test().then(()=>app.exit(0),e=>{ console.error(e);app.exit(1) })

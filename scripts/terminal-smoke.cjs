// Run after build with electron scripts/terminal-smoke.cjs. No real desktops.
const { app, BrowserWindow, globalShortcut } = require('electron')
const net = require('node:net')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { once } = require('node:events')
process.env.MOQI_TEST_USER_DATA = mkdtempSync(join(tmpdir(), 'moqi-view-'))
BrowserWindow.prototype.show = () => {}
BrowserWindow.prototype.focus = () => {}
globalShortcut.register = () => true

const sessions = []
const server = net.createServer((socket) => {
  sessions.push(socket)
  socket.received = ''
  socket.on('data', (b) => {
    socket.received += b.toString()
    socket.write(b)
  })
  setTimeout(
    () => socket.write('Error Down\\r\\nrouter#show interfaces'.replaceAll('\\r', '\r').replaceAll('\\n', '\n')),
    350
  )
})
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function test() {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const ready = once(app, 'browser-window-created')
  const folder = join(process.env.MOQI_TEST_USER_DATA, 'BijiNotes')
  require('node:fs').mkdirSync(folder)
  require('node:fs').writeFileSync(
    join(folder, 'test.bnote'),
    JSON.stringify({
      schema: 'biji-doc',
      title: 'test',
      blocks: [
        { type: 'paragraph', content: '笔记测试 password: fake-secret' },
        { type: 'codeBlock', content: 'first\n\nthird' },
        { type: 'codeBlock', content: 'fourth' }
      ]
    })
  )
  require('node:fs').writeFileSync(
    join(process.env.MOQI_TEST_USER_DATA, 'biji-settings.json'),
    JSON.stringify({
      aiProviders: [{ id: 'mock', name: '模拟模型', type: 'custom', model: 'local' }],
      activeProvider: 'mock'
    })
  )
  require('../app-build/main/index.js')
  const [, win] = await ready
  const { ipcMain } = require('electron')
  const requests = []
  ipcMain.removeHandler('ai:chat')
  ipcMain.handle('ai:chat', (_, payload) => {
    requests.push(payload.messages)
    return {
      text: payload.messages[0].content.includes('shell')
        ? '\x60\x60\x60shell\nshow clock\n\x60\x60\x60'
        : '模拟回答'
    }
  })
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  wc.on('console-message', (_, level, msg) => {
    if (level >= 2) console.log(msg.slice(0, 250))
  })
  await once(wc, 'did-finish-load')
  const js = (code) => wc.executeJavaScript(code)
  const wait = async (code) => {
    for (let i = 0; i < 70; i++) {
      if (await js(code)) return
      await delay(100)
    }
    throw Error(
      code +
        ' ' +
        sessions.length +
        JSON.stringify(
          await js(
            "[...document.querySelectorAll('.term-session,.term-host,.xterm')].map(x=>[x.className,x.clientWidth,x.clientHeight])"
          )
        )
    )
  }
  await wait("!!document.querySelector('[title=远程终端]')")
  await wait("!!document.querySelector('.tree-row')")
  await js("document.querySelector('.tree-row').click()")
  await wait("!!document.querySelector('.doc-links-trigger')")
  await wait("document.querySelector('.document-stats')?.textContent === '字数 7 · 代码 4 行'")
  await js("document.querySelector('.ctx-open').click()")
  await wait("!!document.querySelector('.ctx-send')")
  assert.equal(requests.length, 0)
  await js("document.querySelector('.ctx-send').click()")
  await wait("!!document.querySelector('.ctx-save')")
  assert.match(requests[0][1].content, /笔记测试/)
  assert.doesNotMatch(requests[0][1].content, /fake-secret/)
  await js("document.querySelector('.ctx-save').click()")
  await wait("document.querySelector('.bn-editor').innerText.includes('模拟回答')")
  await wait("document.querySelector('.document-stats')?.textContent === '字数 15 · 代码 4 行'")
  await js("document.querySelector('.context-ai header button').click()")
  await js(`(()=>{
    const root=document.querySelector('.bn-editor')
    const nodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
    let node
    while(node=nodes.nextNode()){
      if(!node.textContent.startsWith('笔记测试'))continue
      window.getSelection().setBaseAndExtent(node,0,node,4)
      node.parentElement.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))
      break
    }
  })()`)
  await wait("!!document.querySelector('.context-menu-item')")
  await js(
    "[...document.querySelectorAll('.context-menu-item')].find(x=>x.innerText.includes('AI 处理选中文字')).click()"
  )
  await wait("document.querySelector('.context-ai label textarea')?.value==='笔记测试'")
  await js("document.querySelector('.context-ai header button').click()")
  await js(
    "window.requestAnimationFrame=fn=>setTimeout(()=>fn(performance.now()),16);window.cancelAnimationFrame=clearTimeout;document.querySelector('[title=远程终端]').click()"
  )
  await wait("!!document.querySelector('.term-tabs button.term-tab')")

  const port = server.address().port
  await js(
    `[1,2,3,4].forEach(i=>window.dispatchEvent(new CustomEvent('biji:terminal-connect',{detail:{kind:'telnet',cfg:{host:'127.0.0.1',port:${port}},name:'lab'+i,originId:'telnet:'+i}})))`
  )
  await js(
    "const s=document.querySelector('.term-layout');s.value='四格';s.dispatchEvent(new Event('change',{bubbles:true}))"
  )
  await wait("document.querySelectorAll('.term-status-connected').length===4")
  await wait(
    "new Set([...document.querySelectorAll('.term-session')].map(t=>t.offsetLeft+'-'+t.offsetTop)).size===4"
  )
  await wait("document.querySelectorAll('.xterm-decoration').length>=4")
  await js(
    `const tabs=document.querySelectorAll('.term-tab-name');const dt=new DataTransfer();['dragstart','drop'].forEach((ev,i)=>tabs[i].dispatchEvent(new DragEvent(ev,{bubbles:true,dataTransfer:dt})))`
  )
  await wait("document.querySelector('.term-tab-name').textContent==='lab2'")
  assert.equal(sessions.length, 4)
  await js("document.querySelectorAll('.term-tab-name')[2].click()")
  await js("window.dispatchEvent(new CustomEvent('biji:send-to-terminal',{detail:{text:'check'}}))")
  await delay(250)
  assert.deepEqual(
    sessions.map((s) => s.received),
    ['', '', 'check\\r', ''].map((s) => s.replace('\\r', '\r'))
  )
  await js(
    "Array.from(document.querySelectorAll('.term-session.selected button')).find(b=>b.textContent==='命令与关联').click()"
  )
  await wait("!!document.querySelector('.tools')")
  const click = (selector, label) =>
    js(`[...document.querySelectorAll('${selector} button')].find(b=>b.textContent.trim()==='${label}').click()`)
  await click('.tools', '笔记')
  await click('.tools', '关联当前笔记')
  await wait("!!document.querySelector('.tools .term-file-row')")
  await js("document.querySelector('.term-tab-name').click();document.querySelector('.doc-links-trigger').click()")
  await click('.doc-links-popover', '打开 lab3')
  await wait("document.querySelector('.term-session.selected').innerText.includes('lab3')")
  sessions[2].write('\r\nrouter#show version')
  await delay(250)
  await js(
    "document.querySelector('.term-session.selected .xterm-helper-textarea').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',code:'Enter',keyCode:13,which:13,cancelable:true}))"
  )
  await click('.tools', '历史')
  await wait("document.querySelector('.tools').innerText.includes('show version')")
  sessions[2].write('\r\nrouter#show v')
  await wait("!!document.querySelector('.term-hint')")
  await js(
    "document.querySelector('.term-session.selected .xterm-helper-textarea').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'/',altKey:true,cancelable:true}))"
  )
  await delay(250)
  assert.ok(sessions[2].received.endsWith('ersion'))
  await click('.tools', '命令')
  await js("document.querySelector('.tools .term-file-row').click()")
  await wait("document.querySelector('.tools textarea').value.includes('{{接口}}')")
  await js(
    "const el=document.querySelector('.tools label input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Gi0/1');el.dispatchEvent(new Event('input',{bubbles:true}))"
  )
  await wait("document.querySelector('.tools pre').textContent==='show interfaces Gi0/1'")
  await js("document.querySelector('.tools > button.primary').click()")
  await wait("document.querySelector('.paste-body textarea').value==='show interfaces Gi0/1'")
  assert.equal(sessions.filter((s) => s.received.includes('Gi0')).length, 0)
  await click('.paste-card', '取消')
  await js("document.querySelector('.term-session.selected .term-ask-btn').click()")
  await wait("!!document.querySelector('.ctx-send')")
  assert.equal(await js("!!document.querySelector('.modal-backdrop-full')"), false)
  const separated = () =>
    js(`(()=>{
    const main=document.querySelector('.term-main').getBoundingClientRect()
    const dock=document.querySelector('.term-ai-dock').getBoundingClientRect()
    return main.width>0 && main.height>0 && dock.width>0 && dock.height>0 &&
      (main.right<=dock.left+1 || main.bottom<=dock.top+1)
  })()`)
  assert.ok(await separated())
  await js("document.querySelector('.term-panel').style.width='440px'")
  assert.ok(await separated())
  await js("document.querySelector('.term-panel').style.width=''")
  await js("document.querySelector('.pane:has(.term-panel) .pane-actions button').click()")
  await wait("document.querySelector('.term-body').clientWidth > 860")
  await wait("document.querySelector('.term-ai-dock').clientWidth > 240")
  assert.ok(
    await js(
      "document.querySelector('.term-main').getBoundingClientRect().right <= document.querySelector('.term-ai-dock').getBoundingClientRect().left + 1"
    )
  )
  sessions[2].write('\r\nnew-output')
  await delay(300)
  await js("document.querySelector('.ctx-refresh').click()")
  await wait("document.querySelector('.context-ai label textarea').value.includes('new-output')")
  assert.equal(requests.length, 1)
  await click('.context-ai', '生成命令')
  await js(
    "const q=document.querySelector('.context-ai > textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(q,'查看时间');q.dispatchEvent(new Event('input',{bubbles:true}))"
  )
  await js("document.querySelector('.term-tab-name').click()")
  await wait("document.querySelector('.term-ai-dock').clientWidth===0")
  await js("document.querySelectorAll('.term-tab-name')[2].click()")
  await wait("document.querySelector('.context-ai > textarea').value==='查看时间'")
  await js("document.querySelector('.ctx-send').click()")
  await wait("!!document.querySelector('.ctx-paste')")
  assert.doesNotMatch(requests[1][1].content, /笔记测试/)
  await js("document.querySelector('.ctx-paste').click()")
  await wait("document.querySelector('.paste-body textarea').value==='show clock'")
  assert.ok(sessions.every((s) => !s.received.includes('show clock')))
  await click('.paste-card', '取消')
  await click('.context-ai', '关闭')
  await wait("document.querySelector('.term-ai-dock').clientWidth===0")
  console.log('Docked terminal AI layout, refresh, draft switching and close passed')
  console.log('Mock AI note redaction, append, session isolation and no automatic execution passed')
  console.log(
    'Terminal grid, drag reorder, highlights, target isolation, note return, history completion and template preview passed'
  )
}
setTimeout(() => app.exit(2), 45000)
test().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  }
)

import { app, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { isIP, Socket } from 'node:net'
import { join } from 'node:path'

export function endpoint(host: string, port: number) {
  if (typeof host !== 'string' || !Number.isInteger(port) || port < 1 || port > 65535 ||
      host.length > 253 || (!isIP(host) && !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))))
    throw Error('请输入有效的 IP 或域名，端口范围为 1–65535')
  return (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port
}

export function registerDesktop() {
  ipcMain.handle('desktop:rdp', async (_, host: string, port: number) => {
    const target = endpoint(host, port)
    const win = process.platform === 'win32'
    if (!win && process.platform !== 'darwin') throw Error('此系统请使用 VNC')
    const file = win ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'mstsc.exe') : '/usr/bin/open'
    const args = win ? ['/v:' + target, '/prompt'] : ['rdp://full%20address=s:' + target]
    await new Promise<void>((resolve, reject) => {
      const child = spawn(file, args, { stdio: 'ignore', shell: false })
      child.once('error', reject)
      if (win) child.once('spawn', () => { child.unref(); resolve() })
      else child.once('exit', code => code === 0 ? resolve() : reject(Error('请安装支持 RDP 的 Windows App')))
    })
  })

  // Private binary channel per viewer. No local WebSocket listener.
  const sockets = new Map<string, Socket>()
  ipcMain.handle('desktop:vnc', (event, id: string, host: string, port: number) => {
    endpoint(host, port)
    const wc = event.sender
    const key = wc.id + '/' + id
    if (!/^[a-f0-9-]{36}$/.test(id) || sockets.has(key)) throw Error('桌面连接标识无效')
    const sock = new Socket()
    sockets.set(key, sock)
    const close = () => { sock.destroy() }
    wc.once('destroyed', close)
    wc.once('did-start-loading', close)
    const send = (state: string, value?: Buffer | string) => {
      if (!wc.isDestroyed()) wc.send('desktop:event:' + id, state, value)
    }
    let reason = ''
    sock.setTimeout(12000, () => { reason = '连接超时'; close() })
    sock.on('error', err => { reason = err.message })
    sock.on('close', () => {
      sockets.delete(key)
      wc.removeListener('destroyed', close)
      wc.removeListener('did-start-loading', close)
      send('close', reason)
    })
    sock.on('data', data => send('data', data))
    sock.connect(port, host, () => {
      sock.setNoDelay()
      sock.setTimeout(0)
      send('open')
    })
  })
  ipcMain.on('desktop:write', (event, id: string, bytes?: Uint8Array) => {
    const socket = sockets.get(event.sender.id + '/' + id)
    if (!socket) return
    if (bytes instanceof Uint8Array && bytes.length <= 1024 * 1024) socket.write(bytes)
    else socket.destroy()
  })
  app.on('before-quit', () => sockets.forEach(socket => socket.destroy()))
}

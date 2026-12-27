import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { ipc } from '@/lib/ipc'

const bridge = ipc.desktop

class ViewerChannel {
  id = crypto.randomUUID()
  protocol = ''
  binaryType = 'arraybuffer'
  readyState = 0
  onopen = () => {}
  onerror = () => {}
  onmessage = (_event: { data: ArrayBuffer }) => {}
  onclose = (_event: { code: number; reason: string }) => {}
  off = bridge.listen(this.id, (type, payload) => {
    if (type === 'open') {
      this.readyState = 1
      this.onopen()
    } else if (type === 'data' && payload && typeof payload !== 'string') {
      this.onmessage({ data: new Uint8Array(payload).buffer })
    } else if (type === 'close') {
      this.readyState = 3
      this.off()
      this.onclose({ code: payload ? 1006 : 1000, reason: String(payload || '') })
    }
  })
  send(data: Uint8Array) { bridge.write(this.id, data) }
  close() {
    if (this.readyState >= 2) return
    this.readyState = 2
    bridge.write(this.id)
  }
  dispose() { this.close(); this.off() }
}

export function Desktop({ initialHost, close, active }: { initialHost: string; close: () => void; active: boolean }) {
  const [rdp, protocol] = useState(bridge.platform === 'win32')
  const [host, setHost] = useState(initialHost)
  const [port, setPort] = useState(rdp ? '3389' : '5900')
  const [locked, lock] = useState(true)
  const [state, setState] = useState<'idle' | 'starting' | 'online'>('idle')
  const [notice, info] = useState('')
  const [fields, ask] = useState<string[]>([])
  const screen = useRef<HTMLDivElement>(null)
  const viewer = useRef<RFB | null>(null)
  const channel = useRef<ViewerChannel | null>(null)

  function cleanup() {
    const current = viewer.current
    viewer.current = null
    current?.disconnect()
    channel.current?.dispose()
    channel.current = null
  }
  useEffect(() => cleanup, [])
  useEffect(() => {
    if (!active && viewer.current) {
      viewer.current.viewOnly = true
      lock(true)
    }
  }, [active])
  useEffect(() => {
    if (state !== 'starting' || fields.length || rdp) return
    const timer = window.setTimeout(() => disconnect('VNC 握手超时，请检查端口。'), 25000)
    return () => window.clearTimeout(timer)
  }, [state, fields, rdp])
  function disconnect(message = '') {
    cleanup()
    ask([])
    setState('idle')
    info(message)
    lock(true)
  }

  async function connect() {
    setState('starting')
    info('')
    try {
      if (rdp) {
        await bridge.rdp(host.trim(), Number(port))
        disconnect('已请求打开系统 RDP 客户端，请在客户端中登录。')
        return
      }
      const wire = channel.current = new ViewerChannel()
      const { default: Client } = await import('@novnc/novnc')
      if (!screen.current || channel.current !== wire) return
      const client = viewer.current = new Client(screen.current, wire, { shared: true })
      client.scaleViewport = true
      client.viewOnly = locked
      client.addEventListener('serververification', () => {
        if (viewer.current === client) disconnect('暂不支持需要额外服务器验证的 VNC 认证方式。')
      })
      client.addEventListener('credentialsrequired', event => {
        if (viewer.current === client) ask((event as CustomEvent).detail.types)
      })
      client.addEventListener('connect', () => {
        if (viewer.current === client) setState('online')
      })
      client.addEventListener('disconnect', event => {
        if (viewer.current !== client) return
        const reason = (event as CustomEvent).detail.clean ? '连接已关闭' : 'VNC 连接失败或中断，请检查服务、认证方式及端口。'
        disconnect(reason)
      })
      await bridge.connect(wire.id, host.trim(), Number(port))
    } catch (e) { disconnect((e as Error).message) }
  }

  return <div className="desktop-view">
    <div className="desktop-top">
      <strong>{rdp ? 'RDP' : 'VNC'} · {state === 'idle' ? '远程桌面' : host + ' · ' + port}</strong>
      {state === 'online' && <>
        <label><input type="checkbox" checked={locked} onChange={e => {
          lock(e.target.checked)
          if (viewer.current) {
            viewer.current.viewOnly = e.target.checked
            viewer.current.focus()
          }
        }} /> 仅查看</label>
        {!locked && <button className="btn" onClick={() => viewer.current?.sendCtrlAltDel()}>Ctrl+Alt+Del</button>}
      </>}
      {state !== 'idle' && <button className="btn" onClick={() => disconnect()}>断开</button>}
      <button className="btn" onClick={close}>关闭桌面</button>
    </div>
    {state === 'idle' && <form className="desktop-form" onSubmit={e => { e.preventDefault(); void connect() }}>
      <h3>连接远程桌面</h3>
      <div className="term-tool-actions">{[true, false].map(isRdp =>
        <button key={String(isRdp)} type="button" className={'btn' + (rdp === isRdp ? ' primary' : '')} onClick={() => {
          protocol(isRdp); setPort(isRdp ? '3389' : '5900'); info('')
        }}>{isRdp ? 'RDP · 系统客户端' : 'VNC · 内嵌'}</button>)}</div>
      <label>主机地址<input placeholder="IP 或域名" value={host} onChange={e => setHost(e.target.value)} required /></label>
      <label>端口<input type="number" min="1" max="65535" required value={port} onChange={e => setPort(e.target.value)} /></label>
      <p>{rdp ? '登录由系统客户端处理。macOS 需安装支持 rdp:// 的客户端。' :
        '默认仅查看。普通 VNC 可能未加密，请仅在可信网络使用，或通过 SSH 转发后连接 127.0.0.1。'}</p>
      {notice && <div role="status">{notice}</div>}
      <button className="btn primary">{rdp ? '打开远程桌面客户端' : '连接 VNC'}</button>
    </form>}
    {state === 'starting' && !fields.length && <p>正在连接…</p>}
    {fields.length > 0 && <form className="desktop-form" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      const credentials = new FormData(event.currentTarget)
      ask([])
      viewer.current?.sendCredentials(Object.fromEntries(fields.map(key => [key, String(credentials.get(key) || '')])))
    }}>
      <strong>VNC 身份验证</strong>
      {fields.map(key => <label key={key}>{key === 'username' ? '用户名' : key === 'target' ? '目标' : '密码'}
        <input type={key === 'password' ? 'password' : 'text'} name={key} required autoComplete="off" /></label>)}
      <button className="btn primary">登录</button>
    </form>}
    <div className="desktop-screen" ref={screen} style={{display: state === 'idle' ? 'none' : 'block'}} />
  </div>
}

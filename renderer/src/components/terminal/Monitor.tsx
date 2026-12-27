import { useEffect, useState } from 'react'
import { ipc } from '@/lib/ipc'

type Sample = Awaited<ReturnType<typeof ipc.ssh.monitor>>
const size = (kb: number) => kb >= 1048576 ? (kb / 1048576).toFixed(1) + ' GiB' : (kb / 1024).toFixed(0) + ' MiB'
const speed = (n: number | null) => n == null ? '—' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB/s' : (n / 1048576).toFixed(2) + ' MiB/s'

function Meter({ name, percent, detail }: { name: string; percent: number | null; detail?: string }) {
  return <section className="metric">
    <div className="term-tool-head"><strong>{name}</strong><b>{percent == null ? '—' : percent.toFixed(1) + '%'}</b></div>
    <div className="metric-track"><div style={{width: Math.min(100, percent || 0) + '%', background: (percent || 0) > 90 ? '#db8334' : 'var(--accent)'}} /></div>
    {detail && <small>{detail}</small>}
  </section>
}

export function Monitor({ id, close }: { id: string; close: () => void }) {
  const [paused, pause] = useState(false)
  const [error, fail] = useState('')
  const [data, update] = useState<Sample>()
  const [stamp, stampAt] = useState('')
  const [retry, restart] = useState(0)
  useEffect(() => {
    if (paused) return
    let cancelled = false
    let timer = 0
    const tick = async () => {
      try {
        const result = await ipc.ssh.monitor(id)
        if (cancelled) return
        update(result)
        stampAt(new Date().toLocaleTimeString())
        timer = window.setTimeout(tick, 3000)
      } catch (e) {
        if (!cancelled) fail((e as Error).message)
      }
    }
    void tick()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [id, paused, retry])
  return <aside className="term-tool-pane">
    <div className="term-tool-head"><strong>Linux 资源监控</strong><button className="btn" onClick={close}>收起</button></div>
    {error ? <><p role="alert">{error}</p><button className="btn" onClick={() => { fail(''); restart(retry + 1) }}>重试</button></> :
      <div className="term-tool-head"><span>{paused ? '已暂停' : '每 3 秒刷新'} · {stamp || '采集中'}</span>
        <button className="btn" onClick={() => pause(!paused)}>{paused ? '继续' : '暂停'}</button></div>}
    {data && !error && <>
      <Meter name="CPU" percent={data.cpu} detail={data.cpu == null ? '等待第二次采样' : ''} />
      <Meter name="内存" percent={100 * data.used / data.memory} detail={size(data.used) + ' / ' + size(data.memory)} />
      <Meter name="磁盘  /" percent={data.disk && data.diskUsed != null ? 100 * data.diskUsed / data.disk : null} detail={data.disk && data.diskUsed != null ? size(data.diskUsed) + ' / ' + size(data.disk) : '无数据'} />
      <section className="metric"><strong>网络速率</strong>
        <p>↓ 接收　{speed(data.rx)}</p><p>↑ 发送　{speed(data.tx)}</p>
      </section>
    </>}
  </aside>
}

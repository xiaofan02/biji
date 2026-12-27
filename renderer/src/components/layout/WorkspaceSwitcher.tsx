import { useEffect, useState, useRef } from 'react'
import { ipc } from '@/lib/ipc'
import { useSync } from '@/lib/sync'
import { workflowBusy } from '@/lib/runWorkflow'
import { scheduledWorkflowBusy } from '@/lib/workflowScheduler'
import { useTabs } from '@/store/useTabs'
import { useSettings } from '@/store/useSettings'
import { confirm, useConfirm } from '@/store/useConfirm'
import { flushWorkflows } from '@/store/useWorkflows'
import { toast } from '@/store/useToast'
import { Icon } from '@/components/common/Icon'
import './workspace.css'

export const openWorkspaces = () => window.dispatchEvent(new Event('moqi:workspaces'))
const shortcut = navigator.platform.includes('Mac') ? '⌘⌥' : 'Ctrl+Alt+'
const name = (path: string) => path.split(/[\\/]/).pop() || path
function checkReady() {
  if (useTabs.getState().tabs.some((t) => t.modified)) throw Error('还有未保存的文档，请先保存再切换。')
  if (document.querySelector('.term-session[data-dirty]')) throw Error('请先保存或放弃远程文件修改。')
  if (workflowBusy() || scheduledWorkflowBusy() || document.querySelector('.terminal-execute-backdrop'))
    throw Error('请先结束工作流或关闭远程执行窗口。')
  const sync = useSync.getState()
  if (sync.status === 'syncing' || Object.values(sync.notes).some(n => n.status === 'syncing'))
    throw Error('正在同步，请稍后再切换。')
}
export function WorkspaceSwitcher() {
  const current = useSettings((s) => s.workspace)
  const [paths, setPaths] = useState<string[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const close = () => {
    if (!lock.current) setPaths(null)
  }
  const switchTo = async (path: string) => {
    if (lock.current) return
    if (path === useSettings.getState().workspace) return close()
    lock.current = true
    setBusy(true)
    try {
      checkReady()
      const pending = Object.values(useSync.getState().notes).some(
        (n) => n.status === 'pending' || n.status === 'error'
      )
      const sessions = document.querySelector('.term-session,.desktop-container')
      if (
        (sessions || pending) &&
        !(await confirm({
          title: '切换至 ' + name(path) + '？',
          message:
            (sessions ? '当前终端、转发和内嵌远程桌面将断开，未保存的助手草稿会关闭。' : '') +
            (pending ? '有笔记尚未上传，本地文件保留。如需立即同步，请取消并先上传。' : ''),
          confirmText: '继续切换'
        }))
      )
        return
      await flushWorkflows()
      checkReady()
      await ipc.fs.switchWorkspace(path)
    } catch (e) {
      toast((e as Error).message, 'error', 5000)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    const show = async (index?: unknown) => {
      if (lock.current || useConfirm.getState().open) return
      if (document.querySelector('.modal-backdrop-full:not(.ws-overlay),.quick-ai-backdrop')) return
      try {
        const list = await ipc.fs.workspaces()
        if (typeof index === 'number' && list[index]) return void switchTo(list[index])
        setQuery('')
        setPaths(list)
      } catch (e) {
        toast((e as Error).message, 'error')
      }
    }
    const open = () => void show()
    window.addEventListener('moqi:workspaces', open)
    const off = ipc.menu.on('menu:workspaces', show)
    return () => {
      off()
      window.removeEventListener('moqi:workspaces', open)
    }
  }, [])
  if (!paths) return busy ? <div className="modal-backdrop-full ws-overlay" /> : null
  const matches = paths.filter((p) => p.toLowerCase().includes(query.trim().toLowerCase()))
  const change = async (remove?: string) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      if (remove) await ipc.fs.forgetWorkspace(remove)
      else await ipc.fs.addWorkspace()
      setPaths(await ipc.fs.workspaces())
      setQuery('')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <div
      className="modal-backdrop-full ws-overlay"
      onClick={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="切换工作区"
        className="modal-card ws-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h3>切换工作区</h3>
          <kbd>{shortcut}W</kbd>
          <button className="icon-btn" title="关闭" onClick={close}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <input
          autoFocus
          placeholder="搜索名称或路径，回车切换"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches.length) {
              e.preventDefault()
              void switchTo(matches[0])
            }
          }}
        />
        <div className="ws-list">
          {matches.map((path) => {
            const i = paths.indexOf(path)
            return (
              <div key={path} className={'ws-row' + (current === path ? ' current' : '')}>
                <button className="ws-select" disabled={busy} onClick={() => switchTo(path)} title={path}>
                  <Icon name="folder" size={18} />
                  <span>
                    <strong>
                      {name(path)} {current === path ? '· 当前' : ''}
                    </strong>
                    <small>{path}</small>
                  </span>
                  {i < 9 && (
                    <kbd>
                      {shortcut}
                      {i + 1}
                    </kbd>
                  )}
                </button>
                {path !== current && (
                  <button
                    className="icon-btn ws-forget"
                    disabled={busy}
                    title="从列表移除，不删除文件"
                    onClick={() => change(path)}
                  >
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
            )
          })}
          {!matches.length && <small>未找到工作区</small>}
        </div>
        <button disabled={busy} className="btn primary ws-add" onClick={() => change()}>
          ＋ 添加文件夹
        </button>
        <small>
          点击目录切换并重新加载界面。布局和工作流按目录保存，不自动重连设备。新增目录默认暂停自动上传，账号和云端空间仍共用。移除仅取消快捷入口，不删除文件。
        </small>
      </section>
    </div>
  )
}

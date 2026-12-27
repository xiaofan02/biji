import { useEffect, useRef, useState } from 'react'
import { ipc } from '@/lib/ipc'
import { toast } from '@/store/useToast'
import { confirm } from '@/store/useConfirm'

type Listing = Awaited<ReturnType<typeof ipc.ssh.sftpList>>
type Draft = { path: string; text: string; original: string; version: string; crlf: boolean }
const dragType = 'application/x-moqi-sftp'

export function Files({ id, dirty }: { id: string; dirty: (value: boolean) => void }) {
  const [listing, show] = useState<Listing>()
  const [busy, setBusy] = useState(false)
  const [draft, edit] = useState<Draft>()
  const [message, report] = useState('')
  const remote = useRef('')
  const path = listing?.path || '.'
  const changed = !!draft && draft.text !== draft.original
  useEffect(() => {
    dirty(changed)
    return () => dirty(false)
  }, [changed, dirty])
  async function run(task: () => Promise<void>) {
    if (busy || !id) return
    setBusy(true)
    report('')
    try {
      await task()
    } catch (e) {
      report((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const list = (folder: string) => run(async () => show(await ipc.ssh.sftpList(id, folder)))
  useEffect(() => {
    if (id) void list(path)
  }, [id])
  const download = (file: string) =>
    run(async () => {
      if (await ipc.ssh.sftpDownload(id, file)) toast('下载完成', 'success')
    })
  const upload = (files: (File | undefined)[]) =>
    run(async () => {
      let count = 0
      for (const file of files) {
        if (await ipc.ssh.sftpUpload(id, path, file)) count++
      }
      if (count) {
        toast('已上传 ' + count + ' 个文件', 'success')
        show(await ipc.ssh.sftpList(id, path))
      }
    })
  const open = (file: string) =>
    run(async () => {
      const { text, version } = await ipc.ssh.sftpRead(id, file)
      const original = text.replace(/\r\n/g, '\n')
      edit({ path: file, text: original, original, version, crlf: text.includes('\r\n') })
    })
  const save = () =>
    run(async () => {
      if (
        !draft ||
        !(await confirm({
          title: '保存远程文件？',
          message: draft.path + ' 将通过临时文件原子替换，文件所有者或扩展权限可能变化。',
          confirmText: '保存'
        }))
      )
        return
      const { version } = await ipc.ssh.sftpSave(
        id,
        draft.path,
        draft.crlf ? draft.text.replace(/\n/g, '\r\n') : draft.text,
        draft.version
      )
      edit({ ...draft, original: draft.text, version })
      toast('已保存到远程主机', 'success')
    })

  return (
    <aside className="term-tool-pane remote-files">
      <div className="term-tool-head">
        <strong>SFTP 文件</strong>
        {busy && '处理中…'}
      </div>
      {!id && <small>已断开，在终端按 Enter 重连。未保存的草稿仍在本标签内。</small>}
      {message && <div role="alert">{message}</div>}
      {draft ? (
        <>
          <span style={{ overflowWrap: 'anywhere' }}>
            {changed && '● '}
            {draft.path}
          </span>
          <textarea
            style={{ flex: 1, fontFamily: 'monospace', whiteSpace: 'pre' }}
            readOnly={busy}
            spellCheck={false}
            value={draft.text}
            onChange={(e) => edit({ ...draft, text: e.target.value })}
          />
          <div className="term-tool-actions">
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                if (!changed || (await confirm({ title: '放弃未保存的修改？', danger: true }))) {
                  edit(undefined)
                  void list(path)
                }
              }}
            >
              返回
            </button>
            <button className="btn primary" disabled={!id || busy || !changed} onClick={save}>
              保存远程文件
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="term-tool-path">
            <button className="btn" disabled={busy} onClick={() => list(path.replace(/\/[^/]+\/?$/, '') || '/')}>
              上一级
            </button>
            <span title={path}>{path}</span>
            <button className="btn" disabled={busy} onClick={() => list(path)}>
              刷新
            </button>
          </div>
          <div
            className="term-file-list"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (listing && e.dataTransfer.files.length) void upload(Array.from(e.dataTransfer.files))
            }}
          >
            {listing?.entries.map((item) => {
              const file = path.replace(/\/$/, '') + '/' + item.name
              return (
                <div key={file} className="term-tool-actions">
                  <button
                    className="term-file-row"
                    disabled={busy}
                    title={item.name + (item.directory ? '' : ' · 双击下载')}
                    draggable={!item.directory}
                    onDragStart={(e) => {
                      remote.current = file
                      e.dataTransfer.setData(dragType, id)
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onDragEnd={() => {
                      remote.current = ''
                    }}
                    onClick={() => item.directory && list(file)}
                    onDoubleClick={() => !item.directory && download(file)}
                  >
                    {item.directory ? '📁 ' : '📄 '}
                    {item.name}
                  </button>
                  {!item.directory && (
                    <button className="btn" disabled={busy} onClick={() => open(file)}>
                      编辑
                    </button>
                  )}
                </div>
              )
            })}
            <p>拖入本地文件上传到此目录</p>
          </div>
          <button className="btn" disabled={busy || !listing} onClick={() => upload([undefined])}>
            上传文件
          </button>
          <div
            className="term-drop"
            onDragOver={(e) => {
              if (remote.current) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (remote.current && e.dataTransfer.getData(dragType) === id) void download(remote.current)
            }}
          >
            拖到这里下载到本机
          </div>
        </>
      )}
    </aside>
  )
}

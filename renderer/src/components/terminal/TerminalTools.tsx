import { useEffect, useState, useSyncExternalStore, useMemo } from 'react'
import { create } from 'zustand'
import { useAuth } from '@/store/useAuth'
import { useSettings } from '@/store/useSettings'
import { usePanes } from '@/store/usePanes'
import { useTabs } from '@/store/useTabs'
import { useWorkspace } from '@/store/useWorkspace'
import { toast } from '@/store/useToast'
import { confirm } from '@/store/useConfirm'
import { ipc } from '@/lib/ipc'
import { defaultRules, presets, expand, parameters, type Rule, type Snippet } from './commandTools'

type Link = { path: string; origin: string; name: string }
type Options = { links: Link[]; rules: Rule[]; snippets: Snippet[] }
const defaults: Options = { links: [], rules: defaultRules, snippets: presets }
function subscribe(refresh: () => void) {
  window.addEventListener('moqi:tools', refresh)
  return () => window.removeEventListener('moqi:tools', refresh)
}
function storageKey() {
  const auth = useAuth.getState()
  return 'moqi:tools:' + JSON.stringify([useSettings.getState().workspace, auth.serverUrl, auth.user?.id])
}
function read(key: string): Options {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') || defaults
  } catch {
    return defaults
  }
}
function save(key: string, change: Partial<Options>) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...read(key), ...change }))
    window.dispatchEvent(new Event('moqi:tools'))
  } catch {
    toast('本地存储空间不足，未保存', 'error')
  }
}
window.addEventListener('moqi:remap', (event) => {
  const { oldPath: from, newPath: to } = (event as CustomEvent).detail
  const key = storageKey()
  const links = read(key).links
  if (links.length)
    save(key, {
      links: links.map((link) =>
        link.path === from || link.path.startsWith(from + '/') || link.path.startsWith(from + '\\')
          ? { ...link, path: to + link.path.slice(from.length) }
          : link
      )
    })
})
export function useTools() {
  useAuth((s) => s.user)
  useAuth((s) => s.serverUrl)
  useSettings((s) => s.workspace)
  const key = storageKey()
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(key))
  const options = useMemo(() => read(key), [raw, key])
  return { ...options, save: (change: Partial<Options>) => save(key, change) }
}

export const useLinkedHost = create<{ origin: string | null }>(() => ({ origin: null }))
export function LinkedHosts({ path }: { path: string }) {
  const { links, save } = useTools()
  return (
    <section>
      <strong>关联会话</strong>
      {links
        .filter((l) => l.path === path)
        .map((link) => (
          <div key={link.origin} className="term-tool-actions">
            <button
              onClick={() => {
                const panes = usePanes.getState()
                panes.split(panes.activeId, 'row', 'terminal')
                useLinkedHost.setState({ origin: link.origin })
              }}
            >
              打开 {link.name}
            </button>
            <button onClick={() => save({ links: links.filter((l) => l !== link) })}>解绑</button>
          </div>
        ))}
      <small>在终端的「命令与关联」中绑定当前笔记</small>
    </section>
  )
}

export function Tools({
  origin,
  name,
  history,
  clear,
  preview,
  seed
}: {
  origin: string
  name: string
  history: string[]
  clear: () => void
  preview: (text: string) => void
  seed: string
}) {
  const { links, rules, snippets, save } = useTools()
  const path = useTabs((s) => s.activePath)
  const [page, select] = useState('命令')
  const [body, setBody] = useState(seed)
  const [title, setTitle] = useState('')
  const [values, fill] = useState(new Map<string, string>())
  const [word, setWord] = useState('')
  const [color, pick] = useState('#aa3355')
  const [query, search] = useState('')
  const vars = parameters(body)
  const ready = vars.every((v) => values.get(v)?.trim())
  function load(s: Snippet) {
    setBody(s.body)
    setTitle(s.name)
    fill(new Map())
    select('命令')
  }
  const matches = history.filter((cmd) => cmd.toLowerCase().startsWith(body.toLowerCase()) && cmd !== body)
  const result = expand(body, values)
  return (
    <aside className="term-tool-pane tools">
      <div className="term-tool-actions">
        {['命令', '历史', '高亮', '笔记'].map((p) => (
          <button key={p} className={'btn ' + (page === p ? 'primary' : '')} onClick={() => select(p)}>
            {p}
          </button>
        ))}
      </div>
      {page === '命令' && (
        <>
          <textarea
            aria-label="命令草稿"
            value={body}
            placeholder="输入命令，可用 {{接口}} 作为参数"
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab' && body && matches[0] && !e.shiftKey) {
                e.preventDefault()
                setBody(matches[0])
              }
            }}
          />
          {body &&
            matches.slice(0, 3).map((cmd, i) => (
              <button className="term-file-row" key={cmd} onClick={() => setBody(cmd)}>
                {!i && 'Tab · '}
                {cmd}
              </button>
            ))}
          {vars.map((v) => (
            <label key={v}>
              {v}
              <input value={values.get(v) || ''} onChange={(e) => fill(new Map(values).set(v, e.target.value))} />
            </label>
          ))}
          {!!vars.length && <pre className="term-ai-answer">{result}</pre>}
          <button className="btn primary" disabled={!ready || !body.trim()} onClick={() => preview(result)}>
            预览并粘贴到 {name}
          </button>
          <input placeholder="模板名称（请勿保存密码）" value={title} onChange={(e) => setTitle(e.target.value)} />
          <button
            className="btn"
            disabled={!title.trim() || !body.trim()}
            onClick={async () => {
              if (snippets.some((s) => s.name === title.trim()) && !(await confirm({ title: '覆盖同名模板？' })))
                return
              save({
                snippets: [{ name: title.trim(), body }, ...snippets.filter((s) => s.name !== title.trim())]
              })
            }}
          >
            保存为本地模板
          </button>
          {snippets.map((s) => (
            <div className="term-tool-actions" key={s.name}>
              <button className="term-file-row" title={s.body} onClick={() => load(s)}>
                {s.name}
              </button>
              <button
                className="btn"
                onClick={async () => {
                  if (await confirm({ title: '删除模板 ' + s.name + '？' }))
                    save({ snippets: snippets.filter((x) => x !== s) })
                }}
              >
                删除
              </button>
            </div>
          ))}
        </>
      )}
      {page === '历史' && (
        <>
          <input autoFocus placeholder="搜索本会话历史" value={query} onChange={(e) => search(e.target.value)} />
          <small>仅保留本会话最近 200 条可识别命令，点击回填。</small>
          <button className="btn" onClick={clear}>
            清空历史
          </button>
          {history
            .filter((cmd) => cmd.toLowerCase().includes(query.toLowerCase()))
            .map((cmd) => (
              <button
                key={cmd}
                className="term-file-row"
                title={cmd}
                onClick={() => load({ name: '', body: cmd })}
              >
                {cmd}
              </button>
            ))}
        </>
      )}
      {page === '高亮' && (
        <>
          <input
            maxLength={48}
            placeholder="关键词，忽略大小写"
            value={word}
            onChange={(e) => setWord(e.target.value)}
          />
          <input type="color" aria-label="背景色" value={color} onChange={(e) => pick(e.target.value)} />
          <button
            className="btn"
            disabled={!word.trim()}
            onClick={() => {
              save({
                rules: [
                  { word: word.trim(), color },
                  ...rules.filter((r) => r.word.toLowerCase() !== word.trim().toLowerCase())
                ]
              })
              setWord('')
            }}
          >
            添加或更新
          </button>
          {rules.map((rule) => (
            <div className="term-tool-head" key={rule.word}>
              <button
                className="btn"
                style={{ background: rule.color, color: 'white' }}
                onClick={() => {
                  setWord(rule.word)
                  pick(rule.color)
                }}
              >
                {rule.word}
              </button>
              <button className="btn" onClick={() => save({ rules: rules.filter((r) => r !== rule) })}>
                移除
              </button>
            </div>
          ))}
        </>
      )}
      {page === '笔记' && (
        <>
          {origin.startsWith('quick:') ? (
            <p>请先保存快速会话，再从会话管理器打开。</p>
          ) : (
            <button
              className="btn"
              disabled={!path?.endsWith('.bnote') || links.some((l) => l.path === path && l.origin === origin)}
              onClick={() => path && save({ links: [...links, { path, origin, name }] })}
            >
              关联当前笔记
            </button>
          )}
          <small>在笔记的「关联」中可返回该会话。关联只保存在本机。</small>
          {links
            .filter((l) => l.origin === origin)
            .map((link) => (
              <div className="term-tool-actions" key={link.path}>
                <button
                  className="term-file-row"
                  title={link.path}
                  onClick={async () => {
                    try {
                      await ipc.fs.read(link.path)
                    } catch {
                      return toast('笔记已移动或不可访问', 'error')
                    }
                    useTabs.getState().open(link.path)
                    useWorkspace.getState().setActivePath(link.path)
                    usePanes.getState().focusOrOpen('editor')
                  }}
                >
                  {link.path.split(/[\\/]/).pop()}
                </button>
                <button className="btn" onClick={() => save({ links: links.filter((l) => l !== link) })}>
                  解绑
                </button>
              </div>
            ))}
        </>
      )}
    </aside>
  )
}

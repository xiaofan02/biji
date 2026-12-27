import { usePanes, type PaneContent } from '@/store/usePanes'
import { useWorkspace } from '@/store/useWorkspace'
import { useUI } from '@/store/useUI'
import { useWebAI } from '@/store/useWebAI'

function snapshot() {
  const ui = useUI.getState()
  const { root, maximizedId } = usePanes.getState()
  const second = root.type === 'split' ? root.children[1] : null
  const companion: PaneContent = second?.type === 'leaf' ? second.content : 'editor'
  return {
    companion,
    ratio: root.type === 'split' ? root.sizes[0] : 0.56,
    maximized: maximizedId ? (maximizedId === second?.id ? 'secondary' : 'editor') : null,
    sidebarWidth: ui.sidebarWidth,
    sidebarCollapsed: ui.sidebarCollapsed,
    activity: ui.activityView,
    outlineOpen: ui.outlineOpen,
    expanded: useWorkspace.getState().expanded,
    provider: useWebAI.getState().provider
  }
}

export function bindWorkspaceLayout(path: string) {
  const key = 'moqi:layout:' + path
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null') as ReturnType<typeof snapshot> | null
    if (saved) {
      if (['chatgpt', 'gemini', 'doubao', 'codex'].includes(saved.provider))
        useWebAI.setState({ provider: saved.provider })
      if (['terminal', 'workflow', 'web-ai'].includes(saved.companion)) {
        usePanes.getState().focusOrOpen(saved.companion)
        const { root } = usePanes.getState()
        if (root.type === 'split') {
          if (saved.ratio >= 0.1 && saved.ratio <= 0.9)
            usePanes.getState().setSizes(root.id, [saved.ratio, 1 - saved.ratio])
          usePanes.setState({
            maximizedId: saved.maximized ? root.children[saved.maximized === 'secondary' ? 1 : 0].id : null
          })
        }
      }
      useUI.setState({
        sidebarWidth: Math.min(480, Math.max(200, Number(saved.sidebarWidth) || 260)),
        sidebarCollapsed: !!saved.sidebarCollapsed,
        outlineOpen: saved.outlineOpen !== false,
        activityView: ['library', 'team', 'trash', 'terminal', 'workflow'].includes(saved.activity)
          ? saved.activity
          : 'library'
      })
      useWorkspace.setState({ expanded: saved.expanded || {} })
    }
  } catch {
    /* Invalid local preferences must not prevent startup. */
  }
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(snapshot()))
    } catch {
      /* local storage unavailable */
    }
  }
  let timer: number | undefined
  const queue = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(save, 180)
  }
  const off = [
    useUI.subscribe(queue),
    usePanes.subscribe(queue),
    useWebAI.subscribe(queue),
    useWorkspace.subscribe(queue)
  ]
  window.addEventListener('beforeunload', save)
  return () => {
    off.forEach((fn) => fn())
    window.clearTimeout(timer)
    window.removeEventListener('beforeunload', save)
  }
}

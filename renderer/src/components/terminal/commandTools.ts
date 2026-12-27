import type { Terminal, IDisposable } from '@xterm/xterm'

export type Snippet = { name: string; body: string }
export type Rule = { word: string; color: string }
export const presets: Snippet[] = [
  { name: 'Cisco · 查看接口', body: 'show interfaces {{接口}}' },
  { name: 'Linux · 查看磁盘', body: 'df -h' }
]
export const defaultRules = ['Error', 'Failed', 'Down', 'Warning', 'Up'].map((word, i) => ({
  word,
  color: ['#b32638', '#ae2350', '#bc4219', '#935800', '#16734c'][i]
}))
const token = /\{\{\s*([^{}\n]+?)\s*\}\}/g
export const parameters = (body: string) => [...new Set([...body.matchAll(token)].map((m) => m[1].trim()))]
export function expand(body: string, values: Map<string, string>) {
  return body.replace(token, (_, key: string) => values.get(key.trim()) ?? '{{' + key + '}}')
}

// Capture only visibly echoed commands at a recognizable prompt. Never collect raw keystrokes.
export function echoed(term: Terminal) {
  const buf = term.buffer.active
  if (buf.type !== 'normal') return ''
  let index = buf.baseY + buf.cursorY
  let line = buf.getLine(index)
  if (!line) return ''
  let text = line.translateToString(false, 0, buf.cursorX)
  while (line.isWrapped) {
    if (index === 0 || text.length > 640) return ''
    line = buf.getLine(--index)
    if (!line) return ''
    text = line.translateToString(false) + text
  }
  const match = text.match(/^[^\r\n]{0,120}?[#$>%❯]\s*(.+)$/)
  const cmd = match?.[1].trim() || ''
  return safeHistory(cmd) ? cmd : ''
}
export function safeHistory(cmd: string) {
  return (
    !!cmd &&
    cmd.length <= 512 &&
    !/[\r\n]|pass(word|wd|phrase)?|secret|token|credential|private.key|api.key|community|authorization|密码|口令|:\/\/[^/ ]+@/i.test(
      cmd
    )
  )
}

export function decorate(term: Terminal, rules: Rule[]) {
  const marks: IDisposable[] = []
  let frame = 0
  let previous = ''
  const clear = () => {
    marks.splice(0).forEach((m) => m.dispose())
  }
  const paint = () => {
    frame = 0
    const b = term.buffer.active
    if (b.type !== 'normal') {
      previous = ''
      clear()
      return
    }
    const rows = Array.from({ length: term.rows }, (_, i) => b.getLine(b.viewportY + i))
    const key = [b.viewportY, b.baseY, term.cols, ...rows.map((r) => r?.translateToString(true))].join('\n')
    if (key === previous) return
    previous = key
    clear()
    if (!rules.length) return
    const pattern = new RegExp(rules.map((r) => r.word.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('|'), 'gi')
    rows.forEach((row, y) => {
      if (!row || marks.length >= 400) return
      const line = row.translateToString(true)
      if (!line.match(pattern)) return
      const offsets: number[] = []
      for (let i = 0; i < row.length; i++) {
        const cell = row.getCell(i)
        if (!cell?.getWidth()) continue
        const chars = cell.getChars() || ' '
        for (let j = 0; j < chars.length; j++) offsets.push(i)
      }
      for (const hit of line.matchAll(pattern)) {
        if (marks.length >= 400) break
        const color = rules.find((r) => r.word.toLowerCase() === hit[0].toLowerCase())?.color
        const x = offsets[hit.index!]
        const end = offsets[hit.index! + hit[0].length - 1]
        if (!color || x == null || end == null) continue
        const marker = term.registerMarker(b.viewportY + y - b.baseY - b.cursorY)
        if (!marker) continue
        marks.push(marker)
        term.registerDecoration({
          marker,
          x,
          width: end - x + (row.getCell(end)?.getWidth() || 1),
          backgroundColor: color,
          foregroundColor: '#ffffff',
          layer: 'top'
        })
      }
    })
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(paint)
  }
  const listeners = [term.onWriteParsed(schedule), term.onScroll(schedule), term.onResize(schedule)]
  schedule()
  return () => {
    listeners.forEach((l) => l.dispose())
    cancelAnimationFrame(frame)
    clear()
  }
}

import { useEffect, useRef } from 'react'
import { create } from 'zustand'

interface Stats {
  words: number
  lines: number
  blocks: number
}

export const useDocumentStats = create<Stats & { path: string }>(() => ({
  path: '', words: 0, lines: 0, blocks: 0
}))

export function wordCount(text: string) {
  // 中文按字，其他文字按连续词；格式边界不分词。
  let count = 0
  const rest = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, () => {
    count++
    return ' '
  })
  return count + (rest.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0)
}

// BlockNote 的链接、富文本片段以及表格单元格均可嵌套。
function plainText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(plainText).join('')
  if (!value || typeof value !== 'object') return ''
  if ('text' in value && typeof value.text === 'string') return value.text
  if ('rows' in value && Array.isArray(value.rows)) {
    return value.rows.map(row => row.cells.map(plainText).join(' ')).join('\n')
  }
  return 'content' in value ? plainText(value.content) : ''
}

interface NoteBlock {
  type: string
  content?: unknown
  children?: NoteBlock[]
}

export function noteStats(blocks: NoteBlock[]): Stats {
  const result = { words: 0, lines: 0, blocks: 0 }
  function visit(block: NoteBlock) {
    const text = plainText(block.content)
    if (block.type === 'codeBlock') {
      result.blocks++
      if (text) result.lines += text.split(/\r\n?|\n/).length
    } else {
      result.words += wordCount(text)
    }
    block.children?.forEach(visit)
  }
  blocks.forEach(visit)
  return result
}

// 限制长文档的重算频率，持续输入期间也能刷新；切换时取消旧文档的任务。
export function useStatsPublisher(path: string) {
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    if (useDocumentStats.getState().path === path) useDocumentStats.setState({ path: '' })
  }, [path])
  return (read: () => Stats) => {
    if (timer.current !== undefined) return
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      useDocumentStats.setState({ path, ...read() })
    }, 150)
  }
}

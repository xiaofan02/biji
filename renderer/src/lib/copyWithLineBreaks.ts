// BlockNote 会把段内换行渲染成 <br>，外部复制时再转为 Markdown，纯文本中的换行
// 可能被折叠。只修复包含显式换行的选区，保留 blocknote/html
// 等内部剪贴板格式，这样粘回笔记时仍由 BlockNote 处理块结构。
function hasExplicitLineBreak(root: Node): boolean {
  if (root instanceof Element && root.matches('br') && !root.closest('pre, code')) return true
  if ((root instanceof Element || root instanceof DocumentFragment) &&
      Array.from(root.querySelectorAll('br')).some((br) => !br.closest('pre, code'))) return true
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (/\r|\n/.test(text.data) && !text.parentElement?.closest('pre, code')) return true
  }
  return false
}

function withVisibleLineBreaks(html: string): string {
  const container = document.createElement('div')
  container.innerHTML = html
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (/\r|\n/.test(text.data) && !text.parentElement?.closest('pre, code')) nodes.push(text)
  }
  for (const node of nodes) {
    const replacement = document.createDocumentFragment()
    node.data.split(/\r\n|\r|\n/).forEach((part, index) => {
      if (index) replacement.appendChild(document.createElement('br'))
      replacement.appendChild(document.createTextNode(part))
    })
    node.replaceWith(replacement)
  }
  return container.innerHTML
}

export function copyWithLineBreaks(event: ClipboardEvent, editorRoot: HTMLElement): void {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount || !event.clipboardData) return
  const anchor = selection.anchorNode
  const focus = selection.focusNode
  if (!anchor || !focus || !editorRoot.contains(anchor) || !editorRoot.contains(focus)) return
  const anchorElement = anchor instanceof Element ? anchor : anchor.parentElement
  const focusElement = focus instanceof Element ? focus : focus.parentElement
  if (!anchorElement?.closest('.bn-editor') || !focusElement?.closest('.bn-editor')) return
  if (anchorElement.closest('[data-content-type="codeBlock"], [data-content-type="spreadsheet"]') ||
      focusElement.closest('[data-content-type="codeBlock"], [data-content-type="spreadsheet"]')) return

  const fragment = selection.getRangeAt(0).cloneContents()
  if (!hasExplicitLineBreak(fragment)) return

  // Selection.toString() 通常保留跨段落的间隔；仅当它丢了段内换行时，回退到
  // 原始文本节点内容。不要 trim：用户可能只选中一行前后的空白。
  const selected = selection.toString().replace(/\r\n?/g, '\n')
  const raw = fragment.textContent?.replace(/\r\n?/g, '\n') ?? ''
  const plain = selected.includes('\n') ? selected : raw
  if (!plain.includes('\n')) return

  const clipboard = event.clipboardData
  const externalHtml = clipboard.getData('text/html')
  const html = externalHtml || (() => {
    const wrapper = document.createElement('div')
    wrapper.appendChild(fragment.cloneNode(true))
    return wrapper.innerHTML
  })()
  clipboard.setData('text/plain', plain)
  clipboard.setData('text/html', withVisibleLineBreaks(html))
  event.preventDefault()
}

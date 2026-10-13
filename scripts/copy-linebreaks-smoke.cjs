const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { app, BrowserWindow } = require('electron')

async function main() {
  await app.whenReady()
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: false } })
  await window.loadURL('data:text/html;charset=utf-8,<html><body></body></html>')

  const source = fs.readFileSync(path.join(__dirname, '../renderer/src/lib/copyWithLineBreaks.ts'), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const result = await window.webContents.executeJavaScript(`(function () {
    const exports = {};
    new Function('exports', ${JSON.stringify(compiled)})(exports);
    function copy(blockHtml) {
      const root = document.createElement('div');
      root.className = 'doc-area';
      root.innerHTML = '<div class="bn-editor" contenteditable="true">' + blockHtml + '</div>';
      document.body.append(root);
      const paragraph = root.querySelector('p');
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);

      const data = new Map();
      const clipboardData = {
        getData(type) { return data.get(type) || ''; },
        setData(type, value) { data.set(type, value); },
      };
      root.querySelector('.bn-editor').addEventListener('copy', event => {
        clipboardData.setData('blocknote/html', '<div>internal</div>');
        clipboardData.setData('text/html', blockHtml);
        clipboardData.setData('text/plain', '引言 1、甲 2、乙');
        event.preventDefault();
      });
      root.addEventListener('copy', event => exports.copyWithLineBreaks(event, root));
      const event = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: clipboardData });
      paragraph.dispatchEvent(event);
      const result = Object.fromEntries(data);
      root.remove();
      return result;
    }
    return {
      textNode: copy('<p>引言\\n1、甲\\n2、乙</p>'),
      renderedBreak: copy('<p>引言<br>1、甲<br>2、乙</p>'),
    };
  })()`)

  for (const copied of [result.textNode, result.renderedBreak]) {
    assert.equal(copied['text/plain'], '引言\n1、甲\n2、乙')
    assert.match(copied['text/html'], /引言<br>1、甲<br>2、乙/)
    assert.equal(copied['blocknote/html'], '<div>internal</div>')
  }
  window.destroy()
  console.log('Copy line-break smoke test passed')
  app.quit()
}

main().catch(error => {
  console.error(error)
  app.exit(1)
})

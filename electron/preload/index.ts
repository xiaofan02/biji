import { contextBridge, ipcRenderer, webUtils } from 'electron'

type WebAIFrame = Electron.Rectangle & { viewportWidth: number; viewportHeight: number }

// 预加载桥 —— 由 preload.js 完整移植。导出 BijiApi 类型供渲染层 lib/ipc.ts 引用,形成类型化 IPC 契约。
const api = {
  desktop: {
    platform: process.platform,
    rdp: (host: string, port: number) => ipcRenderer.invoke('desktop:rdp', host, port),
    connect: (id: string, host: string, port: number) => ipcRenderer.invoke('desktop:vnc', id, host, port),
    write: (id: string, bytes?: Uint8Array) => ipcRenderer.send('desktop:write', id, bytes),
    listen: (id: string, cb: (state: string, value?: Uint8Array | string) => void) => {
      const channel = 'desktop:event:' + id
      const listener = (_: unknown, state: string, value?: Uint8Array | string) => cb(state, value)
      ipcRenderer.on(channel, listener)
      return () => { ipcRenderer.removeListener(channel, listener) }
    }
  },
  update: {
    getStatus: () => ipcRenderer.invoke('update:get-status'),
    run: () => ipcRenderer.invoke('update:run'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install') as Promise<boolean>,
    onStatus: (cb: (status: unknown) => void) => {
      const listener = (_e: unknown, status: unknown) => cb(status)
      ipcRenderer.on('update:status', listener)
      return () => {
        ipcRenderer.removeListener('update:status', listener)
      }
    }
  },
  settings: {
    get: (key: string) => ipcRenderer.invoke('settings:get', key),
    set: (key: string, value: unknown) => ipcRenderer.invoke('settings:set', key, value),
    all: () => ipcRenderer.invoke('settings:all')
  },
  // 安全存储(登录令牌经 safeStorage 加密)
  secure: {
    get: (key: string) => ipcRenderer.invoke('secure:get', key) as Promise<string | null>,
    set: (key: string, value: string) => ipcRenderer.invoke('secure:set', key, value) as Promise<boolean>,
    clear: (key: string) => ipcRenderer.invoke('secure:clear', key) as Promise<boolean>
  },
  fs: {
    list: (dir?: string) => ipcRenderer.invoke('fs:list', dir),
    read: (p: string) => ipcRenderer.invoke('fs:read', p),
    readBinary: (p: string) => ipcRenderer.invoke('fs:read-binary', p) as Promise<Uint8Array>,
    writeBinary: (p: string, data: Uint8Array) => ipcRenderer.invoke('fs:write-binary', p, data),
    write: (p: string, content: string) => ipcRenderer.invoke('fs:write', p, content),
    create: (parent: string, name: string, isDir: boolean) => ipcRenderer.invoke('fs:create', parent, name, isDir),
    rename: (oldP: string, newP: string) => ipcRenderer.invoke('fs:rename', oldP, newP),
    delete: (p: string) => ipcRenderer.invoke('fs:delete', p),
    historyList: (p: string) => ipcRenderer.invoke('fs:history-list', p) as Promise<Array<{ id: string; createdAt: number; size: number }>>,
    historyRead: (p: string, versionId: string) => ipcRenderer.invoke('fs:history-read', p, versionId) as Promise<string>,
    historyRestore: (p: string, versionId: string) => ipcRenderer.invoke('fs:history-restore', p, versionId) as Promise<boolean>,
    trashList: () => ipcRenderer.invoke('fs:trash-list') as Promise<Array<{ id: string; originalPath: string; name: string; type: 'file' | 'dir'; deletedAt: number }>>,
    trashRestore: (id: string) => ipcRenderer.invoke('fs:trash-restore', id) as Promise<string>,
    trashPurge: (id: string) => ipcRenderer.invoke('fs:trash-purge', id) as Promise<boolean>,
    trashEmpty: () => ipcRenderer.invoke('fs:trash-empty') as Promise<boolean>,
    workspace: () => ipcRenderer.invoke('fs:workspace'),
    workspaces: (): Promise<string[]> => ipcRenderer.invoke('workspace:list'),
    addWorkspace: (): Promise<string | null> => ipcRenderer.invoke('workspace:add'),
    forgetWorkspace: (path: string): Promise<void> => ipcRenderer.invoke('workspace:forget', path),
    switchWorkspace: (path: string): Promise<void> => ipcRenderer.invoke('workspace:switch', path),
    search: (q: string) => ipcRenderer.invoke('fs:search', q),
    documentLinks: (p: string) => ipcRenderer.invoke('fs:document-links', p) as Promise<{
      outgoing: Array<{ path: string; title: string }>
      backlinks: Array<{ path: string; title: string }>
    }>,
    saveImage: (notePath: string, data: Uint8Array, ext: string) => ipcRenderer.invoke('fs:save-image', notePath, data, ext)
  },
  log: {
    start: (id: string, suggestedName: string) => ipcRenderer.invoke('log:start', id, suggestedName),
    append: (id: string, text: string) => ipcRenderer.invoke('log:append', id, text),
    stop: (id: string) => ipcRenderer.invoke('log:stop', id)
  },
  ai: {
    chat: (payload: unknown) => ipcRenderer.invoke('ai:chat', payload),
    test: (provider: unknown) => ipcRenderer.invoke('ai:test', provider),
    onStream: (reqId: string, cb: (chunk: string) => void) => {
      const listener = (_e: unknown, chunk: string) => cb(chunk)
      ipcRenderer.on(`ai:stream:${reqId}`, listener)
      return () => ipcRenderer.removeListener(`ai:stream:${reqId}`, listener)
    },
    onDone: (reqId: string, cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.once(`ai:done:${reqId}`, listener)
      return () => ipcRenderer.removeListener(`ai:done:${reqId}`, listener)
    }
  },
  ssh: {
    monitor: (id: string) => ipcRenderer.invoke('ssh:monitor', id) as Promise<{
      cpu: number | null; memory: number; used: number; disk: number | null; diskUsed: number | null
      rx: number | null; tx: number | null
    }>,
    connect: (cfg: unknown) => ipcRenderer.invoke('ssh:connect', cfg),
    tunnelStart: (id: string, localPort: number, remoteHost: string, remotePort: number) => ipcRenderer.invoke('ssh:tunnel-start', id, localPort, remoteHost, remotePort) as Promise<{ id: string; localPort: number; remoteHost: string; remotePort: number }>,
    tunnelStop: (id: string, tunnelId: string) => ipcRenderer.invoke('ssh:tunnel-stop', id, tunnelId) as Promise<{ id: string }>,
    sftpList: (id: string, path: string) => ipcRenderer.invoke('ssh:sftp-list', id, path) as Promise<{ path: string; entries: Array<{ name: string; directory: boolean; size: number; modified: number }> }>,
    sftpRead: (id: string, path: string) => ipcRenderer.invoke('ssh:sftp-read', id, path) as Promise<{ text: string; version: string }>,
    sftpSave: (id: string, path: string, text: string, version: string) => ipcRenderer.invoke('ssh:sftp-save', id, path, text, version) as Promise<{ version: string }>,
    sftpUpload: (id: string, path: string, file?: File) => ipcRenderer.invoke('ssh:sftp-upload', id, path, file && webUtils.getPathForFile(file)) as Promise<{ path: string } | null>,
    sftpDownload: (id: string, path: string) => ipcRenderer.invoke('ssh:sftp-download', id, path) as Promise<{ path: string } | null>,
    write: (id: string, data: string) => ipcRenderer.invoke('ssh:write', id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.invoke('ssh:resize', id, cols, rows),
    close: (id: string) => ipcRenderer.invoke('ssh:close', id)
  },
  telnet: {
    connect: (cfg: unknown) => ipcRenderer.invoke('telnet:connect', cfg),
    write: (id: string, data: string) => ipcRenderer.invoke('telnet:write', id, data),
    close: (id: string) => ipcRenderer.invoke('telnet:close', id)
  },
  serial: {
    list: () => ipcRenderer.invoke('serial:list'),
    connect: (cfg: unknown) => ipcRenderer.invoke('serial:connect', cfg),
    write: (id: string, data: string) => ipcRenderer.invoke('serial:write', id, data),
    close: (id: string) => ipcRenderer.invoke('serial:close', id)
  },
  term: {
    onData: (id: string, cb: (data: string) => void) => {
      const listener = (_e: unknown, data: string) => cb(data)
      ipcRenderer.on(`term:data:${id}`, listener)
      return () => ipcRenderer.removeListener(`term:data:${id}`, listener)
    },
    onClose: (id: string, cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on(`term:close:${id}`, listener)
      return () => ipcRenderer.removeListener(`term:close:${id}`, listener)
    },
    onError: (id: string, cb: (msg: string) => void) => {
      const listener = (_e: unknown, msg: string) => cb(msg)
      ipcRenderer.on(`term:error:${id}`, listener)
      return () => ipcRenderer.removeListener(`term:error:${id}`, listener)
    }
  },
  menu: {
    on: (channel: string, cb: (...args: unknown[]) => void) => {
      const listener = (_e: unknown, ...args: unknown[]) => cb(...args)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.removeListener(channel, listener)
    }
  },
  webAI: {
    show: (
      provider: 'chatgpt' | 'codex' | 'gemini' | 'doubao',
      bounds: WebAIFrame,
      copyText?: string
    ) => ipcRenderer.invoke('web-ai:show', provider, bounds, copyText) as Promise<{
      copied: boolean
      provider: 'chatgpt' | 'codex' | 'gemini' | 'doubao'
      canGoBack: boolean
      canGoForward: boolean
    }>,
    setBounds: (bounds: WebAIFrame) =>
      ipcRenderer.invoke('web-ai:set-bounds', bounds) as Promise<boolean>,
    hide: () => ipcRenderer.invoke('web-ai:hide') as Promise<boolean>,
    navigate: (action: 'back' | 'forward' | 'reload' | 'home') =>
      ipcRenderer.invoke('web-ai:navigate', action) as Promise<boolean>,
    readClipboard: () => ipcRenderer.invoke('web-ai:read-clipboard') as Promise<string>,
    clearSession: (provider?: 'chatgpt' | 'codex' | 'gemini' | 'doubao') =>
      ipcRenderer.invoke('web-ai:clear-session', provider) as Promise<boolean>
  },
  sys: {
    setWindowTheme: (theme: 'light' | 'paper' | 'dark') => ipcRenderer.invoke('window:set-theme', theme),
    openExternal: (url: string) => ipcRenderer.invoke('sys:open-external', url),
    openPath: (p: string) => ipcRenderer.invoke('sys:open-path', p) as Promise<boolean>,
    openDataFile: (name: string, dataUrl: string) =>
      ipcRenderer.invoke('sys:open-data-file', name, dataUrl) as Promise<boolean>,
    showInFolder: (p: string) => ipcRenderer.invoke('sys:show-in-folder', p),
    chooseFile: () => ipcRenderer.invoke('sys:choose-file'),
    chooseDocuments: () => ipcRenderer.invoke('sys:choose-documents') as Promise<string[]>,
    chooseSessionFiles: () => ipcRenderer.invoke('sys:choose-session-files') as Promise<string[]>,
    chooseSessionFolder: () => ipcRenderer.invoke('sys:choose-session-folder') as Promise<{ root: string; files: string[] } | null>,
    chooseFolder: () => ipcRenderer.invoke('sys:choose-folder'),
    chooseImage: () => ipcRenderer.invoke('sys:choose-image'),
    readFile: (p: string) => ipcRenderer.invoke('sys:read-file', p),
    readBinary: (p: string) => ipcRenderer.invoke('sys:read-binary', p) as Promise<Uint8Array>
  },
  exporter: {
    saveText: (defaultName: string, content: string, filters: { name: string; extensions: string[] }[]) =>
      ipcRenderer.invoke('export:save-text', defaultName, content, filters),
    saveBinary: (defaultName: string, data: Uint8Array, filters: { name: string; extensions: string[] }[]) =>
      ipcRenderer.invoke('export:save-binary', defaultName, data, filters),
    pdf: (defaultName: string, html: string) => ipcRenderer.invoke('export:pdf', defaultName, html)
  }
}

contextBridge.exposeInMainWorld('biji', api)

export type BijiApi = typeof api

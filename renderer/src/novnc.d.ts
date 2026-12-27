declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(element: HTMLElement, channel: object, options?: { shared: boolean })
    scaleViewport: boolean
    viewOnly: boolean
    focus(): void
    disconnect(): void
    sendCredentials(credentials: Record<string, string>): void
    sendCtrlAltDel(): void
  }
}

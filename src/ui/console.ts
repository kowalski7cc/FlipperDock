import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import { errorMessage } from "../shared/errors"
import type { ConnectionState } from "../shared/types"
import type { FlipperBridge } from "./bridge"

export class ConsoleView {
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  private readonly terminal = new Terminal({
    cursorBlink: !this.reducedMotion.matches,
    fontFamily: '"Cascadia Code", Consolas, monospace',
    fontSize: 14,
    scrollback: 10_000,
    theme: { background: "#111111", foreground: "#e8e5df" }
  })
  private readonly fit = new FitAddon()
  private readonly status: HTMLElement
  private visible = false
  private connected = false
  private attempted = false
  private needsRelease = false
  private owner?: string
  private port?: chrome.runtime.Port
  private active = false
  private transitions: Promise<void> = Promise.resolve()
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly bridge: FlipperBridge, container: HTMLElement, compact = false) {
    void compact
    this.reducedMotion.addEventListener("change", (event) => {
      this.terminal.options.cursorBlink = !event.matches
    })
    const element = container.querySelector<HTMLElement>("#terminal")!
    this.status = container.querySelector<HTMLElement>("#console-status")!
    this.terminal.loadAddon(this.fit)
    this.terminal.open(element)
    element.querySelector(".xterm-helper-textarea")?.setAttribute("aria-describedby", "terminal-keyboard-help")
    // Keyboard-trap escape (WCAG 2.1.2): Tab belongs to the device CLI, Shift+Tab keeps native focus navigation.
    this.terminal.attachCustomKeyEventHandler((event) => !(event.key === "Tab" && event.shiftKey))
    this.terminal.onData((data) => {
      if (!this.active || !this.owner) return
      const owner = this.owner
      this.writes = this.writes.then(async () => {
        await this.bridge.call("console.write", { owner, data })
      }).catch((error: unknown) => this.showError(error))
    })
    container.querySelector<HTMLButtonElement>("#console-copy")!.addEventListener("click", () => {
      const buffer = this.terminal.buffer.active
      const lines: string[] = []
      for (let i = 0; i < buffer.length; i++) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? "")
      }
      while (lines.length && !lines[lines.length - 1]) lines.pop()
      void navigator.clipboard.writeText(lines.join("\n")).catch((error: unknown) => this.showError(error))
    })
    const fullscreen = container.querySelector<HTMLButtonElement>("#console-fullscreen")!
    fullscreen.addEventListener("click", () => {
      const request = document.fullscreenElement === element ? document.exitFullscreen() : element.requestFullscreen()
      void request.catch((error: unknown) => this.showError(error))
    })
    document.addEventListener("fullscreenchange", () => {
      const on = document.fullscreenElement === element
      fullscreen.textContent = on ? "Exit fullscreen" : "Fullscreen"
      fullscreen.setAttribute("aria-pressed", String(on))
      if (this.visible) {
        this.fit.fit()
        this.terminal.focus()
      }
    })
    this.bridge.onEvent((event, detail) => {
      if (event !== "cli-output" || !detail || typeof detail !== "object") return
      const output = detail as { owner?: unknown; text?: unknown }
      if (output.owner === this.owner && typeof output.text === "string") {
        this.terminal.write(output.text)
      }
    })
    new ResizeObserver(() => {
      if (this.visible) this.fit.fit()
    }).observe(element)
    this.setStatus("Connect a Flipper over USB to use the console.")
  }

  show(): Promise<void> {
    this.visible = true
    this.attempted = false
    this.fit.fit()
    return this.schedule()
  }

  hide(): Promise<void> {
    this.visible = false
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    return this.schedule()
  }

  connectionChanged(state: ConnectionState): void {
    const connected = state.status === "connected"
    if (!connected && this.owner) {
      this.active = false
      this.needsRelease = true
    }
    if (connected !== this.connected) this.attempted = false
    this.connected = connected
    void this.schedule()
  }

  private schedule(): Promise<void> {
    const next = this.transitions.then(() => this.reconcile())
    this.transitions = next.catch((error: unknown) => this.showError(error))
    return this.transitions
  }

  private async reconcile(): Promise<void> {
    if ((!this.visible || !this.connected || this.needsRelease) && this.owner) {
      const owner = this.owner
      this.active = false
      await this.writes
      try {
        await this.bridge.call("console.leave", { owner })
      } finally {
        const port = this.port
        this.port = undefined
        this.owner = undefined
        this.needsRelease = false
        port?.disconnect()
      }
    }
    if (!this.visible) return
    if (!this.connected) {
      this.setStatus("Connect a Flipper over USB to use the console.")
      return
    }
    if (this.owner || this.attempted) return
    this.attempted = true
    this.setStatus("Waiting for active operations and opening the console…")
    await this.bridge.call("connection.state")
    if (!this.visible || !this.connected) return
    const owner = crypto.randomUUID()
    this.owner = owner
    const port = chrome.runtime.connect({ name: `flipper-cli:${owner}` })
    this.port = port
    let disconnected = false
    try {
      await new Promise<void>((resolve, reject) => {
        port.onMessage.addListener((message: unknown) => {
          if (message && typeof message === "object" && "ready" in message) resolve()
        })
        port.onDisconnect.addListener(() => {
          disconnected = true
          const error = new Error("Console connection closed")
          if (this.port === port) {
            this.active = false
            this.owner = undefined
            this.port = undefined
            this.showError(error)
          }
          reject(error)
        })
      })
      await this.bridge.call("console.enter", { owner })
      if (disconnected) throw new Error("Console connection closed")
      this.active = true
      this.setStatus("CLI active. Other Flipper operations are unavailable until you leave this page.")
      if (this.visible && this.connected) {
        this.fit.fit()
        this.terminal.focus()
      }
    } catch (error) {
      this.port = undefined
      this.owner = undefined
      port.disconnect()
      throw error
    }
  }

  private setStatus(message: string): void {
    this.status.textContent = message
  }

  private showError(error: unknown): void {
    this.setStatus(errorMessage(error))
  }
}

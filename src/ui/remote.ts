import { errorMessage } from "../shared/errors"
import { message } from "../shared/i18n"
import type { ConnectionState } from "../shared/types"
import type { FlipperBridge } from "./bridge"
import { decodeScreenFrame } from "./screen-frame"
import { RemoteInput } from "./remote-input"
import { RemoteFullscreen } from "./remote-fullscreen"

const keys: Record<string, number> = {
  ArrowUp: 0, ArrowDown: 1, ArrowRight: 2, ArrowLeft: 3, Enter: 4, Escape: 5, Backspace: 5
}

interface KeyboardLock {
  lock(keyCodes: string[]): Promise<void>
  unlock(): void
}

export class RemoteView {
  private readonly canvas: HTMLCanvasElement
  private readonly status: HTMLElement
  private readonly screenshot: HTMLButtonElement
  private readonly unlock: HTMLButtonElement
  private visible = false
  private connected = false
  private active = false
  private hasFrame = false
  private owner?: string
  private port?: chrome.runtime.Port
  private attempted = false
  private needsRelease = false
  private sequence: Promise<void> = Promise.resolve()
  private inputs: Promise<void> = Promise.resolve()
  private readonly input = new RemoteInput((key, type) => this.send(key, type))
  private readonly fullscreen: RemoteFullscreen
  private firstFrameTimer?: ReturnType<typeof setTimeout>
  private restart = false

  constructor(private readonly bridge: FlipperBridge, private readonly container: HTMLElement, private readonly compact = false) {
    this.canvas = container.querySelector<HTMLCanvasElement>("#remote-canvas")!
    this.status = container.querySelector<HTMLElement>("#remote-status")!
    this.screenshot = container.querySelector<HTMLButtonElement>("#remote-screenshot")!
    this.unlock = container.querySelector<HTMLButtonElement>("#remote-unlock")!
    const stage = container.querySelector<HTMLElement>(".remote-stage")!
    const fullscreenButton = container.querySelector<HTMLButtonElement>("#remote-fullscreen")!
    const fullscreenNotice = container.querySelector<HTMLElement>("#remote-fullscreen-notice")!
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard
    this.fullscreen = new RemoteFullscreen({
      active: () => document.fullscreenElement === stage,
      enter: () => stage.requestFullscreen(),
      exit: () => document.exitFullscreen(),
      ...(keyboard ? { lock: () => keyboard.lock(["Escape"]), unlock: () => keyboard.unlock() } : {})
    }, (active, notice) => {
      fullscreenButton.textContent = message(active ? "screenExitFullscreen" : "screenFullscreen")
      fullscreenButton.setAttribute("aria-pressed", String(active))
      fullscreenNotice.textContent = notice
      fullscreenNotice.hidden = !notice
    }, () => this.input.releaseAll())
    fullscreenButton.addEventListener("click", () => {
      void this.fullscreen.toggle().then(() => {
        if (this.visible) stage.focus()
      })
    })
    document.addEventListener("fullscreenchange", () => this.fullscreen.changed())
    container.querySelector<HTMLButtonElement>("#remote-retry")!.addEventListener("click", () => {
      this.attempted = false
      this.restart = Boolean(this.owner)
      void this.schedule()
    })
    this.screenshot.addEventListener("click", () => this.download())
    this.unlock.addEventListener("click", () => {
      void this.bridge.call("screen.unlock").catch((error: unknown) => this.fail(error))
    })
    container.querySelectorAll<HTMLButtonElement>("[data-key]").forEach((button) => {
      const key = Number(button.dataset.key)
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault()
        button.setPointerCapture(event.pointerId)
        if (this.active) this.input.press(key)
      })
      button.addEventListener("pointerup", () => this.input.release(key))
      button.addEventListener("pointercancel", () => this.input.release(key, true))
      button.addEventListener("lostpointercapture", () => this.input.release(key, true))
      button.addEventListener("keydown", (event) => {
        if (event.key !== " " && event.key !== "Enter") return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat && this.active) this.input.press(key)
      })
      button.addEventListener("keyup", (event) => {
        if (event.key !== " " && event.key !== "Enter") return
        event.preventDefault()
        event.stopPropagation()
        this.input.release(key)
      })
      button.addEventListener("blur", () => this.input.release(key, true))
    })
    document.addEventListener("keydown", (event) => {
      if (!this.visible || !this.active || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.target instanceof HTMLElement &&
        event.target.closest("button, input, select, textarea, [contenteditable='true']")) return
      const key = keys[event.key]
      if (key === undefined) return
      if (event.key === "Escape" && document.fullscreenElement === stage && !this.fullscreen.locked) return
      event.preventDefault()
      this.input.press(key)
    })
    document.addEventListener("keyup", (event) => {
      const key = keys[event.key]
      if (key !== undefined && this.input.has(key)) {
        event.preventDefault()
        this.input.release(key)
      }
    })
    window.addEventListener("blur", () => this.input.releaseAll())
    this.bridge.onEvent((event, detail) => {
      if (!this.visible || !this.owner) return
      if (event === "screen-frame") this.render(detail)
      if (event === "screen-error") this.fail(new Error(String(detail)))
    })
    this.setControls(false)
    this.setStatus(message("ui_connect_a_flipper_to_view_its_scree_45df81fd"))
  }

  show(): Promise<void> {
    this.visible = true
    this.fullscreen.show()
    this.attempted = false
    this.container.tabIndex = -1
    if (!this.compact) this.container.focus()
    return this.schedule()
  }

  async hide(): Promise<void> {
    this.visible = false
    this.input.releaseAll()
    try {
      await this.fullscreen.hide()
    } catch (error) {
      this.visible = true
      throw error
    }
    await this.schedule()
  }

  connectionChanged(state: ConnectionState): void {
    const connected = state.status === "connected"
    if (connected !== this.connected) this.attempted = false
    this.connected = connected
    if (!connected) {
      this.active = false
      this.setControls(false)
      if (this.owner) this.needsRelease = true
      this.input.releaseAll()
      this.clear()
    }
    void this.schedule()
  }

  private schedule(): Promise<void> {
    const operation = this.sequence.then(() => this.reconcile())
    this.sequence = operation.catch((error: unknown) => this.fail(error))
    return this.sequence
  }

  private async reconcile(): Promise<void> {
    if ((!this.visible || !this.connected || this.needsRelease || this.restart) && this.owner) {
      const owner = this.owner
      this.active = false
      this.setControls(false)
      this.input.releaseAll()
      await this.inputs
      try {
        await this.bridge.call("screen.stop", { owner })
      } finally {
        const port = this.port
        this.port = undefined
        this.owner = undefined
        this.needsRelease = false
        this.restart = false
        port?.disconnect()
        this.clear()
      }
    }
    if (!this.visible) return
    if (!this.connected) {
      this.setStatus(message("ui_connect_a_flipper_to_view_its_scree_45df81fd"))
      return
    }
    if (this.owner || this.attempted) return
    this.attempted = true
    this.setStatus(message("screenStarting"))
    await this.bridge.call("connection.state")
    if (!this.visible || !this.connected) return
    const owner = crypto.randomUUID()
    const port = chrome.runtime.connect({ name: `flipper-screen:${owner}` })
    this.owner = owner
    this.port = port
    let disconnected = false
    try {
      await new Promise<void>((resolve, reject) => {
        port.onMessage.addListener((message: unknown) => {
          if (message && typeof message === "object" && "ready" in message) resolve()
        })
        port.onDisconnect.addListener(() => {
          disconnected = true
          const error = new Error(message("remoteConnectionClosed"))
          if (this.port === port) {
            this.active = false
            this.setControls(false)
            this.owner = undefined
            this.port = undefined
            this.clear()
            this.fail(error)
          }
          reject(error)
        })
      })
      await this.bridge.call("screen.start", { owner })
      if (disconnected) throw new Error(message("remoteConnectionClosed"))
      this.active = true
      this.setControls(true)
      this.unlock.disabled = false
      this.setStatus(this.hasFrame ? "" : message("screenWaitingFirstFrame"))
      if (!this.hasFrame) {
        this.firstFrameTimer = setTimeout(() => {
          this.fail(new Error(message("remoteNoFrame")))
        }, 10_000)
      }
    } catch (error) {
      this.owner = undefined
      this.port = undefined
      this.clear()
      port.disconnect()
      throw error
    }
  }

  private render(frame: unknown): void {
    try {
      const pixels = decodeScreenFrame(frame)
      this.canvas.width = pixels.width
      this.canvas.height = pixels.height
      const context = this.canvas.getContext("2d")
      if (!context) throw new Error(message("screenCanvasUnavailable"))
      const image = context.createImageData(pixels.width, pixels.height)
      image.data.set(pixels.data)
      context.putImageData(image, 0, 0)
      this.hasFrame = true
      if (this.firstFrameTimer) clearTimeout(this.firstFrameTimer)
      this.firstFrameTimer = undefined
      this.screenshot.disabled = false
      if (this.active) this.setStatus("")
    } catch (error) {
      this.fail(error)
    }
  }

  private send(key: number, type: number): void {
    this.inputs = this.inputs.then(async () => {
      await this.bridge.call("screen.input", { key, type })
    }).catch((error: unknown) => this.fail(error))
  }

  private download(): void {
    if (!this.hasFrame) return
    this.canvas.toBlob((blob) => {
      if (!blob) {
        this.fail(new Error(message("screenScreenshotFailed")))
        return
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `flipper-screen-${Date.now()}.png`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1_000)
    }, "image/png")
  }

  private clear(): void {
    if (this.firstFrameTimer) clearTimeout(this.firstFrameTimer)
    this.firstFrameTimer = undefined
    this.hasFrame = false
    this.screenshot.disabled = true
    this.unlock.disabled = true
    this.canvas.getContext("2d")?.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  private setControls(enabled: boolean): void {
    this.container.querySelectorAll<HTMLButtonElement>("[data-key]").forEach((button) => {
      button.disabled = !enabled
    })
  }

  private setStatus(message: string): void {
    this.status.textContent = message
    this.container.querySelector<HTMLButtonElement>("#remote-retry")!.hidden = true
  }

  private fail(error: unknown): void {
    this.status.textContent = errorMessage(error)
    this.container.querySelector<HTMLButtonElement>("#remote-retry")!.hidden = !this.connected
  }
}

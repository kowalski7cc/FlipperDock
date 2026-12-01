import { errorMessage } from "../shared/errors"
import { message } from "../shared/i18n"
import type { ConnectionState } from "../shared/types"
import type { FlipperBridge } from "./bridge"
import { decodeScreenFrame } from "./screen-frame"

export class OverviewScreen {
  private visible = false
  private connected = false
  private attempted = false
  private owner?: string
  private port?: chrome.runtime.Port
  private sequence: Promise<void> = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  private hasFrame = false

  constructor(
    private readonly bridge: FlipperBridge,
    private readonly canvas: HTMLCanvasElement,
    private readonly status: HTMLElement,
    private readonly retryButton: HTMLButtonElement
  ) {
    retryButton.addEventListener("click", () => {
      this.attempted = false
      void this.schedule(true).catch(() => undefined)
    })
    bridge.onEvent((event, detail) => {
      if (!this.visible || !this.owner) return
      if (event === "screen-error") this.fail(new Error(String(detail)))
      if (event === "screen-frame") {
        try {
          const pixels = decodeScreenFrame(detail)
          this.canvas.width = pixels.width
          this.canvas.height = pixels.height
          const context = this.canvas.getContext("2d")
          if (!context) throw new Error(message("screenCanvasUnavailable"))
          const image = context.createImageData(pixels.width, pixels.height)
          image.data.set(pixels.data)
          context.putImageData(image, 0, 0)
          this.hasFrame = true
          if (this.timer) clearTimeout(this.timer)
          this.timer = undefined
          this.status.textContent = ""
          this.retryButton.hidden = true
        } catch (error) {
          this.fail(error)
        }
      }
    })
  }

  show(): Promise<void> {
    this.visible = true
    this.attempted = false
    return this.schedule()
  }

  async showPlaceholder(url: string, text: string): Promise<void> {
    const image = new Image()
    image.src = url
    await image.decode()
    this.canvas.width = 128
    this.canvas.height = 64
    const context = this.canvas.getContext("2d")
    if (!context) return
    context.imageSmoothingEnabled = false
    context.drawImage(image, 0, 0, 128, 64)
    this.hasFrame = true
    this.status.textContent = text
    this.retryButton.hidden = true
  }

  setStatus(text: string): void {
    this.status.textContent = text
  }

  hide(): Promise<void> {
    this.visible = false
    return this.schedule()
  }

  connectionChanged(state: ConnectionState): void {
    const connected = state.status === "connected"
    if (connected !== this.connected) this.attempted = false
    this.connected = connected
    void this.schedule(!connected).catch(() => undefined)
  }

  private schedule(restart = false): Promise<void> {
    const operation = this.sequence.then(() => this.reconcile(restart))
    this.sequence = operation.catch((error: unknown) => this.fail(error))
    return operation
  }

  private async reconcile(restart: boolean): Promise<void> {
    if (this.owner && (!this.visible || !this.connected || restart)) {
      const owner = this.owner
      const port = this.port
      this.owner = undefined
      this.port = undefined
      try {
        await this.bridge.call("screen.stop", { owner })
      } finally {
        port?.disconnect()
        this.clear()
      }
    }
    if (!this.visible) return
    if (!this.connected) {
      this.status.textContent = message("ui_connect_a_flipper_to_view_its_scree_45df81fd")
      this.retryButton.hidden = true
      return
    }
    if (this.owner || this.attempted) return
    this.attempted = true
    this.status.textContent = message("screenStarting")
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
          if (this.port === port) {
            this.owner = undefined
            this.port = undefined
            this.clear()
            this.fail(new Error(message("screenConnectionClosed")))
          }
          reject(new Error(message("screenConnectionClosed")))
        })
      })
      await this.bridge.call("screen.start", { owner })
      if (disconnected) throw new Error(message("screenConnectionClosed"))
      if (!this.hasFrame) {
        this.status.textContent = message("screenWaitingFirstFrame")
        this.timer = setTimeout(() => this.fail(new Error(message("screenNoFrame"))), 10_000)
      }
    } catch (error) {
      if (this.port === port) {
        this.owner = undefined
        this.port = undefined
      }
      port.disconnect()
      throw error
    }
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.hasFrame = false
    this.canvas.getContext("2d")?.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  private fail(error: unknown): void {
    this.status.textContent = errorMessage(error)
    this.retryButton.hidden = !this.connected || !this.visible
  }
}

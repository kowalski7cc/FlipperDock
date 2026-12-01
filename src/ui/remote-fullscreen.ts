import { errorMessage } from "../shared/errors"

export interface RemoteFullscreenHost {
  active(): boolean
  enter(): Promise<void>
  exit(): Promise<void>
  lock?(): Promise<void>
  unlock?(): void
}

export class RemoteFullscreen {
  private visible = false
  private transition?: Promise<void>
  private generation = 0
  locked = false

  constructor(
    private readonly host: RemoteFullscreenHost,
    private readonly update: (active: boolean, notice: string) => void,
    private readonly releaseInputs: () => void
  ) {}

  show(): void {
    this.visible = true
  }

  async hide(): Promise<void> {
    this.visible = false
    await this.transition
    if (this.host.active() && !(await this.exit())) {
      this.visible = true
      throw new Error("Unable to leave the remote while fullscreen is active.")
    }
  }

  toggle(): Promise<void> {
    if (this.transition) return this.transition
    const operation = this.host.active() ? this.exit().then(() => undefined) : this.enter()
    this.transition = operation.finally(() => {
      this.transition = undefined
    })
    return this.transition
  }

  changed(): void {
    const active = this.host.active()
    const generation = ++this.generation
    this.locked = false
    this.releaseInputs()
    if (!active) {
      this.host.unlock?.()
      this.update(false, "")
      return
    }
    this.update(true, "")
    if (!this.visible) return
    if (!this.host.lock) {
      this.update(true, "Escape capture is unavailable. Use Backspace or the Back button.")
      return
    }
    void this.host.lock().then(() => {
      if (generation !== this.generation || !this.host.active() || !this.visible) {
        if (!this.host.active()) this.host.unlock?.()
        return
      }
      this.locked = true
      this.update(true, "Hold Escape to leave fullscreen; use Backspace for a long Back press.")
    }, (error: unknown) => {
      if (generation === this.generation && this.host.active() && this.visible) {
        this.update(true, `Escape capture failed: ${errorMessage(error)}. Use Backspace or the Back button.`)
      }
    })
  }

  private async enter(): Promise<void> {
    try {
      await this.host.enter()
    } catch (error) {
      this.update(false, `Unable to enter fullscreen: ${errorMessage(error)}`)
    }
  }

  private async exit(): Promise<boolean> {
    try {
      await this.host.exit()
      return true
    } catch (error) {
      this.update(this.host.active(), `Unable to exit fullscreen: ${errorMessage(error)}`)
      return false
    }
  }
}

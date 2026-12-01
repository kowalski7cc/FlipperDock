export class RemoteInput {
  private readonly held = new Map<number, {
    long: boolean
    timer: ReturnType<typeof setTimeout>
    repeat?: ReturnType<typeof setInterval>
  }>()

  constructor(private readonly send: (key: number, type: number) => void) {}

  press(key: number): void {
    if (this.held.has(key)) return
    this.send(key, 0)
    const held: {
      long: boolean
      timer: ReturnType<typeof setTimeout>
      repeat?: ReturnType<typeof setInterval>
    } = {
      long: false,
      timer: setTimeout(() => {
        held.long = true
        this.send(key, 3)
        held.repeat = setInterval(() => this.send(key, 4), 200)
      }, 500)
    }
    this.held.set(key, held)
  }

  has(key: number): boolean {
    return this.held.has(key)
  }

  release(key: number, cancelled = false): void {
    const held = this.held.get(key)
    if (!held) return
    clearTimeout(held.timer)
    if (held.repeat) clearInterval(held.repeat)
    this.held.delete(key)
    if (!held.long && !cancelled) this.send(key, 2)
    this.send(key, 1)
  }

  releaseAll(): void {
    for (const key of this.held.keys()) this.release(key, true)
  }
}

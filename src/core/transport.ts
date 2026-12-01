import type { TransportKind } from "../shared/types"

export interface FlipperTransport {
  readonly kind: TransportKind
  readonly connected: boolean
  open(): Promise<void>
  close(): Promise<void>
  write(data: Uint8Array): Promise<void>
  onData(listener: (data: Uint8Array) => void): () => void
  onDisconnect(listener: (reason: unknown) => void): () => void
}

export class MemoryTransport implements FlipperTransport {
  readonly kind = "serial"
  connected = false
  private readonly listeners = new Set<(data: Uint8Array) => void>()
  private readonly disconnectListeners = new Set<(reason: unknown) => void>()
  readonly sent: Uint8Array[] = []

  async open(): Promise<void> {
    this.connected = true
  }

  async close(): Promise<void> {
    if (this.connected) {
      this.connected = false
      for (const listener of this.disconnectListeners) listener(undefined)
    }
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.connected) throw new Error("Transport is not connected")
    this.sent.push(new Uint8Array(data))
  }

  onData(listener: (data: Uint8Array) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onDisconnect(listener: (reason: unknown) => void): () => void {
    this.disconnectListeners.add(listener)
    return () => this.disconnectListeners.delete(listener)
  }

  receive(data: Uint8Array): void {
    for (const listener of this.listeners) listener(data)
  }
}

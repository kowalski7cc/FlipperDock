import { TransportError } from "../shared/errors"
import type { FlipperTransport } from "./transport"

export const FLIPPER_SERIAL_FILTERS: SerialPortFilter[] = [
  { usbVendorId: 0x0483, usbProductId: 0x5740 }
]

export class SerialTransport implements FlipperTransport {
  readonly kind = "serial"
  private port?: SerialPort
  private reader?: ReadableStreamDefaultReader<Uint8Array>
  private writer?: WritableStreamDefaultWriter<Uint8Array>
  private readLoop?: Promise<void>
  private stopping = false
  private readonly dataListeners = new Set<(data: Uint8Array) => void>()
  private readonly disconnectListeners = new Set<(reason: unknown) => void>()

  constructor(private readonly selectedPortIndex?: number) {}

  get connected(): boolean {
    return Boolean(this.port?.readable && this.port.writable)
  }

  static supported(): boolean {
    return "serial" in navigator
  }

  static async requestPort(): Promise<void> {
    if (!SerialTransport.supported()) {
      throw new TransportError("Web Serial is unavailable in this browser")
    }
    await navigator.serial.requestPort({ filters: FLIPPER_SERIAL_FILTERS })
  }

  async open(): Promise<void> {
    if (!SerialTransport.supported()) {
      throw new TransportError("Web Serial is unavailable in this browser")
    }
    const ports = (await navigator.serial.getPorts()).filter((port) => {
      const info = port.getInfo()
      return info.usbVendorId === 0x0483 && info.usbProductId === 0x5740
    })
    const selectedIndex = this.selectedPortIndex ?? 0
    const port = ports[selectedIndex] ?? ports[0]
    if (!port) {
      throw new TransportError(
        "No authorized Flipper serial port. Use Connect to grant access."
      )
    }

    try {
      await port.open({ baudRate: 1 })
    } catch (error) {
      throw new TransportError("Unable to open the Flipper serial port", error)
    }
    this.port = port
    if (!port.readable || !port.writable) {
      await port.close()
      throw new TransportError("The serial port has no readable or writable stream")
    }
    this.reader = port.readable.getReader()
    this.writer = port.writable.getWriter()
    this.stopping = false
    port.addEventListener("disconnect", this.handleDisconnect, { once: true })
    this.readLoop = this.pump()
  }

  async close(): Promise<void> {
    this.stopping = true
    try {
      await this.reader?.cancel()
      await this.readLoop
    } catch {
      // A physical disconnect can make cancellation fail; closing remains valid.
    }
    this.reader?.releaseLock()
    this.reader = undefined
    if (this.writer) {
      try {
        await this.writer.close()
      } catch {
        // The writer may already be closed by the device.
      }
      this.writer.releaseLock()
      this.writer = undefined
    }
    if (this.port) {
      this.port.removeEventListener("disconnect", this.handleDisconnect)
      try {
        await this.port.close()
      } catch {
        // Port may already be closed after a disconnect.
      }
    }
    this.port = undefined
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.writer) throw new TransportError("Serial port is not open")
    try {
      await this.writer.write(data)
    } catch (error) {
      throw new TransportError("Serial write failed", error)
    }
  }

  onData(listener: (data: Uint8Array) => void): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  onDisconnect(listener: (reason: unknown) => void): () => void {
    this.disconnectListeners.add(listener)
    return () => this.disconnectListeners.delete(listener)
  }

  private readonly handleDisconnect = (event: Event): void => {
    if (!this.stopping) {
      for (const listener of this.disconnectListeners) listener(event)
    }
  }

  private async pump(): Promise<void> {
    while (!this.stopping && this.reader) {
      try {
        const { value, done } = await this.reader.read()
        if (done) break
        if (value) {
          for (const listener of this.dataListeners) {
            listener(new Uint8Array(value))
          }
        }
      } catch (error) {
        if (!this.stopping) {
          for (const listener of this.disconnectListeners) listener(error)
        }
        break
      }
    }
  }
}

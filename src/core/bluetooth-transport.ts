import { TransportError } from "../shared/errors"
import type { FlipperTransport } from "./transport"

const SERVICE = "8fe5b3d5-2e7f-4a98-2a48-7acc60fe0000"
const RX = "19ed82ae-ed21-4c9d-4145-228e61fe0000"
const TX = "19ed82ae-ed21-4c9d-4145-228e62fe0000"
const OVERFLOW = "19ed82ae-ed21-4c9d-4145-228e63fe0000"

export class BluetoothTransport implements FlipperTransport {
  readonly kind = "bluetooth"
  private device?: BluetoothDevice
  private server?: BluetoothRemoteGATTServer
  private rx?: BluetoothRemoteGATTCharacteristic
  private tx?: BluetoothRemoteGATTCharacteristic
  private overflow?: BluetoothRemoteGATTCharacteristic
  private remainingBuffer = 0
  private readonly bufferListeners = new Set<() => void>()
  private readonly dataListeners = new Set<(data: Uint8Array) => void>()
  private readonly disconnectListeners = new Set<(reason: unknown) => void>()

  constructor(private readonly selectedDeviceId?: string) {}

  get connected(): boolean {
    return Boolean(this.server?.connected)
  }

  static supported(): boolean {
    return "bluetooth" in navigator
  }

  static async requestDevice(): Promise<void> {
    if (!BluetoothTransport.supported()) {
      throw new TransportError("Web Bluetooth is unavailable in this browser")
    }
    await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: "Flipper" }, { services: [SERVICE] }],
      optionalServices: [SERVICE, "battery_service", "device_information"]
    })
  }

  async open(): Promise<void> {
    if (!BluetoothTransport.supported()) {
      throw new TransportError("Web Bluetooth is unavailable in this browser")
    }
    const devices = await navigator.bluetooth.getDevices()
    const device = this.selectedDeviceId
      ? devices.find((entry) => entry.id === this.selectedDeviceId)
      : devices[0]
    if (!device?.gatt) {
      throw new TransportError(
        "No authorized Flipper Bluetooth device. Pair Bluetooth from Connect first."
      )
    }
    let server: BluetoothRemoteGATTServer
    try {
      server = await device.gatt.connect()
    } catch (error) {
      throw new TransportError(
        `ChromeOS did not establish a secure bond with ${device.name ?? "this Flipper"}. Web Bluetooth cannot enter the Flipper passkey itself. Open ChromeOS Bluetooth settings, forget this Flipper if needed, start pairing from the Flipper, confirm the displayed PIN in ChromeOS settings, then reconnect here.`,
        error
      )
    }
    this.device = device
    this.server = server
    let service: BluetoothRemoteGATTService
    try {
      service = await server.getPrimaryService(SERVICE)
    } catch (error) {
      throw new TransportError(
        "The paired device does not expose the Flipper serial service. Remove the bond in ChromeOS and pair again with a Flipper Zero.",
        error
      )
    }
    const rx = await service.getCharacteristic(RX)
    const tx = await service.getCharacteristic(TX)
    const overflow = await service.getCharacteristic(OVERFLOW)
    this.rx = rx
    this.tx = tx
    this.overflow = overflow
    device.addEventListener("gattserverdisconnected", this.handleDisconnect, {
      once: true
    })
    rx.addEventListener("characteristicvaluechanged", this.handleRx)
    overflow.addEventListener("characteristicvaluechanged", this.handleOverflow)
    await overflow.startNotifications()
    this.updateRemainingBuffer(await overflow.readValue())
    await rx.startNotifications()
  }

  async close(): Promise<void> {
    this.device?.removeEventListener(
      "gattserverdisconnected",
      this.handleDisconnect
    )
    this.server?.disconnect()
    this.rx?.removeEventListener("characteristicvaluechanged", this.handleRx)
    this.overflow?.removeEventListener(
      "characteristicvaluechanged",
      this.handleOverflow
    )
    this.device = undefined
    this.server = undefined
    this.rx = undefined
    this.tx = undefined
    this.overflow = undefined
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.tx) throw new TransportError("Bluetooth device is not connected")
    const mtuPayload = 244
    try {
      for (let offset = 0; offset < data.length; offset += mtuPayload) {
        const chunk = data.slice(offset, offset + mtuPayload)
        await this.waitForBuffer(chunk.length)
        await this.tx.writeValueWithoutResponse(
          chunk
        )
        this.remainingBuffer = Math.max(0, this.remainingBuffer - chunk.length)
      }
    } catch (error) {
      throw new TransportError("Bluetooth write failed", error)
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

  private readonly handleRx = (event: Event): void => {
    const characteristic = event.target as BluetoothRemoteGATTCharacteristic
    if (!characteristic.value) return
    const data = new Uint8Array(
      characteristic.value.buffer,
      characteristic.value.byteOffset,
      characteristic.value.byteLength
    )
    for (const listener of this.dataListeners) listener(new Uint8Array(data))
  }

  private readonly handleDisconnect = (event: Event): void => {
    for (const listener of this.disconnectListeners) listener(event)
  }

  private readonly handleOverflow = (event: Event): void => {
    const characteristic = event.target as BluetoothRemoteGATTCharacteristic
    if (characteristic.value) this.updateRemainingBuffer(characteristic.value)
  }

  private updateRemainingBuffer(value: DataView): void {
    if (value.byteLength < 4) return
    this.remainingBuffer = value.getInt32(0, false)
    if (this.remainingBuffer > 0) {
      for (const listener of this.bufferListeners) listener()
      this.bufferListeners.clear()
    }
  }

  private async waitForBuffer(required: number): Promise<void> {
    while (this.remainingBuffer < required) {
      await new Promise<void>((resolve) => this.bufferListeners.add(resolve))
    }
  }
}

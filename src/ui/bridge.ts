import { errorMessage, FlipperError } from "../shared/errors"
import { REMEMBERED_BLUETOOTH_KEY } from "../shared/settings"
import { withDeviceActivity } from "../shared/device-activity"
import {
  isFlipperEvent,
  type FlipperResponse,
  type FlipperRequest,
  type ConnectionState,
  type TransportKind
} from "../shared/types"

export class FlipperBridge {
  private readonly eventListeners = new Set<(event: string, detail: unknown) => void>()

  constructor() {
    chrome.runtime.onMessage.addListener((message) => {
      if (!isFlipperEvent(message)) return false
      for (const listener of this.eventListeners) {
        listener(message.event, message.detail)
      }
      return false
    })
  }

  async call<T>(
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    const request: FlipperRequest = {
      channel: "flipper",
      target: "background",
      id: crypto.randomUUID(),
      method,
      params
    }
    const response = (await chrome.runtime.sendMessage(request)) as
      | FlipperResponse<T>
      | undefined
    if (!response) {
      throw new FlipperError("The Flipper connection host did not respond", "NO_RESPONSE")
    }
    if (response.error) throw new FlipperError(response.error)
    return response.result as T
  }

  onEvent(listener: (event: string, detail: unknown) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  async connect(transport: TransportKind, manual = false): Promise<ConnectionState> {
    if (!manual && (transport === "serial" ? "serial" in navigator : "bluetooth" in navigator)) {
      const selectedDevice = await this.findAuthorizedDevice(transport)
      if (selectedDevice !== undefined) {
        await this.call("connection.pauseAutoReconnect")
        return this.call<ConnectionState>("connection.connect", { transport, selectedDevice })
      }
    }

    const pause = this.call("connection.pauseAutoReconnect")
    const pairing = transport === "serial" ? this.pairSerial() : this.pairBluetooth()
    const [, selectedDevice] = await Promise.all([pause, pairing])
    return this.call<ConnectionState>("connection.connect", { transport, selectedDevice })
  }

  private async findAuthorizedDevice(transport: TransportKind): Promise<string | number | undefined> {
    if (transport === "serial") {
      if (!("serial" in navigator)) return undefined
      const ports = (await navigator.serial.getPorts()).filter((port) => {
        const info = port.getInfo()
        return info.usbVendorId === 0x0483 && info.usbProductId === 0x5740
      })
      return ports.length ? 0 : undefined
    }

    if (!("bluetooth" in navigator)) return undefined
    const [devices, stored] = await Promise.all([
      navigator.bluetooth.getDevices(),
      chrome.storage.local.get(REMEMBERED_BLUETOOTH_KEY)
    ])
    const remembered: unknown = stored[REMEMBERED_BLUETOOTH_KEY]
    const ids = Array.isArray(remembered)
      ? remembered.filter((id): id is string => typeof id === "string")
      : []
    return devices.find((device) => ids.includes(device.id))?.id
  }

  withDeviceActivity<T>(action: () => Promise<T>): Promise<T> {
    return withDeviceActivity(() => this.call("connection.state"), action)
  }

  withFirmwareActivity<T>(action: () => Promise<T>): Promise<T> {
    return withDeviceActivity(() => this.call("connection.state"), action, "firmware")
  }

  async requireHostPermission(origin: string): Promise<void> {
    const alreadyGranted = await chrome.permissions.contains({ origins: [origin] })
    if (alreadyGranted) return

    const granted = await chrome.permissions.request({ origins: [origin] })
    if (!granted) {
      throw new FlipperError(
        `Access to ${origin} is required for this operation`,
        "PERMISSION_DENIED"
      )
    }
  }

  async pairSerial(): Promise<number> {
    if (!("serial" in navigator)) {
      throw new FlipperError("Web Serial is unavailable in this browser", "UNSUPPORTED")
    }
    try {
      const selected = await navigator.serial.requestPort({
        filters: [{ usbVendorId: 0x0483, usbProductId: 0x5740 }]
      })
      const ports = (await navigator.serial.getPorts()).filter((port) => {
        const info = port.getInfo()
        return info.usbVendorId === 0x0483 && info.usbProductId === 0x5740
      })
      const index = ports.indexOf(selected)
      if (index < 0) throw new Error("Selected serial port was not retained by Chrome")
      return index
    } catch (error) {
      throw new FlipperError(
        `Serial pairing cancelled or failed: ${errorMessage(error)}`,
        "PAIRING_FAILED",
        error
      )
    }
  }

  async pairBluetooth(): Promise<string> {
    if (!("bluetooth" in navigator)) {
      throw new FlipperError(
        "Web Bluetooth is unavailable in this browser",
        "UNSUPPORTED"
      )
    }
    showBluetoothPairingMessage(
      "Flipper Zero",
      "Select your Flipper in the chooser. Keep it awake and confirm the same numeric code on ChromeOS and the Flipper."
    )
    const selected = await navigator.bluetooth.requestDevice({
      filters: [
        { namePrefix: "Flipper" },
        { services: ["8fe5b3d5-2e7f-4a98-2a48-7acc60fe0000"] }
      ],
      optionalServices: [
        "8fe5b3d5-2e7f-4a98-2a48-7acc60fe0000",
        "battery_service",
        "device_information"
      ]
    })
    if (!selected.gatt) {
      throw new FlipperError("ChromeOS did not expose a GATT server for this device")
    }
    showBluetoothPairingMessage(
      selected.name ?? "Flipper Zero",
      "Connecting. Confirm the numeric code shown by ChromeOS and the Flipper."
    )
    const server = await selected.gatt.connect()
    try {
      const service = await server.getPrimaryService(
        "8fe5b3d5-2e7f-4a98-2a48-7acc60fe0000"
      )
      const protectedCharacteristic = await service.getCharacteristic(
        "19ed82ae-ed21-4c9d-4145-228e63fe0000"
      )
      await protectedCharacteristic.startNotifications()
      await protectedCharacteristic.readValue()
    } catch (error) {
      throw new FlipperError(
        `ChromeOS could not complete secure pairing with ${selected.name ?? "the Flipper"}. Keep the Flipper awake and confirm the numeric code when the ChromeOS prompt appears.`,
        "BLUETOOTH_BOND_FAILED",
        error
      )
    } finally {
      server.disconnect()
    }
    showBluetoothPairingMessage(
      selected.name ?? "Flipper Zero",
      "Pairing complete. Connecting to the Flipper RPC service."
    )
    return selected.id
  }
}

function showBluetoothPairingMessage(name: string, message: string): void {
  window.dispatchEvent(
    new CustomEvent("flipperdock-pairing", {
      detail: { name, message }
    })
  )
}

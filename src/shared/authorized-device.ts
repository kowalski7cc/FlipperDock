import type { TransportKind } from "./types"

export async function findAuthorizedDevice(
  transport: TransportKind,
  bluetoothIds: string[]
): Promise<string | number | undefined> {
  if (transport === "serial") {
    if (!("serial" in navigator)) return undefined
    const ports = (await navigator.serial.getPorts()).filter((port) => {
      const info = port.getInfo()
      return info.usbVendorId === 0x0483 && info.usbProductId === 0x5740
    })
    return ports.length ? 0 : undefined
  }
  if (!("bluetooth" in navigator)) return undefined
  const devices = await navigator.bluetooth.getDevices()
  return devices.find((device) => bluetoothIds.includes(device.id))?.id
}

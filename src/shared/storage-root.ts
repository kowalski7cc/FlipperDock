import type { DeviceInfo } from "./types"

export function preferredStorageRoot(device: DeviceInfo): "/ext" | "/int" {
  if (device.storage?.some((storage) => storage.path === "/ext")) return "/ext"
  if (device.storage?.some((storage) => storage.path === "/int")) return "/int"
  throw new Error("No mountable Flipper storage root is available")
}

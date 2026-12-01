import type { DeviceInfo } from "../shared/types"
import { message } from "../shared/i18n"
import type { FlipperBridge } from "../ui/bridge"
import { UPDATE_FRAME_BASE64 } from "./update-frame"
import { sha256, unpackGzipTar, type ArchiveEntry } from "./archive"

export interface FirmwareChannel {
  id: string
  title: string
  description: string
  versions: FirmwareVersion[]
}

export interface FirmwareVersion {
  version: string
  timestamp: number
  changelog?: string
  files: Array<{
    target: string
    type: string
    url: string
    sha256?: string
  }>
}

export const FIRMWARE_CHANNELS = ["release", "release-candidate", "development"] as const

export function compatibleFirmwareVersions(
  channels: FirmwareChannel[],
  channelId: string,
  target: string | undefined
): FirmwareVersion[] {
  if (!target || !FIRMWARE_CHANNELS.some((id) => id === channelId)) return []
  return channels.find((channel) => channel.id === channelId)?.versions.filter((version) =>
    version.files.some((file) => file.type === "update_tgz" && file.target === target)
  ) ?? []
}

export async function getFirmwareChannels(
  bridge: FlipperBridge,
  requestPermission = true
): Promise<FirmwareChannel[]> {
  if (requestPermission) await bridge.requireHostPermission("https://update.flipperzero.one/*")
  else if (!await chrome.permissions.contains({ origins: ["https://update.flipperzero.one/*"] })) {
    throw new Error(message("firmwareServerPermissionRequired"))
  }
  const response = await fetch(
    "https://update.flipperzero.one/firmware/directory.json",
    { cache: "no-store" }
  )
  if (!response.ok) throw new Error(message("firmwareDirectoryStatus", String(response.status)))
  const data = (await response.json()) as { channels: FirmwareChannel[] }
  return data.channels
}

export type FirmwareStatus = "unknown" | "updateAvailable" | "newer" | "upToDate"

export function firmwareStatus(installed: string | undefined, selected: string | undefined): FirmwareStatus {
  if (!installed || !selected) return "unknown"
  const parse = (version: string): number[] | undefined => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)
    return match ? match.slice(1).map(Number) : undefined
  }
  const current = parse(installed)
  const latest = parse(selected)
  if (!current || !latest) return "unknown"
  for (let i = 0; i < 3; i++) {
    if (current[i]! < latest[i]!) return "updateAvailable"
    if (current[i]! > latest[i]!) return "newer"
  }
  return "upToDate"
}

export function firmwareChannelStatus(
  firmware: DeviceInfo["firmware"],
  selected: string | undefined,
  channel: string
): FirmwareStatus {
  const { version, branch } = firmware ?? {}
  const releaseBranch = branch === "release" || Boolean(
    version && branch && version.replace(/^v/, "") === branch.replace(/^v/, "")
  )
  return channel === "release" && releaseBranch
    ? firmwareStatus(version, selected)
    : "unknown"
}

export async function installFirmware(
  bridge: FlipperBridge,
  input: File | string,
  device: DeviceInfo,
  expectedSha?: string,
  onProgress?: (completed: number, total: number, label: string) => void
): Promise<void> {
  const archive =
    typeof input === "string"
      ? await fetchUpdateArchive(input)
      : await input.arrayBuffer()
  if (expectedSha) {
    const actual = await sha256(new Uint8Array(archive))
    if (actual.toLowerCase() !== expectedSha.toLowerCase()) {
      throw new Error(message("firmwareChecksumMismatch"))
    }
  }
  const entries = await unpackGzipTar(archive)
  await showUpdateImage(bridge)
  try {
    await stageAndStart(bridge, entries, device, onProgress)
  } catch (error) {
    await bridge.call("display.stop").catch(() => undefined)
    throw error
  }
}

async function showUpdateImage(bridge: FlipperBridge): Promise<void> {
  try {
    const frame = Uint8Array.from(atob(UPDATE_FRAME_BASE64), (char) => char.charCodeAt(0))
    await bridge.call("display.show", { data: Array.from(frame) })
  } catch {
    // The placeholder is cosmetic; the update must not depend on it.
  }
}

async function stageAndStart(
  bridge: FlipperBridge,
  entries: ArchiveEntry[],
  device: DeviceInfo,
  onProgress?: (completed: number, total: number, label: string) => void
): Promise<void> {
  const target = device.firmware?.target
  if (!target) throw new Error(message("firmwareDeviceTargetUnknown"))
  const root = entries.find((entry) =>
    /\/?update\.fuf$|\/?update\.json$/.test(entry.path)
  )
  if (!root) throw new Error(message("firmwareNoManifest"))
  const updateDir = `/ext/.tmp/flipperdock-update`
  await bridge.call("storage.mkdir", { path: "/ext/.tmp" }).catch(() => undefined)
  await bridge.call("storage.delete", { path: updateDir, recursive: true }).catch(() => undefined)
  await bridge.call("storage.mkdir", { path: updateDir })
  const prefix = root.path.split("/").slice(0, -1).join("/")
  const selected = entries.filter((entry) =>
    !prefix || entry.path === prefix || entry.path.startsWith(`${prefix}/`)
  )
  for (const [index, entry] of selected.entries()) {
    const relative = prefix ? entry.path.slice(prefix.length + 1) : entry.path
    const remote = `${updateDir}/${relative}`
    await makeParents(bridge, remote)
    await bridge.call("storage.write", {
      path: remote,
      data: Array.from(entry.data)
    })
    onProgress?.(index + 1, selected.length, relative)
  }
  const manifestName = root.path.slice(prefix ? prefix.length + 1 : 0)
  const result = await bridge.call<string>("system.update", {
    manifest: `${updateDir}/${manifestName}`
  })
  if (result !== "OK") throw new Error(message("firmwareRejected", result))
  await bridge.call("system.reboot", { mode: "UPDATE" }).catch(() => undefined)
}

async function fetchUpdateArchive(url: string): Promise<ArrayBuffer> {
  if (!await chrome.permissions.contains({ origins: ["https://update.flipperzero.one/*"] })) {
    throw new Error(message("firmwareServerPermissionRequired"))
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(message("firmwareDownloadStatus", String(response.status)))
  return response.arrayBuffer()
}

async function makeParents(bridge: FlipperBridge, path: string): Promise<void> {
  const segments = path.split("/").filter(Boolean)
  segments.pop()
  let current = ""
  for (const segment of segments) {
    current += `/${segment}`
    if (current === "/ext") continue
    await bridge.call("storage.mkdir", { path: current }).catch(() => undefined)
  }
}

export async function extractBundleForInspection(
  file: File
): Promise<ArchiveEntry[]> {
  return unpackGzipTar(await file.arrayBuffer())
}

import type {
  ConnectionState,
  DeviceInfo,
  FlipperFile,
  StorageRoot,
  TransferProgress
} from "../shared/types"
import { FlipperError } from "../shared/errors"
import { message } from "../shared/i18n"
import type { RpcClient } from "./rpc-client"

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return Uint8Array.from(value as number[])
  return new Uint8Array()
}

export interface PropertyObject {
  [key: string]: string | PropertyObject
}

function expandProperty(
  key: string,
  separator: string,
  value: string
): PropertyObject {
  return key.split(separator).reduceRight<PropertyObject | string>(
    (result, segment) => ({ [segment]: result }),
    value
  ) as PropertyObject
}

function mergeProperties(
  target: PropertyObject,
  source: PropertyObject
): PropertyObject {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key]
    if (
      typeof value === "object" &&
      value !== null &&
      typeof existing === "object" &&
      existing !== null
    ) {
      mergeProperties(existing, value)
    } else if (typeof value === "object" && value !== null) {
      target[key] = mergeProperties({}, value)
    } else {
      target[key] = value
    }
  }
  return target
}

export function formatProperties(
  chunks: unknown,
  separator: "." | "_"
): PropertyObject {
  const values = Array.isArray(chunks) ? chunks : [chunks]
  let result: PropertyObject = {}
  for (const chunk of values) {
    if (!chunk || typeof chunk !== "object") continue
    const property = chunk as { key?: unknown; value?: unknown }
    if (typeof property.key !== "string" || !property.key) continue
    if (
      typeof property.value !== "string" &&
      typeof property.value !== "number" &&
      typeof property.value !== "boolean"
    ) {
      continue
    }
    result = mergeProperties(
      result,
      expandProperty(property.key, separator, String(property.value))
    )
  }
  return result
}

export function flattenProperties(
  properties: PropertyObject,
  prefix = ""
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(properties)) {
    const path = prefix ? `${prefix}_${key}` : key
    if (typeof value === "string") result[path] = value
    else Object.assign(result, flattenProperties(value, path))
  }
  return result
}

export class DeviceApi {
  constructor(private readonly rpc: RpcClient) {}

  async getInfo(transport: "serial" | "bluetooth"): Promise<DeviceInfo> {
    const protobufVersion = (await this.rpc.request(
      "systemProtobufVersionRequest",
      {},
      5_000
    )) as { major: number; minor: number }
    const isLegacyProtocol =
      Number(protobufVersion.major ?? 0) === 0 &&
      Number(protobufVersion.minor ?? 0) < 14
    const devicePayload =
      isLegacyProtocol
        ? await this.rpc.request("systemDeviceInfoRequest", {}, 10_000)
        : await this.rpc.request("propertyGetRequest", { key: "devinfo" }, 10_000)
    const device = flattenProperties(
      formatProperties(devicePayload, isLegacyProtocol ? "_" : ".")
    )
    if (!Object.keys(device).length) {
      throw new FlipperError(
        message("deviceInvalidInfo"),
        "INVALID_DEVICE_INFO"
      )
    }
    const powerPayload =
      isLegacyProtocol
        ? await this.rpc.request("systemPowerInfoRequest", {}, 5_000)
        : await this.rpc.request("propertyGetRequest", { key: "pwrinfo" }, 5_000)
    const power = flattenProperties(
      formatProperties(powerPayload, isLegacyProtocol ? "_" : ".")
    )
    const storage = await Promise.all([
      this.storageRoot("/ext", message("deviceSdCard")),
      this.storageRoot("/int", message("deviceInternal"))
    ])
    const availableStorage = storage.filter((root) => root !== undefined)
    const name = device["hardware_name"] ?? device["dev_name"] ?? "Flipper Zero"
    return {
      name,
      transport,
      protobufVersion,
      firmware: {
        version: device["firmware_version"],
        branch: device["firmware_branch_name"] ?? device["firmware_branch"],
        commit: device["firmware_commit_hash"] ?? device["firmware_commit"],
        target: normalizeFirmwareTarget(
          device["firmware_target"] ?? device["hardware_target"]
        ),
        api:
          device["firmware_api"] ??
          (device["firmware_api_major"] && device["firmware_api_minor"]
            ? `${device["firmware_api_major"]}.${device["firmware_api_minor"]}`
            : undefined),
        buildDate: device["firmware_build_date"]
      },
      hardware: device,
      storage: availableStorage,
      power
    }
  }

  async playAlert(): Promise<void> {
    await this.rpc.request("systemPlayAudiovisualAlertRequest")
  }

  async setDatetime(date = new Date()): Promise<void> {
    await this.rpc.request("systemSetDatetimeRequest", {
      datetime: {
        hour: date.getHours(),
        minute: date.getMinutes(),
        second: date.getSeconds(),
        day: date.getDate(),
        month: date.getMonth() + 1,
        year: date.getFullYear(),
        weekday: date.getDay() || 7
      }
    })
  }

  async list(path: string): Promise<FlipperFile[]> {
    const chunks = asArray<{ file: Array<Record<string, unknown>> }>(
      await this.rpc.request("storageListRequest", { path, includeMd5: true })
    )
    const files = chunks.flatMap((chunk) => chunk.file ?? [])
    return files.map((file) =>
      this.file(path, file)
    ).sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1
      return a.name.localeCompare(b.name)
    })
  }

  async stat(path: string): Promise<FlipperFile> {
    const result = (await this.rpc.request("storageStatRequest", {
      path
    })) as { file: Record<string, unknown> }
    return this.file(parentPath(path), result.file)
  }

  async read(path: string): Promise<Uint8Array> {
    const chunks = asArray<{ file: { data: unknown } }>(
      await this.rpc.request("storageReadRequest", { path }, 5 * 60_000)
    )
    const pieces = chunks
      .map((chunk) => bytes(chunk.file?.data))
      .filter((chunk) => chunk.length)
    const result = new Uint8Array(
      pieces.reduce((length, piece) => length + piece.length, 0)
    )
    let offset = 0
    for (const piece of pieces) {
      result.set(piece, offset)
      offset += piece.length
    }
    return result
  }

  async write(
    path: string,
    content: Uint8Array,
    progress?: (progress: TransferProgress) => void
  ): Promise<void> {
    await this.rpc.writeChunks(path, content, progress)
  }

  async mkdir(path: string): Promise<void> {
    await this.rpc.request("storageMkdirRequest", { path })
  }

  async remove(path: string, recursive = true): Promise<void> {
    await this.rpc.request("storageDeleteRequest", { path, recursive })
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.rpc.request("storageRenameRequest", { oldPath, newPath })
  }

  async appStart(name: string, args = ""): Promise<void> {
    await this.rpc.request("appStartRequest", { name, args })
  }

  async appLoad(path: string): Promise<void> {
    await this.rpc.request("appLoadFileRequest", { path })
  }

  async appButton(button: number): Promise<void> {
    await this.rpc.request("appButtonPressReleaseRequest", { index: button })
  }

  async appPress(selection: { index?: number; args?: string }, release: boolean): Promise<void> {
    await this.rpc.request(release ? "appButtonPressReleaseRequest" : "appButtonPressRequest", selection)
  }

  async appRelease(): Promise<void> {
    await this.rpc.request("appButtonReleaseRequest", {})
  }

  async appExit(): Promise<void> {
    await this.rpc.request("appExitRequest", {})
  }

  async startScreenStream(): Promise<void> {
    await this.rpc.request("guiStartScreenStreamRequest", {})
  }

  async stopScreenStream(): Promise<void> {
    await this.rpc.request("guiStopScreenStreamRequest", {})
  }

  async startVirtualDisplay(frame: Uint8Array): Promise<void> {
    await this.rpc.request("guiStartVirtualDisplayRequest", { firstFrame: { data: frame } })
  }

  async stopVirtualDisplay(): Promise<void> {
    await this.rpc.request("guiStopVirtualDisplayRequest", {})
  }

  async unlockDesktop(): Promise<void> {
    await this.rpc.request("desktopUnlockRequest", {})
  }

  async sendInput(key: number, type = 2): Promise<void> {
    await this.rpc.request("guiSendInputEventRequest", {
      key,
      type
    })
  }

  async reboot(mode: "OS" | "DFU" | "UPDATE" = "OS"): Promise<void> {
    const values = { OS: 0, DFU: 1, UPDATE: 2 } as const
    await this.rpc.request("systemRebootRequest", { mode: values[mode] }, 2_000)
  }

  async update(manifest: string): Promise<string> {
    const response = (await this.rpc.request("systemUpdateRequest", {
      updateManifest: manifest
    }, 30_000)) as { code: number | string }
    const codes = [
      "OK",
      "MANIFEST_PATH_INVALID",
      "MANIFEST_FOLDER_NOT_FOUND",
      "MANIFEST_INVALID",
      "STAGE_MISSING",
      "STAGE_INTEGRITY_ERROR",
      "MANIFEST_POINTER_ERROR",
      "TARGET_MISMATCH",
      "OUTDATED_MANIFEST_VERSION",
      "INT_FULL",
      "UNSPECIFIED_ERROR"
    ]
    if (typeof response.code === "string") return response.code
    return codes[response.code] ?? `UNKNOWN_${response.code}`
  }

  private async storageRoot(
    path: "/ext" | "/int",
    label: string
  ): Promise<StorageRoot | undefined> {
    try {
      const result = (await this.rpc.request(
        "storageInfoRequest",
        { path },
        4_000
      )) as { totalSpace: number; freeSpace: number }
      return {
        path,
        label,
        available: true,
        total: Number(result.totalSpace ?? 0),
        free: Number(result.freeSpace ?? 0)
      }
    } catch {
      return undefined
    }
  }

  private file(parent: string, value: Record<string, unknown>): FlipperFile {
    const name = String(value.name ?? "")
    const type = Number(value.type ?? 0)
    return {
      name,
      path: joinPath(parent, name),
      type: type === 1 || value.type === "DIR" ? "directory" : "file",
      size: Number(value.size ?? 0),
      data: value.data === undefined ? undefined : bytes(value.data),
      md5sum: value.md5sum ? String(value.md5sum) : undefined
    }
  }
}

export function joinPath(parent: string, child: string): string {
  if (child.startsWith("/")) return normalizePath(child)
  return normalizePath(`${parent}/${child}`)
}

export function normalizePath(path: string): string {
  const segments = path.split("/")
  const result: string[] = []
  for (const segment of segments) {
    if (!segment || segment === ".") continue
    if (segment === "..") result.pop()
    else result.push(segment)
  }
  return result.length ? `/${result.join("/")}` : "/"
}

export function parentPath(path: string): string {
  const normalized = normalizePath(path)
  const index = normalized.lastIndexOf("/")
  return index <= 0 ? "/" : normalized.slice(0, index)
}

export function initialConnectionState(): ConnectionState {
  return { status: "disconnected" }
}

export function normalizeFirmwareTarget(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  return /^f\d+$/i.test(trimmed) ? trimmed.toLowerCase() : `f${trimmed.replace(/^f/i, "")}`
}

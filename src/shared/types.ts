export type TransportKind = "serial" | "bluetooth"

export interface DeviceInfo {
  name: string
  transport: TransportKind
  firmware?: {
    version?: string
    branch?: string
    commit?: string
    target?: string
    api?: string
    buildDate?: string
  }
  hardware?: Record<string, string>
  storage?: StorageRoot[]
  power?: Record<string, string>
  protobufVersion?: { major: number; minor: number }
}

export interface StorageRoot {
  path: "/ext" | "/int"
  label: string
  available: boolean
  total: number
  free: number
}

export interface FlipperFile {
  type: "file" | "directory"
  name: string
  size: number
  data?: Uint8Array
  md5sum?: string
  path: string
}

export interface ConnectionState {
  status: "disconnected" | "connecting" | "connected" | "error"
  transport?: TransportKind
  reconnecting?: boolean
  message?: string
  device?: DeviceInfo
}

export interface TransferProgress {
  id: string
  operation: "upload" | "download" | "sync" | "update"
  name: string
  completed: number
  total: number
}

export interface FlipperRequest {
  channel: "flipper"
  target: "background" | "offscreen"
  id: string
  method: string
  params?: Record<string, unknown>
}

export interface FlipperResponse<T = unknown> {
  channel: "flipper-response"
  id: string
  result?: T
  error?: string
}

export interface FlipperEvent {
  channel: "flipper-event"
  event: string
  detail?: unknown
}

export function isFlipperRequest(value: unknown): value is FlipperRequest {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as FlipperRequest).channel === "flipper" &&
      typeof (value as FlipperRequest).method === "string"
  )
}

export function isFlipperEvent(value: unknown): value is FlipperEvent {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as FlipperEvent).channel === "flipper-event"
  )
}

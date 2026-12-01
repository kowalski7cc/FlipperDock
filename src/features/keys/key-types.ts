export type KeyType = "subghz" | "rfid" | "nfc" | "infrared" | "ibutton"

export interface KeyTypeInfo {
  type: KeyType
  label: string
  dir: string
  extension: string
  appName: string
  extras: string[]
}

export const KEY_TYPES: readonly KeyTypeInfo[] = [
  { type: "subghz", label: "Sub-GHz", dir: "subghz", extension: "sub", appName: "Sub-GHz", extras: [] },
  { type: "rfid", label: "RFID 125", dir: "lfrfid", extension: "rfid", appName: "125 kHz RFID", extras: [] },
  { type: "nfc", label: "NFC", dir: "nfc", extension: "nfc", appName: "NFC", extras: ["shd"] },
  { type: "infrared", label: "Infrared", dir: "infrared", extension: "ir", appName: "Infrared", extras: ["irui"] },
  { type: "ibutton", label: "iButton", dir: "ibutton", extension: "ibtn", appName: "iButton", extras: [] }
] as const

export const STORAGE_ROOT = "/ext"

export function keyTypeInfo(type: KeyType): KeyTypeInfo {
  const info = KEY_TYPES.find((item) => item.type === type)
  if (!info) throw new Error(`Unknown key type ${type}`)
  return info
}

/** Resolves a path relative to the storage root (e.g. `subghz/Gate.sub`) to its key type and kind of file. */
export function classifyPath(relative: string): { info: KeyTypeInfo; kind: "key" | "extra"; extension: string } | undefined {
  const dir = relative.split("/")[0]
  const info = KEY_TYPES.find((item) => item.dir === dir)
  if (!info) return undefined
  const name = relative.split("/").pop() ?? ""
  if (name.startsWith(".")) return undefined
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : ""
  if (extension === info.extension) return { info, kind: "key", extension }
  if (info.extras.includes(extension)) return { info, kind: "extra", extension }
  return undefined
}

export function devicePath(relative: string): string {
  return `${STORAGE_ROOT}/${relative}`
}

export function baseName(relative: string): string {
  const name = relative.split("/").pop() ?? relative
  return name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name
}

export function stripExtension(relative: string): string {
  return relative.includes(".") ? relative.slice(0, relative.lastIndexOf(".")) : relative
}

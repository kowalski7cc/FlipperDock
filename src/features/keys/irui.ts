export type IruiKeyRef = string | undefined

export type IruiAxis = "start" | "center" | "end"
export interface IruiAlignment { horizontal: IruiAxis; vertical: IruiAxis }

export interface IruiPosition {
  x: number
  y: number
  width: number
  height: number
  alignment: IruiAlignment
  zIndex: number
}

export type IruiButtonKind =
  | { kind: "power"; key: IruiKeyRef }
  | { kind: "icon"; key: IruiKeyRef; icon: string }
  | { kind: "text"; key: IruiKeyRef; text: string }
  | { kind: "image"; key: IruiKeyRef; src: string }
  | { kind: "dpad"; up: IruiKeyRef; down: IruiKeyRef; left: IruiKeyRef; right: IruiKeyRef; ok: IruiKeyRef }
  | { kind: "navigation"; up: IruiKeyRef; down: IruiKeyRef; left: IruiKeyRef; right: IruiKeyRef }
  | { kind: "rocker"; role: "volume" | "channel"; add: IruiKeyRef; reduce: IruiKeyRef }
  | { kind: "shutter"; key: IruiKeyRef }
  | { kind: "unknown" }

export type IruiButton = IruiButtonKind & { position: IruiPosition }

export interface IruiPage {
  buttons: IruiButton[]
}

export interface IruiRemote {
  pages: IruiPage[]
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)

function keyRef(value: unknown): IruiKeyRef {
  if (!isObject(value)) return undefined
  const name = value.key_name
  return typeof name === "string" && name && value.type !== "EMPTY" && value.type !== "UNKNOWN" ? name : undefined
}

/** The Android app lays every page out on a fixed 5x11 grid with a 375:692 aspect ratio. */
export const IRUI_COLUMNS = 5
export const IRUI_ROWS = 11
export const IRUI_ASPECT = "375 / 692"

const ALIGNMENTS: Record<string, IruiAlignment> = {
  TOP_LEFT: { horizontal: "start", vertical: "start" },
  TOP_RIGHT: { horizontal: "end", vertical: "start" },
  BOTTOM_LEFT: { horizontal: "start", vertical: "end" },
  BOTTOM_RIGHT: { horizontal: "end", vertical: "end" },
  CENTER_LEFT: { horizontal: "start", vertical: "center" },
  CENTER_RIGHT: { horizontal: "end", vertical: "center" }
}

function alignmentOf(value: unknown): IruiAlignment {
  return (typeof value === "string" ? ALIGNMENTS[value] : undefined) ?? { horizontal: "center", vertical: "center" }
}

function position(value: unknown): IruiPosition {
  const raw = isObject(value) ? value : {}
  const num = (field: string, fallback: number): number => {
    const item = raw[field]
    return typeof item === "number" && Number.isFinite(item) ? item : fallback
  }
  const alignment = alignmentOf(raw.alignment)
  return {
    x: Math.max(0, num("x", 0)),
    y: Math.max(0, num("y", 0)),
    width: Math.max(1, num("container_width", 1)),
    height: Math.max(1, num("container_height", 1)),
    alignment,
    zIndex: num("z_index", 0)
  }
}

/** Files often omit the container size of a pad, which only fits the arrows when it spans at least 3x3 cells. */
function padSize(pos: IruiPosition): IruiPosition {
  return { ...pos, width: Math.max(3, pos.width), height: Math.max(3, pos.height) }
}

function button(value: unknown): IruiButton | undefined {
  if (!isObject(value) || !isObject(value.data)) return undefined
  const data = value.data
  const pos = position(value.position)
  const key = keyRef(data.key_id)
  const four = {
    up: keyRef(data.up_key_id),
    down: keyRef(data.down_key_id),
    left: keyRef(data.left_key_id),
    right: keyRef(data.right_key_id)
  }
  switch (data.type) {
    case "POWER":
      return { kind: "power", key, position: pos }
    case "ICON":
      return { kind: "icon", key, icon: typeof data.icon_id === "string" ? data.icon_id : "UNKNOWN", position: pos }
    case "TEXT":
      return { kind: "text", key, text: typeof data.text === "string" ? data.text : "", position: pos }
    case "BASE64_IMAGE": {
      const raw = typeof data.png_base64 === "string" ? data.png_base64 : ""
      const src = raw.startsWith("data:") ? raw : `data:image/png;base64,${raw}`
      return { kind: "image", key, src, position: pos }
    }
    case "OK_NAVIGATION":
      return { kind: "dpad", ...four, ok: keyRef(data.ok_key_id), position: padSize(pos) }
    case "NAVIGATION":
      return { kind: "navigation", ...four, position: padSize(pos) }
    case "VOLUME":
    case "CHANNEL":
      return {
        kind: "rocker",
        role: data.type === "VOLUME" ? "volume" : "channel",
        add: keyRef(data.add_key_id),
        reduce: keyRef(data.reduce_key_id),
        position: { ...pos, height: Math.max(2, pos.height) }
      }
    case "SHUTTER":
      return { kind: "shutter", key, position: pos }
    default:
      return { kind: "unknown", position: pos }
  }
}

export function parseIrui(text: string): IruiRemote {
  const root: unknown = JSON.parse(text)
  const rawPages = isObject(root) && Array.isArray(root.pages) ? root.pages : []
  const pages = rawPages.map((page): IruiPage => {
    const rawButtons = isObject(page) && Array.isArray(page.buttons) ? page.buttons : []
    const buttons = rawButtons.map(button).filter((item): item is IruiButton => item !== undefined)
    return { buttons: buttons.sort((a, b) => a.position.zIndex - b.position.zIndex) }
  })
  return { pages }
}

/** All key names referenced by a page, used to find broken references. */
export function referencedKeys(button: IruiButton): string[] {
  const keys: IruiKeyRef[] =
    button.kind === "dpad"
      ? [button.up, button.down, button.left, button.right, button.ok]
      : button.kind === "navigation"
        ? [button.up, button.down, button.left, button.right]
        : button.kind === "rocker"
          ? [button.add, button.reduce]
          : button.kind === "unknown"
            ? []
            : [button.key]
  return keys.filter((key): key is string => key !== undefined)
}

import { message } from "../shared/i18n"

export interface ScreenPixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

export function decodeScreenFrame(frame: unknown): ScreenPixels {
  if (!frame || typeof frame !== "object") throw new Error(message("screenInvalidFrame"))
  const { data, orientation } = frame as { data?: unknown; orientation?: unknown }
  if (!Array.isArray(data) || data.length !== 1024 ||
    !data.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) {
    throw new Error(message("screenInvalidFrameData"))
  }
  const orientations: Record<string, number> = {
    HORIZONTAL: 0,
    HORIZONTAL_FLIP: 1,
    VERTICAL: 2,
    VERTICAL_FLIP: 3
  }
  const rotation = typeof orientation === "number"
    ? orientation
    : orientations[String(orientation)]
  if (rotation === undefined || !Number.isInteger(rotation) || rotation < 0 || rotation > 3) {
    throw new Error(message("screenInvalidOrientation"))
  }
  const width = rotation >= 2 ? 64 : 128
  const height = rotation >= 2 ? 128 : 64
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 128; x++) {
      const set = (data[Math.floor(y / 8) * 128 + x] & (1 << (y & 7))) !== 0
      const targetX = rotation === 1 ? 127 - x : rotation === 2 ? 63 - y : rotation === 3 ? y : x
      const targetY = rotation === 1 ? 63 - y : rotation === 2 ? x : rotation === 3 ? 127 - x : y
      const offset = (targetY * width + targetX) * 4
      pixels[offset] = set ? 0 : 255
      pixels[offset + 1] = set ? 0 : 130
      pixels[offset + 2] = set ? 0 : 1
      pixels[offset + 3] = 255
    }
  }
  return { width, height, data: pixels }
}

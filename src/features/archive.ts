import { message } from "../shared/i18n"

export interface ArchiveEntry {
  path: string
  data: Uint8Array
}

export async function unpackGzipTar(buffer: ArrayBuffer): Promise<ArchiveEntry[]> {
  if (!("DecompressionStream" in globalThis)) {
    throw new Error(message("archiveGzipUnsupported"))
  }
  const stream = new Blob([buffer]).stream().pipeThrough(
    new DecompressionStream("gzip")
  )
  const tar = new Uint8Array(await new Response(stream).arrayBuffer())
  const entries: ArchiveEntry[] = []
  const decoder = new TextDecoder()
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.slice(offset, offset + 512)
    offset += 512
    if (header.every((byte) => byte === 0)) break
    const name = readString(decoder, header, 0, 100)
    const prefix = readString(decoder, header, 345, 155)
    const size = Number.parseInt(readString(decoder, header, 124, 12).trim(), 8) || 0
    const type = String.fromCharCode(header[156] ?? 0)
    const path = prefix ? `${prefix}/${name}` : name
    const segments = path.split("/")
    if (path.startsWith("/") || path.includes("\\") || segments.includes("..")) {
      throw new Error(message("archiveUnsafeFirmwarePath", path))
    }
    if (type !== "5" && size > 0) {
      entries.push({ path, data: tar.slice(offset, offset + size) })
    }
    offset += Math.ceil(size / 512) * 512
  }
  return entries
}

function readString(
  decoder: TextDecoder,
  bytes: Uint8Array,
  offset: number,
  length: number
): string {
  const end = bytes.indexOf(0, offset)
  const slice = bytes.slice(
    offset,
    end >= offset && end < offset + length ? end : offset + length
  )
  return decoder.decode(slice)
}

export async function sha256(data: Uint8Array): Promise<string> {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
  const digest = await crypto.subtle.digest("SHA-256", buffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

import { errorMessage } from "../../shared/errors"
import { classifyPath, devicePath, KEY_TYPES, STORAGE_ROOT, stripExtension } from "./key-types"
import { newRecord, type KeyRecord, type KeyStore, type SyncState } from "./store"

export interface ArchiveBridge {
  call<T>(method: string, params?: Record<string, unknown>): Promise<T>
}

interface RemoteFile {
  type: "file" | "directory"
  name: string
  path: string
  md5sum?: string
  size?: number
}

const SIZE_LIMIT_BYTES = 10 * 1024 * 1024

export interface SyncProgress {
  stage: "scan" | "keys" | "favorites" | "finish"
  done: number
  total: number
  label?: string
}

export interface SyncResult {
  downloaded: number
  uploaded: number
  removedOnDevice: number
  removedLocally: number
  conflicts: number
  favoritesChanged: boolean
}

interface DeviceKey {
  id: string
  files: Record<string, string>
  signature: string
}

const FAVORITES_PATH = `${STORAGE_ROOT}/favorites.txt`
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function notFound(error: unknown): boolean {
  return /ERROR_STORAGE_(NOT_EXIST|INVALID_NAME)/.test(errorMessage(error))
}

// Like the Android app, only the top level of each key folder is scanned: subfolders such as nfc/assets are ignored.
async function listFolder(bridge: ArchiveBridge, path: string, out: RemoteFile[]): Promise<void> {
  let entries: RemoteFile[]
  try {
    entries = await bridge.call<RemoteFile[]>("storage.list", { path })
  } catch (error) {
    if (notFound(error)) return
    throw error
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue
    if (entry.type !== "file" || (entry.size ?? 0) > SIZE_LIMIT_BYTES) continue
    out.push(entry)
  }
}

/** Lists every key on the device, grouping companion files (`.irui`, `.shd`) with their key. */
export async function scanDevice(bridge: ArchiveBridge): Promise<Map<string, DeviceKey>> {
  const files: RemoteFile[] = []
  for (const info of KEY_TYPES) await listFolder(bridge, devicePath(info.dir), files)
  const keys = new Map<string, DeviceKey>()
  const extras: Array<{ id: string; extension: string; md5: string }> = []
  for (const file of files) {
    const relative = file.path.slice(STORAGE_ROOT.length + 1)
    const found = classifyPath(relative)
    if (!found) continue
    const md5 = file.md5sum ?? `size:${relative}`
    if (found.kind === "key") keys.set(relative, { id: relative, files: { "": md5 }, signature: "" })
    else extras.push({ id: `${stripExtension(relative)}.${found.info.extension}`, extension: found.extension, md5 })
  }
  for (const extra of extras) {
    const key = keys.get(extra.id)
    if (key) key.files[extra.extension] = extra.md5
  }
  for (const key of keys.values()) {
    key.signature = Object.entries(key.files)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([extension, md5]) => `${extension}=${md5}`)
      .join("|")
  }
  return keys
}

async function readText(bridge: ArchiveBridge, path: string): Promise<string> {
  const data = await bridge.call<number[]>("storage.read", { path })
  return decoder.decode(Uint8Array.from(data))
}

async function writeText(bridge: ArchiveBridge, path: string, text: string, made: Set<string>): Promise<void> {
  const parts = path.split("/").slice(1, -1)
  let current = ""
  for (const part of parts) {
    current += `/${part}`
    if (current === STORAGE_ROOT || made.has(current)) continue
    try {
      await bridge.call("storage.mkdir", { path: current })
    } catch (error) {
      if (!errorMessage(error).includes("ERROR_STORAGE_EXIST")) throw error
    }
    made.add(current)
  }
  await bridge.call("storage.write", { path, data: Array.from(encoder.encode(text)) })
}

async function removeFile(bridge: ArchiveBridge, path: string): Promise<void> {
  try {
    await bridge.call("storage.delete", { path, recursive: false })
  } catch (error) {
    if (!notFound(error)) throw error
  }
}

async function download(bridge: ArchiveBridge, key: DeviceKey, existing: KeyRecord | undefined): Promise<KeyRecord> {
  const content = await readText(bridge, devicePath(key.id))
  const extras: Record<string, string> = {}
  const stem = stripExtension(key.id)
  for (const extension of Object.keys(key.files)) {
    if (extension) extras[extension] = await readText(bridge, devicePath(`${stem}.${extension}`))
  }
  const base = existing ?? newRecord(key.id, content)
  return { ...base, content, extras, deleted: false, purge: false, modified: false, updatedAt: Date.now() }
}

async function upload(bridge: ArchiveBridge, record: KeyRecord, made: Set<string>): Promise<void> {
  await writeText(bridge, devicePath(record.id), record.content, made)
  const stem = stripExtension(record.id)
  for (const [extension, text] of Object.entries(record.extras)) {
    await writeText(bridge, devicePath(`${stem}.${extension}`), text, made)
  }
}

async function removeFromDevice(bridge: ArchiveBridge, key: DeviceKey): Promise<void> {
  const stem = stripExtension(key.id)
  for (const extension of Object.keys(key.files)) {
    if (extension) await removeFile(bridge, devicePath(`${stem}.${extension}`))
  }
  await removeFile(bridge, devicePath(key.id))
}

export function parseFavorites(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function toKeyId(line: string): string | undefined {
  const match = /^\/(?:ext|any)\/(.+)$/.exec(line)
  return match?.[1] && classifyPath(match[1]) ? match[1] : undefined
}

async function conflictId(store: KeyStore, id: string): Promise<string> {
  const dot = id.lastIndexOf(".")
  for (let n = 0; ; n++) {
    const candidate = `${id.slice(0, dot)}_local${n ? n + 1 : ""}${id.slice(dot)}`
    if (!(await store.get(candidate))) return candidate
  }
}

export async function syncArchive(bridge: ArchiveBridge, store: KeyStore, onProgress: (progress: SyncProgress) => void = () => undefined): Promise<SyncResult> {
  const result: SyncResult = { downloaded: 0, uploaded: 0, removedOnDevice: 0, removedLocally: 0, conflicts: 0, favoritesChanged: false }
  onProgress({ stage: "scan", done: 0, total: 0 })
  const device = await scanDevice(bridge)
  const state = await store.getSync()
  const records = new Map((await store.all()).map((record) => [record.id, record]))
  const ids = [...new Set([...device.keys(), ...records.keys()])].sort()
  const made = new Set<string>()
  let done = 0

  for (const id of ids) {
    onProgress({ stage: "keys", done, total: ids.length, label: id })
    done++
    const dev = device.get(id)
    const local = records.get(id)
    const known = state.manifest[id]
    const devChanged = dev !== undefined && known !== dev.signature

    if (local?.deleted) {
      if (dev && devChanged && !local.purge && known !== undefined) {
        await store.put(await download(bridge, dev, local))
        result.downloaded++
      } else {
        if (dev) {
          await removeFromDevice(bridge, dev)
          result.removedOnDevice++
        }
        if (local.purge) await store.remove(id)
      }
    } else if (dev && !local) {
      if (known !== undefined && !devChanged) {
        await removeFromDevice(bridge, dev)
        result.removedOnDevice++
      } else {
        await store.put(await download(bridge, dev, undefined))
        result.downloaded++
      }
    } else if (dev && local) {
      if (devChanged && local.modified) {
        const copy = { ...local, id: await conflictId(store, id), modified: true, favorite: false }
        copy.name = copy.id.split("/").pop()!.replace(/\.[^.]+$/, "")
        await store.put(copy)
        await store.put(await download(bridge, dev, local))
        result.conflicts++
        result.downloaded++
      } else if (devChanged) {
        await store.put(await download(bridge, dev, local))
        result.downloaded++
      } else if (local.modified) {
        await upload(bridge, local, made)
        await store.put({ ...local, modified: false })
        result.uploaded++
      }
    } else if (local) {
      if (known !== undefined && !local.modified) {
        await store.remove(id)
        result.removedLocally++
      } else {
        await upload(bridge, local, made)
        await store.put({ ...local, modified: false })
        result.uploaded++
      }
    }
  }

  onProgress({ stage: "favorites", done: ids.length, total: ids.length })
  const lines = await readFavoritesFile(bridge)
  const remaining = new Map((await store.all()).filter((record) => !record.deleted).map((record) => [record.id, record]))
  const last = new Set(state.favorites)
  const deviceFavorites = new Set(lines.map(toKeyId).filter((id): id is string => id !== undefined))
  const merged = new Set<string>()
  for (const id of remaining.keys()) {
    const local = remaining.get(id)!.favorite
    const wasFavorite = last.has(id)
    const onDevice = deviceFavorites.has(id)
    const favorite = local !== wasFavorite ? local : onDevice
    if (favorite) merged.add(id)
    if (favorite !== local) await store.put({ ...remaining.get(id)!, favorite })
  }
  const nextLines = [
    ...lines.filter((line) => {
      const id = toKeyId(line)
      return id === undefined ? true : merged.has(id)
    }),
    ...[...merged].filter((id) => !lines.some((line) => toKeyId(line) === id)).map(devicePath)
  ]
  if (nextLines.join("\n") !== lines.join("\n")) {
    await writeText(bridge, FAVORITES_PATH, nextLines.join("\n") + (nextLines.length ? "\n" : ""), made)
    result.favoritesChanged = true
  }

  onProgress({ stage: "finish", done: ids.length, total: ids.length })
  const fresh = await scanDevice(bridge)
  const finalManifest: Record<string, string> = {}
  for (const record of await store.all()) {
    const key = fresh.get(record.id)
    if (key && !record.deleted && !record.modified) finalManifest[record.id] = key.signature
  }
  const next: SyncState = { manifest: finalManifest, favorites: [...merged], lastSync: Date.now() }
  await store.putSync(next)
  return result
}

async function readFavoritesFile(bridge: ArchiveBridge): Promise<string[]> {
  try {
    return parseFavorites(await readText(bridge, FAVORITES_PATH))
  } catch (error) {
    if (notFound(error)) return []
    throw error
  }
}

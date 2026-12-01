import { openDB, type DBSchema, type IDBPDatabase } from "idb"

interface CacheRecord {
  path: string
  data: Blob
  size: number
  modified: number
  hash: string
  direction: "device" | "browser"
}

interface FlipperDockDB extends DBSchema {
  files: {
    key: string
    value: CacheRecord
    indexes: { "by-modified": number }
  }
  metadata: {
    key: string
    value: { key: string; value: unknown; modified: number }
  }
}

let database: Promise<IDBPDatabase<FlipperDockDB>> | undefined

function db(): Promise<IDBPDatabase<FlipperDockDB>> {
  database ??= openDB<FlipperDockDB>("flipperdock", 1, {
    upgrade(instance) {
      const files = instance.createObjectStore("files", { keyPath: "path" })
      files.createIndex("by-modified", "modified")
      instance.createObjectStore("metadata", { keyPath: "key" })
    }
  })
  return database
}

export async function cacheBytes(
  path: string,
  data: Uint8Array,
  direction: "device" | "browser"
): Promise<void> {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
  const digest = await crypto.subtle.digest("SHA-256", buffer)
  await (await db()).put("files", {
    path,
    data: new Blob([buffer]),
    size: data.byteLength,
    modified: Date.now(),
    hash: Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join(""),
    direction
  })
}

export async function getCachedFile(path: string): Promise<Uint8Array | undefined> {
  const record = await (await db()).get("files", path)
  return record ? new Uint8Array(await record.data.arrayBuffer()) : undefined
}

export async function deleteCachedFile(path: string): Promise<void> {
  await (await db()).delete("files", path)
}

export async function listCachedFiles(): Promise<CacheRecord[]> {
  return (await db()).getAll("files")
}

export async function setMetadata(key: string, value: unknown): Promise<void> {
  await (await db()).put("metadata", { key, value, modified: Date.now() })
}

export async function getMetadata<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get("metadata", key))?.value as T | undefined
}

export async function clearCache(): Promise<void> {
  const instance = await db()
  const tx = instance.transaction(["files", "metadata"], "readwrite")
  await tx.objectStore("files").clear()
  await tx.objectStore("metadata").clear()
  await tx.done
}

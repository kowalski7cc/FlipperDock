import { openDB, type DBSchema, type IDBPDatabase } from "idb"
import { message } from "../../shared/i18n"
import { baseName, classifyPath, type KeyType } from "./key-types"

export interface KeyRecord {
  /** Path relative to the storage root, e.g. `subghz/Gate.sub` */
  id: string
  type: KeyType
  name: string
  content: string
  /** Companion files keyed by extension (`irui`, `shd`) */
  extras: Record<string, string>
  note: string
  favorite: boolean
  /** Soft-deleted; removed from the Flipper on the next sync */
  deleted: boolean
  /** Deleted for good (e.g. renamed away); hidden from the trash and dropped after the next sync */
  purge?: boolean
  /** Edited locally since the last sync */
  modified: boolean
  updatedAt: number
}

export interface SyncState {
  /** Device signature of every key as of the last sync */
  manifest: Record<string, string>
  favorites: string[]
  lastSync?: number
}

export interface KeyStore {
  all(): Promise<KeyRecord[]>
  get(id: string): Promise<KeyRecord | undefined>
  put(record: KeyRecord): Promise<void>
  remove(id: string): Promise<void>
  getSync(): Promise<SyncState>
  putSync(state: SyncState): Promise<void>
  subscribe(listener: () => void): () => void
}

export function newRecord(id: string, content: string, extras: Record<string, string> = {}): KeyRecord {
  const info = classifyPath(id)
  if (!info) throw new Error(message("archiveInvalidPath", id))
  return {
    id,
    type: info.info.type,
    name: baseName(id),
    content,
    extras,
    note: "",
    favorite: false,
    deleted: false,
    modified: false,
    updatedAt: Date.now()
  }
}

const EMPTY_SYNC: SyncState = { manifest: {}, favorites: [] }

abstract class Notifier {
  private readonly listeners = new Set<() => void>()
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  protected notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export class MemoryKeyStore extends Notifier implements KeyStore {
  private readonly records = new Map<string, KeyRecord>()
  private sync: SyncState = structuredClone(EMPTY_SYNC)

  async all(): Promise<KeyRecord[]> {
    return [...this.records.values()].map((record) => structuredClone(record))
  }
  async get(id: string): Promise<KeyRecord | undefined> {
    const record = this.records.get(id)
    return record && structuredClone(record)
  }
  async put(record: KeyRecord): Promise<void> {
    this.records.set(record.id, structuredClone(record))
    this.notify()
  }
  async remove(id: string): Promise<void> {
    this.records.delete(id)
    this.notify()
  }
  async getSync(): Promise<SyncState> {
    return structuredClone(this.sync)
  }
  async putSync(state: SyncState): Promise<void> {
    this.sync = structuredClone(state)
    this.notify()
  }
}

interface ArchiveDB extends DBSchema {
  keys: { key: string; value: KeyRecord }
  sync: { key: string; value: SyncState & { key: string } }
}

export class IndexedDbKeyStore extends Notifier implements KeyStore {
  private database: Promise<IDBPDatabase<ArchiveDB>> | undefined
  private channel: BroadcastChannel | undefined

  private db(): Promise<IDBPDatabase<ArchiveDB>> {
    if (!this.channel && typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("flipperdock-archive")
      this.channel.addEventListener("message", () => this.notify())
    }
    this.database ??= openDB<ArchiveDB>("flipperdock-archive", 1, {
      upgrade(instance) {
        instance.createObjectStore("keys", { keyPath: "id" })
        instance.createObjectStore("sync", { keyPath: "key" })
      }
    })
    return this.database
  }

  private changed(): void {
    this.notify()
    this.channel?.postMessage("changed")
  }

  async all(): Promise<KeyRecord[]> {
    return (await this.db()).getAll("keys")
  }
  async get(id: string): Promise<KeyRecord | undefined> {
    return (await this.db()).get("keys", id)
  }
  async put(record: KeyRecord): Promise<void> {
    await (await this.db()).put("keys", record)
    this.changed()
  }
  async remove(id: string): Promise<void> {
    await (await this.db()).delete("keys", id)
    this.changed()
  }
  async getSync(): Promise<SyncState> {
    const stored = await (await this.db()).get("sync", "state")
    return stored ? { manifest: stored.manifest, favorites: stored.favorites, lastSync: stored.lastSync } : structuredClone(EMPTY_SYNC)
  }
  async putSync(state: SyncState): Promise<void> {
    await (await this.db()).put("sync", { key: "state", ...state })
    this.changed()
  }
}

export const keyStore: KeyStore = new IndexedDbKeyStore()

export async function setFavorite(store: KeyStore, id: string, favorite: boolean): Promise<void> {
  const record = await store.get(id)
  if (record) await store.put({ ...record, favorite })
}

export async function setNote(store: KeyStore, id: string, note: string): Promise<void> {
  const record = await store.get(id)
  if (record) await store.put({ ...record, note })
}

/** Content edits mark the key as modified so the next sync uploads it. */
export async function updateContent(store: KeyStore, id: string, content: string): Promise<void> {
  const record = await store.get(id)
  if (record) await store.put({ ...record, content, modified: true, updatedAt: Date.now() })
}

export async function softDelete(store: KeyStore, id: string): Promise<void> {
  const record = await store.get(id)
  if (record) await store.put({ ...record, deleted: true, favorite: false, updatedAt: Date.now() })
}

export async function restore(store: KeyStore, id: string): Promise<void> {
  const record = await store.get(id)
  if (record) await store.put({ ...record, deleted: false, modified: true, updatedAt: Date.now() })
}

/** Renaming moves the record under a new id; the old path is removed from the device on the next sync. */
export async function renameKey(store: KeyStore, id: string, name: string): Promise<string> {
  const record = await store.get(id)
  if (!record) throw new Error(message("archiveKeyNotFound"))
  const clean = name.trim().replace(/[\\/:*?"<>|]/g, "")
  if (!clean) throw new Error(message("archiveNameEmpty"))
  const dir = id.slice(0, id.lastIndexOf("/") + 1)
  const extension = id.slice(id.lastIndexOf(".") + 1)
  const nextId = `${dir}${clean}.${extension}`
  if (nextId === id) return id
  if (await store.get(nextId)) throw new Error(message("archiveNameExists", clean))
  await store.put({ ...record, id: nextId, name: clean, modified: true, updatedAt: Date.now() })
  await store.put({ ...record, deleted: true, purge: true, favorite: false, updatedAt: Date.now() })
  return nextId
}

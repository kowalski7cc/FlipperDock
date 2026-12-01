import { useCallback, useEffect, useRef, useState } from "react"
import { errorMessage } from "../../shared/errors"
import { message } from "../../shared/i18n"
import type { ConnectionState } from "../../shared/types"
import { keyStore, type KeyRecord, type KeyStore } from "../../features/keys/store"
import { syncArchive, type SyncProgress, type SyncResult } from "../../features/keys/sync"
import type { FlipperBridge } from "../bridge"

/** Holds the archive device lock and keeps the connection awake until the returned function is called. */
export function acquireDevice(bridge: FlipperBridge): Promise<() => void> {
  return new Promise((resolve, reject) => {
    void navigator.locks.request("flipperdock-archive", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        reject(new Error(message("archiveDeviceBusy")))
        return
      }
      let release: () => void = () => undefined
      const released = new Promise<void>((done) => {
        release = done
      })
      try {
        await bridge.withDeviceActivity(async () => {
          resolve(release)
          await released
        })
      } catch (error) {
        reject(error)
      }
    })
  })
}

export function useRecords(store: KeyStore = keyStore): { records: KeyRecord[]; loaded: boolean; lastSync?: number } {
  const [records, setRecords] = useState<KeyRecord[]>([])
  const [loaded, setLoaded] = useState(false)
  const [lastSync, setLastSync] = useState<number>()

  useEffect(() => {
    let active = true
    const load = async (): Promise<void> => {
      const [all, state] = await Promise.all([store.all(), store.getSync()])
      if (!active) return
      setRecords(all)
      setLastSync(state.lastSync)
      setLoaded(true)
    }
    void load()
    const unsubscribe = store.subscribe(() => void load())
    return () => {
      active = false
      unsubscribe()
    }
  }, [store])

  return { records, loaded, lastSync }
}

export interface SyncController {
  syncing: boolean
  progress?: SyncProgress
  error?: string
  summary?: SyncResult
  run(): Promise<void>
}

export function useSync(bridge: FlipperBridge, connection: ConnectionState, store: KeyStore = keyStore): SyncController {
  const [syncing, setSyncing] = useState(false)
  const [progress, setProgress] = useState<SyncProgress>()
  const [error, setError] = useState<string>()
  const [summary, setSummary] = useState<SyncResult>()
  const busy = useRef(false)
  const connected = connection.status === "connected"

  const run = useCallback(async (): Promise<void> => {
    if (busy.current || !connected) return
    busy.current = true
    setSyncing(true)
    setError(undefined)
    try {
      const release = await acquireDevice(bridge)
      try {
        setSummary(await syncArchive(bridge, store, setProgress))
      } finally {
        release()
      }
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      busy.current = false
      setSyncing(false)
      setProgress(undefined)
    }
  }, [bridge, connected, store])

  const autoSynced = useRef(false)
  useEffect(() => {
    if (!connected) {
      autoSynced.current = false
      return
    }
    if (autoSynced.current) return
    autoSynced.current = true
    void run()
  }, [connected, run])

  return { syncing, progress, error, summary, run }
}

export function timeAgo(timestamp: number | undefined, now = Date.now()): string {
  if (!timestamp) return message("archiveNeverSynced")
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000))
  if (seconds < 45) return message("archiveSyncedNow")
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return message("archiveSyncedMinutes", String(minutes))
  const hours = Math.round(minutes / 60)
  if (hours < 24) return message("archiveSyncedHours", String(hours))
  return message("archiveSyncedDays", String(Math.round(hours / 24)))
}

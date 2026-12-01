import { errorMessage } from "../../shared/errors"
import type { DeviceInfo } from "../../shared/types"
import type { ArchiveBridge } from "./sync"
import { devicePath, keyTypeInfo, stripExtension, type KeyType } from "./key-types"
import type { KeyRecord } from "./store"

export type EmulateErrorKind = "locked" | "forbidden-frequency" | "unsupported" | "failed"

export class EmulateError extends Error {
  constructor(readonly kind: EmulateErrorKind, message: string) {
    super(message)
    this.name = "EmulateError"
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function classify(error: unknown, type: KeyType): EmulateError {
  if (error instanceof EmulateError) return error
  const message = errorMessage(error)
  if (/ERROR_APP_SYSTEM_LOCKED/.test(message)) return new EmulateError("locked", "Another app is running on the Flipper. Close it and try again.")
  if (type === "subghz" && /forbidden|region|frequency|ERROR_APP_CANT_START/i.test(message)) {
    return new EmulateError("forbidden-frequency", "This frequency can't be transmitted in your Flipper's region.")
  }
  return new EmulateError("failed", message)
}

function rpc(device: DeviceInfo | undefined): (minor: number) => boolean {
  const version = device?.protobufVersion
  return (minor) => (version ? version.major > 0 || version.minor >= minor : false)
}

interface Target {
  path: string
  cleanup(): Promise<void>
}

/** Emulation needs the file on the Flipper; unsynced edits are staged as a hidden temporary copy. */
async function prepareTarget(bridge: ArchiveBridge, record: KeyRecord, onDevice: boolean): Promise<Target> {
  if (onDevice) return { path: devicePath(record.id), cleanup: async () => undefined }
  const info = keyTypeInfo(record.type)
  const path = devicePath(`${info.dir}/.flipperdock-${crypto.randomUUID()}.${info.extension}`)
  const base = stripExtension(path)
  const written: string[] = []
  const write = async (target: string, text: string): Promise<void> => {
    await bridge.call("storage.write", { path: target, data: Array.from(new TextEncoder().encode(text)) })
    written.push(target)
  }
  try {
    await write(path, record.content)
    for (const [extension, text] of Object.entries(record.extras)) await write(`${base}.${extension}`, text)
  } catch (error) {
    await Promise.allSettled(written.map((file) => bridge.call("storage.delete", { path: file, recursive: false })))
    throw error
  }
  return {
    path,
    cleanup: async () => {
      await Promise.allSettled(written.map((file) => bridge.call("storage.delete", { path: file, recursive: false })))
    }
  }
}

async function startApp(bridge: ArchiveBridge, appName: string): Promise<void> {
  let last: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await bridge.call("app.start", { name: appName, args: "RPC" })
      await wait(250)
      return
    } catch (error) {
      last = error
      if (/ERROR_APP_SYSTEM_LOCKED/.test(errorMessage(error))) return
      if (attempt < 2) await wait(1000)
    }
  }
  throw last
}

export interface EmulationHandle {
  stop(): Promise<void>
}

/** Starts emulating a key and keeps going until `stop()`; Sub-GHz transmits while held. */
export async function startEmulation(bridge: ArchiveBridge, record: KeyRecord, onDevice: boolean): Promise<EmulationHandle> {
  const info = keyTypeInfo(record.type)
  const target = await prepareTarget(bridge, record, onDevice)
  const startedAt = { value: 0 }
  let pressed = false
  let started = false
  try {
    await startApp(bridge, info.appName)
    started = true
    await bridge.call("app.load", { path: target.path })
    if (record.type === "subghz") {
      await bridge.call("app.press", { args: "" })
      pressed = true
      startedAt.value = Date.now()
    }
  } catch (error) {
    if (started) await bridge.call("app.exit").catch(() => undefined)
    await target.cleanup()
    throw classify(error, record.type)
  }
  let stopped: Promise<void> | undefined
  return {
    stop() {
      stopped ??= (async () => {
        try {
          if (pressed) {
            const remaining = 500 - (Date.now() - startedAt.value)
            if (remaining > 0) await wait(remaining)
            await bridge.call("app.release")
          }
        } finally {
          try {
            await bridge.call("app.exit")
          } finally {
            await target.cleanup()
          }
        }
      })()
      return stopped
    }
  }
}

export interface RemoteSession {
  /** Sends one press; with `hold` the button stays down until `release()`. */
  press(index: number, name: string, hold?: boolean): Promise<void>
  release(): Promise<void>
  close(): Promise<void>
}

/** Opens an infrared remote in the Infrared app so individual buttons can be pressed. */
export async function openRemote(bridge: ArchiveBridge, device: DeviceInfo | undefined, record: KeyRecord, onDevice: boolean): Promise<RemoteSession> {
  const supports = rpc(device)
  if (!device?.protobufVersion) throw new EmulateError("unsupported", "Cannot determine the Flipper RPC version")
  const target = await prepareTarget(bridge, record, onDevice)
  let started = false
  try {
    await startApp(bridge, "Infrared")
    started = true
    await bridge.call("app.load", { path: target.path })
  } catch (error) {
    if (started) await bridge.call("app.exit").catch(() => undefined)
    await target.cleanup()
    throw classify(error, "infrared")
  }
  let holding = false
  const selection = (index: number, name: string): Record<string, unknown> => (supports(21) ? { index } : { args: name })
  const session: RemoteSession = {
    async press(index, name, hold = false) {
      try {
        if (!hold && supports(25)) {
          await bridge.call("app.pressRelease", selection(index, name))
          return
        }
        await bridge.call("app.press", selection(index, name))
        holding = true
        if (!hold) {
          await wait(500)
          await session.release()
        }
      } catch (error) {
        throw classify(error, "infrared")
      }
    },
    async release() {
      if (!holding) return
      holding = false
      await bridge.call("app.release")
    },
    async close() {
      try {
        await session.release().catch(() => undefined)
        await bridge.call("app.exit")
      } finally {
        await target.cleanup()
      }
    }
  }
  return session
}

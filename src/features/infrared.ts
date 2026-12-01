import { errorMessage } from "../shared/errors"
import { message } from "../shared/i18n"
import type { DeviceInfo } from "../shared/types"
import type { FlipperBridge } from "../ui/bridge"

export const INFRARED_ORIGIN = "https://infrared.flipperzero.one/*"
const API = "https://infrared.flipperzero.one"

export interface InfraredCatalogItem {
  id: number
  name: string
}

async function request(path: string): Promise<unknown> {
  const response = await fetch(`${API}${path}`)
  if (!response.ok) throw new Error(message("infraredCatalogStatus", String(response.status)))
  return response.json() as Promise<unknown>
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message("infraredCatalogInvalidResponse"))
  return value as Record<string, unknown>
}

export async function infraredCatalogList(level: "categories" | "brands" | "infrareds", parent?: number): Promise<InfraredCatalogItem[]> {
  const query = level === "brands" ? `?category_id=${parent}` : level === "infrareds" ? `?brand_id=${parent}` : ""
  const response = object(await request(`/${level}${query}`))
  const items = response[level === "infrareds" ? "infrared_files" : level]
  if (!Array.isArray(items)) throw new Error(message("infraredCatalogInvalidList"))
  return items.map((value: unknown) => {
    const item = object(value)
    const name = level === "brands" ? item.name : item.folder_name
    if (typeof item.id !== "number" || typeof name !== "string" || !name.trim()) throw new Error(message("infraredCatalogInvalidEntry"))
    return { id: item.id, name }
  })
}

export async function infraredCatalogFile(id: number): Promise<string> {
  const result = object(await request(`/key?ifr_file_id=${id}`))
  if (typeof result.content !== "string") throw new Error(message("infraredCatalogInvalidContent"))
  return result.content
}

type Bridge = Pick<FlipperBridge, "call">

async function exists(bridge: Bridge, path: string): Promise<boolean> {
  try {
    await bridge.call("storage.stat", { path })
    return true
  } catch (error) {
    if (errorMessage(error).includes("ERROR_STORAGE_NOT_EXIST")) return false
    throw error
  }
}

async function ensureDirectory(bridge: Bridge): Promise<void> {
  try {
    await bridge.call("storage.mkdir", { path: "/ext/infrared" })
  } catch (error) {
    if (!errorMessage(error).includes("ERROR_STORAGE_EXIST")) throw error
  }
}

export async function saveInfrared(bridge: Bridge, name: string, text: string, confirmReplace: (path: string) => boolean): Promise<boolean> {
  await ensureDirectory(bridge)
  const path = `/ext/infrared/${name}.ir`
  if (await exists(bridge, path) && !confirmReplace(path)) return false
  await bridge.call("storage.write", { path, data: Array.from(new TextEncoder().encode(text)) })
  return true
}

export async function sendInfrared(bridge: Bridge, device: DeviceInfo, text: string, index: number, name: string): Promise<void> {
  const version = device.protobufVersion
  if (!version) throw new Error(message("infraredUnknownRpcVersion"))
  const supports = (minor: number) => version.major > 0 || version.minor >= minor
  const path = `/ext/infrared/.flipperdock-${crypto.randomUUID()}.ir`
  await ensureDirectory(bridge)
  if (await exists(bridge, path)) throw new Error(message("infraredTemporaryExists"))
  let written = false
  let started = false
  let failure: unknown
  const cleanupErrors: string[] = []
  try {
    written = true
    await bridge.call("storage.write", { path, data: Array.from(new TextEncoder().encode(text)) })
    await bridge.call("app.start", { name: "Infrared", args: "RPC" })
    started = true
    await new Promise((resolve) => setTimeout(resolve, 250))
    await bridge.call("app.load", { path })
    const selection = supports(21) ? { index } : { args: name }
    if (supports(25)) await bridge.call("app.pressRelease", selection)
    else {
      await bridge.call("app.press", selection)
      await new Promise((resolve) => setTimeout(resolve, 500))
      await bridge.call("app.release")
    }
  } catch (error) {
    failure = error
  } finally {
    if (started) {
      try { await bridge.call("app.exit") } catch (error) { cleanupErrors.push(message("infraredCloseFailed", errorMessage(error))) }
    }
    if (written) {
      try { await bridge.call("storage.delete", { path, recursive: false }) } catch (error) { cleanupErrors.push(message("infraredRemoveFailed", [path, errorMessage(error)])) }
    }
  }
  if (failure || cleanupErrors.length) {
    throw new Error([failure && errorMessage(failure), ...cleanupErrors].filter(Boolean).join("; "))
  }
}

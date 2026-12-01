import { errorMessage } from "../shared/errors"
import { message } from "../shared/i18n"
import type { DeviceInfo, FlipperFile } from "../shared/types"
import type { FlipperBridge } from "../ui/bridge"

const ENDPOINT = "https://catalog.flipperzero.one/api/v0"
export const CATALOG_ORIGIN = "https://catalog.flipperzero.one/*"
export const PAGE_SIZE = 48

type Bridge = Pick<FlipperBridge, "call">

export interface CatalogCategory {
  id: string
  name: string
  color?: string
  iconUri?: string
}

export interface CatalogApp {
  id: string
  alias: string
  categoryId: string
  name: string
  description: string
  versionId: string
  version: string
  iconUri?: string
  screenshots: string[]
}

export interface InstalledApp {
  path: string
  name: string
  manifestPath?: string
  id?: string
  versionId?: string
  icon?: string
  buildApi?: string
  installedVersion?: string
  catalog?: CatalogApp
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(message("catalogInvalidResponse"))
  }
  return value as Record<string, unknown>
}

function required(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(message("catalogIncompleteResponse"))
  return value
}

function optional(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined
}

function asset(value: unknown): string | undefined {
  const uri = optional(value)
  if (!uri) return undefined
  const url = new URL(uri)
  if (url.origin !== "https://catalog.flipperzero.one") throw new Error(message("catalogUnexpectedAssetOrigin"))
  return url.href
}

export function parseCatalogApp(value: unknown): CatalogApp {
  const app = object(value)
  const version = object(app.current_version)
  return {
    id: required(app._id),
    alias: required(app.alias),
    categoryId: required(app.category_id),
    name: required(version.name),
    description: optional(version.short_description) ?? "",
    versionId: required(version._id),
    version: optional(version.version) ?? "",
    iconUri: asset(version.icon_uri),
    screenshots: Array.isArray(version.screenshots)
      ? version.screenshots.map(asset).filter((uri): uri is string => !!uri)
      : []
  }
}

async function json(url: URL, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(message("catalogRequestFailed", String(response.status)))
  return response.json()
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error(message("catalogInvalidList"))
  return value
}

export async function getCategories(): Promise<CatalogCategory[]> {
  const url = new URL(`${ENDPOINT}/category`)
  url.searchParams.set("limit", "500")
  return list(await json(url)).map((item) => {
    const category = object(item)
    return {
      id: required(category._id),
      name: required(category.name),
      color: typeof category.color === "string" && /^[0-9a-f]{6}$/i.test(category.color) ? category.color : undefined,
      iconUri: asset(category.icon_uri)
    }
  })
}

export async function getCatalogApps(options: {
  query?: string
  categoryId?: string
  offset?: number
  sort?: string
  device?: DeviceInfo
} = {}): Promise<CatalogApp[]> {
  const url = new URL(`${ENDPOINT}/0/application`)
  url.searchParams.set("limit", String(PAGE_SIZE))
  url.searchParams.set("offset", String(options.offset ?? 0))
  url.searchParams.set("sort_by", options.sort?.includes("releases") ? "created_at" : "updated_at")
  url.searchParams.set("sort_order", options.sort?.startsWith("old") ? "1" : "-1")
  if (options.query) url.searchParams.set("query", options.query)
  if (options.categoryId) url.searchParams.set("category_id", options.categoryId)
  if (options.device?.firmware?.target && options.device.firmware.api) {
    url.searchParams.set("target", options.device.firmware.target)
    url.searchParams.set("api", options.device.firmware.api)
  }
  return list(await json(url)).map(parseCatalogApp)
}

export async function getInstalledCatalogApps(apps: InstalledApp[], device: DeviceInfo): Promise<CatalogApp[]> {
  const target = device.firmware?.target
  const api = device.firmware?.api
  if (!target || !api) throw new Error(message("catalogNoDeviceApi"))
  const ids = [...new Set(apps.map((app) => app.id).filter((id): id is string => !!id))]
  const result: CatalogApp[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const data = await json(new URL(`${ENDPOINT}/1/application`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applications: ids.slice(i, i + 100), limit: 100, target, api })
    })
    result.push(...list(data).filter((item) => object(item).current_version != null).map(parseCatalogApp))
  }
  return result
}

export async function getInstalledVersionNames(apps: InstalledApp[]): Promise<Map<string, string>> {
  const ids = [...new Set(apps.map((app) => app.versionId).filter((id): id is string => !!id))]
  const versions = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const data = await json(new URL(`${ENDPOINT}/1/application/versions`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ application_versions: ids.slice(i, i + 100), limit: 100 })
    })
    for (const item of list(data)) {
      const version = object(item)
      const id = optional(version._id)
      const name = optional(version.version)
      if (id && name) versions.set(id, name)
    }
  }
  return versions
}

function isMissing(error: unknown): boolean {
  return errorMessage(error).includes("ERROR_STORAGE_NOT_EXIST")
}

async function listDirectory(bridge: Bridge, path: string): Promise<FlipperFile[]> {
  try {
    return await bridge.call<FlipperFile[]>("storage.list", { path })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

export function validAppPath(path: string): boolean {
  return !hasControlCharacters(path) && /^\/ext\/apps\/(?:[^/\\]+\/)*[^/\\]+\.fap$/i.test(path) &&
    path.split("/").every((part) => part !== "." && part !== "..")
}

function validManifestPath(path: string): boolean {
  return !hasControlCharacters(path) && /^\/ext\/apps_manifests\/[^/\\]+\.fim$/i.test(path) &&
    path.split("/").every((part) => part !== "." && part !== "..")
}

function hasControlCharacters(value: string): boolean {
  return Array.from(value).some((character) => character.charCodeAt(0) < 32)
}

export function parseManifest(text: string, manifestPath: string): InstalledApp | undefined {
  if (!validManifestPath(manifestPath)) throw new Error(message("catalogInvalidManifestPath"))
  const fields = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const separator = line.indexOf(": ")
    if (separator > 0) fields.set(line.slice(0, separator), line.slice(separator + 2))
  }
  const path = fields.get("Path")
  if (!path || !validAppPath(path)) return undefined
  return {
    path, manifestPath,
    name: fields.get("Full Name") || path.split("/").pop()!.replace(/\.fap$/i, ""),
    id: fields.get("UID") || undefined,
    versionId: fields.get("Version UID") || undefined,
    icon: fields.get("Icon") || undefined,
    buildApi: fields.get("Version Build API") || undefined
  }
}

export async function getInstalledApps(
  bridge: Bridge,
  onProgress?: (done: number, total: number) => void
): Promise<InstalledApp[]> {
  const manifests = (await listDirectory(bridge, "/ext/apps_manifests"))
    .filter((file) => file.type === "file" && validManifestPath(file.path))
  const installed = new Map<string, InstalledApp>()
  onProgress?.(0, manifests.length)
  for (const [index, file] of manifests.entries()) {
    const data = await bridge.call<number[]>("storage.read", { path: file.path })
    const app = parseManifest(new TextDecoder().decode(Uint8Array.from(data)), file.path)
    if (app) {
      if (installed.has(app.path)) throw new Error(message("catalogDuplicateManifest", app.path))
      installed.set(app.path, app)
    }
    onProgress?.(index + 1, manifests.length)
  }
  return [...installed.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function hasUpdate(app: InstalledApp): boolean {
  return !!(app.versionId && app.catalog?.versionId && app.versionId !== app.catalog.versionId)
}

export async function updateAppsSequentially(
  apps: InstalledApp[],
  update: (app: InstalledApp) => Promise<void>,
  onProgress: (app: InstalledApp, index: number) => void,
  canContinue: () => boolean
): Promise<{ updated: number; failures: string[] }> {
  let updated = 0
  const failures: string[] = []
  for (const [index, app] of apps.entries()) {
    if (!canContinue()) {
      const remaining = apps.length - index
      failures.push(message(remaining === 1 ? "catalogRemainingOne" : "catalogRemainingMany", String(remaining)))
      break
    }
    onProgress(app, index)
    try {
      await update(app)
      updated++
    } catch (error) {
      failures.push(message("catalogNamedFailure", [app.name, errorMessage(error)]))
    }
  }
  return { updated, failures }
}

function safeComponent(value: string): string {
  if (!/^[A-Za-z0-9_.-]+$/.test(value) || value === "." || value === "..") {
    throw new Error(message("catalogInvalidFilename"))
  }
  return value
}

async function ensureDirectory(bridge: Bridge, path: string): Promise<void> {
  try {
    await bridge.call("storage.mkdir", { path })
  } catch (error) {
    if (!errorMessage(error).includes("ERROR_STORAGE_EXIST")) throw error
  }
}

async function exists(bridge: Bridge, path: string): Promise<boolean> {
  try {
    await bridge.call("storage.stat", { path })
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function manifestValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error(message("catalogInvalidManifestValue"))
  return value
}

export async function installCatalogApp(
  bridge: Bridge, app: CatalogApp, category: CatalogCategory, device: DeviceInfo, installed?: InstalledApp
): Promise<InstalledApp> {
  const target = device.firmware?.target
  const api = device.firmware?.api
  if (!target || !api) throw new Error(message("catalogDeviceMetadataMissing"))
  const alias = safeComponent(app.alias)
  const categoryName = safeComponent(category.name)
  const appPath = installed?.path ?? `/ext/apps/${categoryName}/${alias}.fap`
  const manifestPath = installed?.manifestPath ?? `/ext/apps_manifests/${alias}.fim`
  if (!validAppPath(appPath) || !validManifestPath(manifestPath)) throw new Error(message("catalogInvalidInstallPath"))
  const url = new URL(`${ENDPOINT}/application/version/${encodeURIComponent(app.versionId)}/build/compatible`)
  url.searchParams.set("target", target)
  url.searchParams.set("api", api)
  const response = await fetch(url)
  if (!response.ok) throw new Error(message("catalogBuildRequestFailed", String(response.status)))
  const binary = new Uint8Array(await response.arrayBuffer())
  if (binary.length < 4 || binary[0] !== 0x7f || binary[1] !== 0x45 || binary[2] !== 0x4c || binary[3] !== 0x46) {
    throw new Error(message("catalogInvalidFap"))
  }
  let icon = ""
  if (app.iconUri) {
    const iconResponse = await fetch(app.iconUri)
    if (!iconResponse.ok) throw new Error(message("catalogIconRequestFailed", String(iconResponse.status)))
    const bytes = new Uint8Array(await iconResponse.arrayBuffer())
    icon = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
  }
  const manifest = new TextEncoder().encode([
    "Filetype: Flipper Application Installation Manifest", "Version: 1",
    `Full Name: ${manifestValue(app.name)}`, `Icon: ${icon}`, `Version Build API: ${manifestValue(api)}`,
    `UID: ${manifestValue(app.id)}`, `Version UID: ${manifestValue(app.versionId)}`, `Path: ${appPath}`, ""
  ].join("\n"))
  await ensureDirectory(bridge, "/ext/apps")
  const parts = appPath.slice("/ext/apps/".length).split("/").slice(0, -1)
  let directory = "/ext/apps"
  for (const part of parts) {
    directory += `/${part}`
    await ensureDirectory(bridge, directory)
  }
  await ensureDirectory(bridge, "/ext/apps_manifests")
  const suffix = `.flipperdock-${crypto.randomUUID()}`
  const targets = [
    { path: appPath, temp: appPath + suffix, backup: appPath + suffix + ".bak", data: binary },
    { path: manifestPath, temp: manifestPath + suffix, backup: manifestPath + suffix + ".bak", data: manifest }
  ]
  const staged: string[] = []
  const backedUp: typeof targets = []
  const committed: typeof targets = []
  try {
    for (const item of targets) {
      staged.push(item.temp)
      await bridge.call("storage.write", { path: item.temp, data: Array.from(item.data) })
    }
    for (const item of targets) {
      if (await exists(bridge, item.path)) {
        if (!installed || (item.path === manifestPath && installed.manifestPath !== manifestPath)) {
          throw new Error(message("catalogWouldOverwrite", item.path))
        }
        await bridge.call("storage.rename", { oldPath: item.path, newPath: item.backup })
        backedUp.push(item)
      }
      await bridge.call("storage.rename", { oldPath: item.temp, newPath: item.path })
      staged.splice(staged.indexOf(item.temp), 1)
      committed.push(item)
    }
  } catch (error) {
    const failures: string[] = []
    for (const item of committed.reverse()) {
      try { await bridge.call("storage.delete", { path: item.path, recursive: false }) }
      catch (cleanupError) { failures.push(errorMessage(cleanupError)) }
    }
    for (const item of backedUp.reverse()) {
      try { await bridge.call("storage.rename", { oldPath: item.backup, newPath: item.path }) }
      catch (cleanupError) { failures.push(message("catalogRestoreFailed", [item.backup, errorMessage(cleanupError)])) }
    }
    for (const path of staged) {
      try { if (await exists(bridge, path)) await bridge.call("storage.delete", { path, recursive: false }) }
      catch (cleanupError) { failures.push(message("catalogCleanupFailed", [path, errorMessage(cleanupError)])) }
    }
    throw new Error(failures.length ? message("catalogRecoveryFailed", [errorMessage(error), failures.join("; ")]) : errorMessage(error))
  }
  const cleanupFailures: string[] = []
  for (const item of backedUp) {
    try { await bridge.call("storage.delete", { path: item.backup, recursive: false }) }
    catch (error) { cleanupFailures.push(message("catalogNamedFailure", [item.backup, errorMessage(error)])) }
  }
  if (cleanupFailures.length) throw new Error(message("catalogBackupCleanupFailed", cleanupFailures.join("; ")))
  return {
    path: appPath,
    manifestPath,
    name: app.name,
    id: app.id,
    versionId: app.versionId,
    icon: icon || undefined,
    buildApi: api,
    installedVersion: app.version || undefined,
    catalog: app
  }
}

export async function uninstallApp(bridge: Bridge, app: InstalledApp): Promise<void> {
  if (!validAppPath(app.path) || (app.manifestPath && !validManifestPath(app.manifestPath))) {
    throw new Error(message("catalogInvalidInstalledPath"))
  }
  try {
    await bridge.call("storage.delete", { path: app.path, recursive: false })
  } catch (error) {
    if (!isMissing(error)) throw error
  }
  if (app.manifestPath) {
    try {
      await bridge.call("storage.delete", { path: app.manifestPath, recursive: false })
    } catch (error) {
      throw new Error(message("catalogManifestRemovalFailed", errorMessage(error)))
    }
  }
}

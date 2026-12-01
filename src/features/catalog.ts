import type { DeviceInfo } from "../shared/types"
import type { FlipperBridge } from "../ui/bridge"

const ENDPOINT = "https://catalog.flipperzero.one/api/v0"

export interface CatalogApp {
  id: string
  alias: string
  name: string
  shortDescription?: string
  iconUri?: string
  category?: { name?: string }
  currentVersion?: {
    id: string
    name?: string
    icon?: string
  }
  versionId?: string
}

export async function getCatalogApps(
  bridge: FlipperBridge,
  query = ""
): Promise<CatalogApp[]> {
  await bridge.requireHostPermission("https://catalog.flipperzero.one/*")
  const url = new URL(`${ENDPOINT}/0/application`)
  url.searchParams.set("limit", "48")
  url.searchParams.set("offset", "0")
  url.searchParams.set("sort_by", "updated_at")
  url.searchParams.set("sort_order", "-1")
  if (query) url.searchParams.set("category", query)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`App catalog returned ${response.status}`)
  const data = (await response.json()) as Array<Record<string, any>>
  return data.map((app) => ({
    id: String(app.id),
    alias: String(app.alias ?? app.id),
    name: String(app.name),
    shortDescription: app.short_description,
    iconUri: app.icon_uri,
    category: app.category,
    currentVersion: app.current_version
      ? {
          id: String(app.current_version.id),
          name: app.current_version.name,
          icon: app.current_version.icon
        }
      : undefined,
    versionId: app.current_version?.id
  }))
}

export async function installCatalogApp(
  bridge: FlipperBridge,
  app: CatalogApp,
  device: DeviceInfo
): Promise<void> {
  if (!app.versionId) throw new Error("This app has no compatible version")
  const target = device.firmware?.target
  const api = device.firmware?.api
  if (!target || !api) throw new Error("Connected device lacks target/API metadata")
  await bridge.requireHostPermission("https://catalog.flipperzero.one/*")
  const url = new URL(
    `${ENDPOINT}/application/version/${app.versionId}/build/compatible`
  )
  url.searchParams.set("target", target)
  url.searchParams.set("api", api)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`App build request returned ${response.status}`)
  const binary = new Uint8Array(await response.arrayBuffer())
  const alias = safeAlias(app.alias)
  const appPath = `/ext/apps/${alias}.fap`
  await bridge.call("storage.mkdir", { path: "/ext/apps" }).catch(() => undefined)
  await bridge.call("storage.mkdir", { path: "/ext/apps_manifests" }).catch(() => undefined)
  await bridge.call("storage.write", { path: appPath, data: Array.from(binary) })
  const manifest = [
    "Filetype: Flipper Application Installation Manifest",
    "Version: 1",
    `Full Name: ${app.name}`,
    `Version Build API: ${api}`,
    `UID: ${app.id}`,
    `Version UID: ${app.versionId}`,
    `Path: ${appPath}`,
    ""
  ].join("\n")
  await bridge.call("storage.write", {
    path: `/ext/apps_manifests/${alias}.fim`,
    data: Array.from(new TextEncoder().encode(manifest))
  })
}

export function safeAlias(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, "_")
}

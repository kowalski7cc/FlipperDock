import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
import { getEnglishMessage } from "./i18n-mock"

let originalChrome: PropertyDescriptor | undefined
beforeEach(() => {
  originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: { i18n: { getMessage: getEnglishMessage } } })
})
afterEach(() => {
  if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
  else Reflect.deleteProperty(globalThis, "chrome")
})
import {
  getCatalogApps, getInstalledApps, getInstalledCatalogApps, hasUpdate,
  installCatalogApp, parseCatalogApp, parseManifest, uninstallApp, updateAppsSequentially, validAppPath,
  type CatalogApp, type InstalledApp
} from "../src/features/catalog"
import type { DeviceInfo, FlipperFile } from "../src/shared/types"

const device: DeviceInfo = { name: "Test", transport: "serial", firmware: { target: "f7", api: "88.2" } }
const rawApp = {
  _id: "app-id", alias: "test_app", category_id: "games",
  current_version: {
    _id: "version-2", name: "Test app", version: "2.0", short_description: "A test",
    icon_uri: "https://catalog.flipperzero.one/api/v0/application/version/assets/icon",
    screenshots: ["https://catalog.flipperzero.one/api/v0/application/version/assets/screen"]
  }
}
const app = parseCatalogApp(rawApp)
const category = { id: "games", name: "Games" }
const originalFetch = globalThis.fetch

class Storage {
  files = new Map<string, Uint8Array>()
  dirs = new Set(["/ext", "/ext/apps", "/ext/apps/Games", "/ext/apps_manifests"])
  failRenameTo?: string

  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const path = String(params.path ?? "")
    let result: unknown = true
    switch (method) {
      case "storage.list": {
        if (!this.dirs.has(path)) throw new Error("ERROR_STORAGE_NOT_EXIST")
        const entries: FlipperFile[] = []
        for (const dir of this.dirs) {
          if (dir.startsWith(`${path}/`) && !dir.slice(path.length + 1).includes("/")) {
            entries.push({ path: dir, name: dir.split("/").pop()!, type: "directory", size: 0 })
          }
        }
        for (const [file, bytes] of this.files) {
          if (file.startsWith(`${path}/`) && !file.slice(path.length + 1).includes("/")) {
            entries.push({ path: file, name: file.split("/").pop()!, type: "file", size: bytes.length })
          }
        }
        result = entries
        break
      }
      case "storage.read":
        if (!this.files.has(path)) throw new Error("ERROR_STORAGE_NOT_EXIST")
        result = Array.from(this.files.get(path)!)
        break
      case "storage.stat":
        if (!this.files.has(path) && !this.dirs.has(path)) throw new Error("ERROR_STORAGE_NOT_EXIST")
        break
      case "storage.mkdir":
        if (this.dirs.has(path)) throw new Error("ERROR_STORAGE_EXIST")
        this.dirs.add(path)
        break
      case "storage.write":
        this.files.set(path, Uint8Array.from(params.data as number[]))
        break
      case "storage.rename": {
        const oldPath = String(params.oldPath)
        const newPath = String(params.newPath)
        if (newPath === this.failRenameTo) {
          this.failRenameTo = undefined
          throw new Error("rename failed")
        }
        const bytes = this.files.get(oldPath)
        if (!bytes) throw new Error("ERROR_STORAGE_NOT_EXIST")
        if (this.files.has(newPath)) throw new Error("ERROR_STORAGE_EXIST")
        this.files.delete(oldPath)
        this.files.set(newPath, bytes)
        break
      }
      case "storage.delete":
        if (!this.files.delete(path)) throw new Error("ERROR_STORAGE_NOT_EXIST")
        break
      default: throw new Error(`Unexpected operation ${method}`)
    }
    return result as T
  }
}

function bytes(text: string): Uint8Array { return new TextEncoder().encode(text) }

test("maps official catalog data and sends search, category, pagination and compatibility filters", async () => {
  assert.equal(app.id, "app-id")
  assert.equal(app.name, "Test app")
  assert.equal(app.versionId, "version-2")
  assert.equal(app.screenshots.length, 1)
  let url = ""
  globalThis.fetch = async (input) => {
    url = String(input)
    return Response.json([rawApp])
  }
  try {
    assert.deepEqual(await getCatalogApps({ query: "test", categoryId: "games", offset: 48, sort: "old-releases", device }), [app])
    const params = new URL(url).searchParams
    assert.equal(params.get("query"), "test")
    assert.equal(params.get("category_id"), "games")
    assert.equal(params.get("offset"), "48")
    assert.equal(params.get("sort_by"), "created_at")
    assert.equal(params.get("sort_order"), "1")
    assert.equal(params.get("target"), "f7")
    assert.equal(params.get("api"), "88.2")
    assert.throws(() => parseCatalogApp({ ...rawApp, current_version: { ...rawApp.current_version, icon_uri: "https://example.com/a" } }), /origin/)
  } finally { globalThis.fetch = originalFetch }
})

test("lists installed apps from manifests only without trusting paths", async () => {
  const storage = new Storage()
  storage.files.set("/ext/apps/Games/test_app.fap", bytes("binary"))
  storage.files.set("/ext/apps/Games/manual.fap", bytes("manual"))
  storage.files.set("/ext/apps_manifests/test_app.fim", bytes([
    "Full Name: Test app", "UID: app-id", "Version UID: version-1", "Path: /ext/apps/Games/test_app.fap"
  ].join("\n")))
  storage.files.set("/ext/apps_manifests/bad.fim", bytes("Path: /ext/apps/../../important.fap"))
  const progress: Array<[number, number]> = []
  const installed = await getInstalledApps(storage, (done, total) => progress.push([done, total]))
  assert.deepEqual(installed.map((item) => item.name), ["Test app"])
  assert.equal(installed[0]?.versionId, "version-1")
  assert.deepEqual(progress.at(-1), [2, 2])
  assert.equal(validAppPath("/ext/apps/Games/../../file.fap"), false)
  assert.equal(parseManifest("Path: /ext/other.fap", "/ext/apps_manifests/bad.fim"), undefined)
  await assert.rejects(() => uninstallApp(storage, { name: "bad", path: "/ext/apps/../file.fap" }), /Invalid/)
})

test("matches installed apps against compatible versions outside the visible page", async () => {
  let body: Record<string, unknown> = {}
  globalThis.fetch = async (_input, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>
    return Response.json([rawApp])
  }
  const installed: InstalledApp = { path: "/ext/apps/Games/test_app.fap", name: "Test app", id: "app-id", versionId: "version-1" }
  try {
    const catalog = await getInstalledCatalogApps([installed], device)
    assert.deepEqual(body.applications, ["app-id"])
    assert.equal(body.target, "f7")
    installed.catalog = catalog[0]
    assert.equal(hasUpdate(installed), true)
    installed.versionId = "version-2"
    assert.equal(hasUpdate(installed), false)
    installed.versionId = undefined
    assert.equal(hasUpdate(installed), false)
  } finally { globalThis.fetch = originalFetch }
})

test("stages updates, restores old files on failure, and uninstall keeps app data", async () => {
  const storage = new Storage()
  const path = "/ext/apps/Games/test_app.fap"
  const manifestPath = "/ext/apps_manifests/test_app.fim"
  const installed: InstalledApp = { path, manifestPath, name: "Test app", id: "app-id", versionId: "version-1" }
  storage.files.set(path, bytes("old binary"))
  storage.files.set(manifestPath, bytes("old manifest"))
  storage.files.set("/ext/apps_data/test_app/data", bytes("user data"))
  globalThis.fetch = async (input) => String(input).includes("/build/compatible")
    ? new Response("\x7fELFnew binary")
    : new Response("icon")
  try {
    storage.failRenameTo = manifestPath
    await assert.rejects(() => installCatalogApp(storage, app, category, device, installed), /rename failed/)
    assert.equal(new TextDecoder().decode(storage.files.get(path)), "old binary")
    assert.equal(new TextDecoder().decode(storage.files.get(manifestPath)), "old manifest")
    assert.equal([...storage.files.keys()].some((key) => key.includes(".flipperdock-")), false)
    await installCatalogApp(storage, app, category, device, installed)
    assert.equal(new TextDecoder().decode(storage.files.get(path)), "\x7fELFnew binary")
    assert.match(new TextDecoder().decode(storage.files.get(manifestPath)), /Version UID: version-2/)
    await uninstallApp(storage, installed)
    assert.equal(storage.files.has(path), false)
    assert.equal(storage.files.has(manifestPath), false)
    assert.equal(storage.files.has("/ext/apps_data/test_app/data"), true)
  } finally { globalThis.fetch = originalFetch }
})

test("refuses overwriting an unrelated existing install and rejects failed builds before writing", async () => {
  const storage = new Storage()
  const path = "/ext/apps/Games/test_app.fap"
  storage.files.set(path, bytes("original"))
  const noIcon: CatalogApp = { ...app, iconUri: undefined }
  globalThis.fetch = async () => new Response("broken", { status: 404 })
  try {
    await assert.rejects(() => installCatalogApp(storage, noIcon, category, device), /404/)
    globalThis.fetch = async () => new Response("invalid binary")
    await assert.rejects(() => installCatalogApp(storage, noIcon, category, device), /not a valid FAP/)
    globalThis.fetch = async () => new Response("\x7fELFnew")
    await assert.rejects(() => installCatalogApp(storage, noIcon, category, device), /overwrite/)
    assert.equal(new TextDecoder().decode(storage.files.get(path)), "original")
    assert.equal([...storage.files.keys()].some((key) => key.includes(".flipperdock-")), false)
  } finally { globalThis.fetch = originalFetch }
})

test("update all continues after failures and stops safely after a device change", async () => {
  const apps: InstalledApp[] = ["one", "two", "three"].map((name) => ({
    name, path: `/ext/apps/Games/${name}.fap`
  }))
  const visited: string[] = []
  const result = await updateAppsSequentially(apps, async (item) => {
    visited.push(item.name)
    if (item.name === "two") throw new Error("failed")
  }, () => undefined, () => true)
  assert.deepEqual(visited, ["one", "two", "three"])
  assert.deepEqual(result, { updated: 2, failures: ["two: failed"] })
  const interrupted = await updateAppsSequentially(apps, async () => undefined, () => undefined, () => false)
  assert.equal(interrupted.updated, 0)
  assert.match(interrupted.failures[0]!, /Remaining 3/)
})

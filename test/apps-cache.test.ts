import assert from "node:assert/strict"
import test from "node:test"
import { isValidElement, type ComponentProps } from "react"
import { AppsView } from "../src/ui/apps"
import { AppsScreen } from "../src/ui/components/apps-screen"
import { FlipperBridge } from "../src/ui/bridge"
import { RequestCache } from "../src/ui/request-cache"
import type { ConnectionState } from "../src/shared/types"
import { getEnglishMessage } from "./i18n-mock"

const connected: ConnectionState = {
  status: "connected",
  transport: "serial",
  device: { name: "Test", transport: "serial", firmware: { target: "f7", api: "88.2" } }
}
const rawApp = {
  _id: "app-id", alias: "test_app", category_id: "games",
  current_version: { _id: "version-2", name: "Test app", version: "2.0" }
}
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

class TestBridge extends FlipperBridge {
  lists = 0
  manifests = 0
  failList = false
  failWriteFor = ""
  delayList?: Promise<void>
  override async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    let result: unknown
    if (method === "storage.list") {
      this.lists++
      await this.delayList
      if (this.failList) throw new Error("list failed")
      result = Array.from({ length: this.manifests }, (_, index) => ({
        type: "file", path: `/ext/apps_manifests/test_app${index || ""}.fim`
      }))
    } else if (method === "storage.read") {
      const suffix = String(params.path).includes("test_app1.fim") ? "1" : ""
      result = Array.from(new TextEncoder().encode(
        `Full Name: Test app${suffix}\nUID: app-id\nVersion UID: version-1\nPath: /ext/apps/Games/test_app${suffix}.fap`
      ))
    } else if (method === "storage.stat") {
      throw new Error("ERROR_STORAGE_NOT_EXIST")
    } else if (method === "storage.write" && this.failWriteFor && String(params.path).includes(this.failWriteFor)) {
      throw new Error("write failed")
    } else {
      result = true
    }
    return result as T
  }
  override async withDeviceActivity<T>(action: () => Promise<T>): Promise<T> {
    return action()
  }
}

function setup() {
  const chromeDescriptor = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window")
  const originalFetch = globalThis.fetch
  let permission = true
  let catalogPageSize = 1
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: { onMessage: { addListener() {} } },
      i18n: { getMessage: getEnglishMessage },
      permissions: { contains: async () => permission }
    }
  })
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { confirm: () => true }
  })
  const requests: string[] = []
  globalThis.fetch = async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes("/build/compatible")) return new Response("\x7fELFbinary")
    if (url.endsWith("/category?limit=500")) return Response.json([{ _id: "games", name: "Games" }])
    if (url.includes("/1/application/versions")) return Response.json([{ _id: "version-1", version: "1.0" }])
    if (url.includes("/1/application")) return Response.json([rawApp])
    if (url.includes("/0/application")) {
      const offset = Number(new URL(url).searchParams.get("offset"))
      return Response.json(Array.from({ length: offset ? 1 : catalogPageSize }, () => rawApp))
    }
    return Response.json([rawApp])
  }
  const bridge = new TestBridge()
  let screen: ComponentProps<typeof AppsScreen> | undefined
  const view = new AppsView(bridge, {} as HTMLElement, () => {}, () => {},
    () => ({ update() {}, close() {} }), () => ({
      render(node) {
        if (isValidElement<ComponentProps<typeof AppsScreen>>(node)) screen = node.props
      }
    }))
  return {
    bridge, view, requests,
    setPermission: (value: boolean) => { permission = value },
    setCatalogPageSize: (value: number) => { catalogPageSize = value },
    screen: () => {
      assert.ok(screen)
      return screen
    },
    cleanup: () => {
      globalThis.fetch = originalFetch
      if (chromeDescriptor) Object.defineProperty(globalThis, "chrome", chromeDescriptor)
      else Reflect.deleteProperty(globalThis, "chrome")
      if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor)
      else Reflect.deleteProperty(globalThis, "window")
    }
  }
}

test("installed app scans are shared, cache empty results, refresh, and reset on reconnect", async () => {
  const context = setup()
  const { bridge, view } = context
  try {
    let release!: () => void
    bridge.delayList = new Promise((resolve) => { release = resolve })
    view.connectionChanged(connected)
    await view.show()
    context.screen().onModeChange("installed")
    view.hide()
    await view.show()
    assert.equal(bridge.lists, 1)
    release()
    await tick()
    context.screen().onModeChange("catalog")
    context.screen().onModeChange("installed")
    assert.equal(bridge.lists, 1)
    context.screen().onRefresh()
    await tick()
    assert.equal(bridge.lists, 2)
    view.connectionChanged({ status: "disconnected" })
    view.connectionChanged(connected)
    await tick()
    assert.equal(bridge.lists, 3)
  } finally { context.cleanup() }
})

test("failed refresh retains cached apps and exposes the error", async () => {
  const context = setup()
  try {
    context.bridge.manifests = 1
    context.view.connectionChanged(connected)
    await context.view.show()
    await tick()
    context.screen().onModeChange("installed")
    assert.equal(context.screen().installed.length, 1)
    context.bridge.failList = true
    context.screen().onRefresh()
    await tick()
    assert.equal(context.screen().installed.length, 1)
    assert.match(context.screen().status, /Unable to read installed apps: list failed/)
  } finally { context.cleanup() }
})

test("catalog query results are reused and explicit refresh invalidates them", async () => {
  const context = setup()
  try {
    context.view.connectionChanged(connected)
    await context.view.show()
    await tick()
    const pages = () => context.requests.filter((url) => url.includes("/0/application")).length
    assert.equal(pages(), 1)
    context.screen().onSortChange("old-releases")
    await tick()
    assert.equal(pages(), 2)
    context.screen().onSortChange("new-updates")
    await tick()
    assert.equal(pages(), 2)
    context.screen().onRefresh()
    await tick()
    assert.equal(pages(), 3)
    context.screen().onSortChange("old-releases")
    await tick()
    assert.equal(pages(), 4)
    assert.equal(context.bridge.lists, 1)
  } finally { context.cleanup() }
})

test("catalog pages are reused independently of installed refresh", async () => {
  const context = setup()
  try {
    context.setCatalogPageSize(48)
    context.view.connectionChanged(connected)
    await context.view.show()
    await tick()
    context.screen().onLoadMore()
    await tick()
    const pages = () => context.requests.filter((url) => url.includes("/0/application")).length
    assert.equal(pages(), 2)
    context.screen().onModeChange("installed")
    context.screen().onRefresh()
    await tick()
    context.screen().onModeChange("catalog")
    context.screen().onSortChange("old-releases")
    await tick()
    context.screen().onSortChange("new-updates")
    await tick()
    context.screen().onLoadMore()
    await tick()
    assert.equal(pages(), 3)
    assert.equal(context.screen().apps.length, 49)
  } finally { context.cleanup() }
})

test("new catalog permission enriches cached installed apps without a device scan", async () => {
  const context = setup()
  try {
    context.setPermission(false)
    context.bridge.manifests = 1
    context.view.connectionChanged(connected)
    await context.view.show()
    await tick()
    assert.equal(context.screen().installed[0]?.catalog, undefined)
    context.view.hide()
    context.setPermission(true)
    await context.view.show()
    await tick()
    assert.equal(context.bridge.lists, 1)
    assert.equal(context.screen().installed[0]?.catalog?.versionId, "version-2")
  } finally { context.cleanup() }
})

test("install and uninstall update cached installed apps without another scan", async () => {
  const context = setup()
  try {
    context.view.connectionChanged(connected)
    await context.view.show()
    await tick()
    const app = context.screen().apps[0]
    assert.ok(app)
    context.screen().onInstall(app)
    await tick()
    assert.equal(context.bridge.lists, 1)
    assert.equal(context.screen().installed[0]?.versionId, "version-2")
    assert.equal(context.screen().installed[0]?.path, "/ext/apps/Games/test_app.fap")
    const installed = context.screen().installed[0]
    assert.ok(installed)
    context.screen().onUninstall(installed)
    await tick()
    assert.equal(context.bridge.lists, 1)
    assert.equal(context.screen().installed.length, 0)
  } finally { context.cleanup() }
})

test("late device results cannot replace data from a new connection", async () => {
  const context = setup()
  try {
    let release!: () => void
    context.bridge.delayList = new Promise((resolve) => { release = resolve })
    context.view.connectionChanged(connected)
    await context.view.show()
    context.view.connectionChanged({ status: "disconnected" })
    context.bridge.delayList = undefined
    context.bridge.manifests = 1
    context.view.connectionChanged(connected)
    await tick()
    assert.equal(context.screen().installed.length, 1)
    release()
    await tick()
    assert.equal(context.screen().installed.length, 1)
    assert.doesNotMatch(context.screen().status, /Device connection changed/)
    assert.equal(context.bridge.lists, 2)
  } finally { context.cleanup() }
})

test("update all retains successful mutations and reports partial failures without a scan", async () => {
  const context = setup()
  try {
    context.bridge.manifests = 2
    context.bridge.failWriteFor = "test_app1.fap"
    context.view.connectionChanged(connected)
    await context.view.show()
    await tick()
    context.screen().onUpdateAll()
    await tick()
    assert.equal(context.bridge.lists, 1)
    assert.equal(context.screen().installed.find((app) => app.path.endsWith("test_app.fap"))?.versionId, "version-2")
    assert.equal(context.screen().installed.find((app) => app.path.endsWith("test_app1.fap"))?.versionId, "version-1")
    assert.match(context.screen().status, /Updated 1 of 2 apps.*write failed.*Refresh installed apps/)
    context.screen().onModeChange("installed")
    assert.match(context.screen().status, /Refresh to reconcile/)
  } finally { context.cleanup() }
})

test("request cache shares pending loads, retries failures, and ignores stale rejections", async () => {
  const cache = new RequestCache<number[]>()
  let reject!: (reason: Error) => void
  let loads = 0
  const first = cache.get("page", () => {
    loads++
    return new Promise<number[]>((_resolve, fail) => { reject = fail })
  })
  assert.equal(first, cache.get("page", async () => [1]))
  await tick()
  cache.clear()
  const second = cache.get("page", async () => { loads++; return [] })
  reject(new Error("old request failed"))
  await assert.rejects(first, /old request failed/)
  assert.deepEqual(await second, [])
  assert.deepEqual(await cache.get("page", async () => [1]), [])
  assert.equal(loads, 2)
  await assert.rejects(cache.get("failure", async () => { throw new Error("failed") }), /failed/)
  assert.deepEqual(await cache.get("failure", async () => [2]), [2])
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { handleMenuClick, mountFromMenu, openViewWindow, registerMenu, updateConnectionMenu } from "../src/menu"
import type { DeviceInfo, StorageRoot } from "../src/shared/types"

const root = (path: "/ext" | "/int"): StorageRoot => ({
  path, label: path, available: true, total: 100, free: 50
})
const device = (storage: StorageRoot[]): DeviceInfo => ({ name: "Test", transport: "serial", storage })
const messages = JSON.parse(readFileSync(new URL("../_locales/en/messages.json", import.meta.url), "utf8")) as Record<string, {
  message: string
  placeholders?: Record<string, { content: string }>
}>

test("menu registration, popup focus, and mount feedback", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  let platform = "linux"
  const entries: Array<{ id: string; title: string; contexts: string[] }> = []
  const windows: Array<{ id: number; state: string; tabs: Array<{ url: string }> }> = []
  const updates: Array<{ id: number; focused: boolean; state?: string }> = []
  const windowTypes: string[] = []
  const notifications: string[] = []
  let session: Record<string, unknown> = {}
  let failCreate = false
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      i18n: {
        getMessage: (key: string, substitution?: string) => {
          const entry = messages[key]
          if (!entry) return ""
          return entry.message.replace(/\$([A-Z_]+)\$/g, (_, name: string) =>
            entry.placeholders?.[name.toLowerCase()]?.content === "$1" ? substitution ?? "" : "")
        }
      },
      runtime: {
        getPlatformInfo: async () => ({ os: platform }),
        getURL: (path: string) => `chrome-extension://test/${path}`,
        getContexts: async ({ documentUrls }: { documentUrls: string[] }) =>
          windows.filter((window) => window.tabs.some((tab) => documentUrls.includes(tab.url)))
            .map((window) => ({ windowId: window.id })),
        lastError: undefined
      },
      storage: { session: {
        get: async () => session,
        set: async (value: Record<string, unknown>) => { session = { ...session, ...value } }
      } },
      contextMenus: {
        removeAll: (callback: () => void) => { entries.length = 0; callback() },
        create: (entry: { id: string; title: string; contexts: string[] }, callback: () => void) => {
          entries.push(entry)
          callback()
        },
        update: (id: string, update: { title: string }, callback: () => void) => {
          const entry = entries.find((item) => item.id === id)
          assert.ok(entry)
          entry.title = update.title
          callback()
        }
      },
      windows: {
        getAll: async () => windows,
        create: async ({ url, type }: { url: string; type: string }) => {
          await new Promise((resolve) => setTimeout(resolve, 0))
          if (failCreate) throw new Error("window denied")
          windowTypes.push(type)
          const window = { id: windows.length + 1, state: "normal", tabs: [{ url }] }
          windows.push(window)
          return window
        },
        update: async (id: number, options: { focused: boolean; state?: string }) => {
          updates.push({ id, ...options })
        }
      },
      notifications: {
        create: async (options: { message: string }) => { notifications.push(options.message) }
      }
    }
  })
  try {
    await registerMenu()
    assert.deepEqual(entries.map((entry) => entry.id), ["connection", "remote", "console"])
    assert.deepEqual(entries.map((entry) => entry.title), ["Connect", "Open Remote Control in window", "Open Console in window"])
    await updateConnectionMenu({ status: "connected" })
    assert.equal(entries[0]?.title, "Disconnect")
    await updateConnectionMenu({ status: "connecting" })
    assert.equal(entries[0]?.title, "Cancel")
    await updateConnectionMenu({ status: "connecting", reconnecting: true })
    assert.equal(entries[0]?.title, "Connect")
    assert.ok(entries.every((entry) => entry.contexts.join() === "action"))
    platform = "cros"
    await registerMenu()
    assert.deepEqual(entries.map((entry) => entry.id), ["connection", "remote", "console", "mount"])

    await Promise.all([openViewWindow("remote"), openViewWindow("remote")])
    assert.equal(windows.length, 1)
    assert.deepEqual(updates, [{ id: 1, focused: true }])
    windows[0]!.state = "minimized"
    await openViewWindow("remote")
    assert.deepEqual(updates.at(-1), { id: 1, focused: true, state: "normal" })
    await openViewWindow("console")
    assert.equal(windows.length, 2)
    session = {}
    await openViewWindow("console")
    assert.equal(windows.length, 2)
    assert.deepEqual(updates.at(-1), { id: 2, focused: true })

    const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
    let storage = [root("/int"), root("/ext")]
    const invoke = async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
      calls.push({ method, params })
      return method === "connection.state"
        ? { status: "connected", device: device(storage) }
        : { displayName: "Test storage" }
    }
    assert.match(await mountFromMenu(invoke), /Mounted Test storage/)
    assert.deepEqual(calls.at(-1), { method: "provider.mount", params: { root: "/ext" } })
    storage = [root("/int")]
    await mountFromMenu(invoke)
    assert.deepEqual(calls.at(-1), { method: "provider.mount", params: { root: "/int" } })
    storage = []
    await assert.rejects(mountFromMenu(invoke), /No mountable/)
    await assert.rejects(mountFromMenu(async () => ({ status: "disconnected" })), /Connect a Flipper/)
    await assert.rejects(mountFromMenu(async (method) => {
      if (method === "connection.state") return { status: "connected", device: device([root("/ext")]) }
      throw new Error("provider unavailable")
    }), /provider unavailable/)

    handleMenuClick("mount", async () => ({ status: "disconnected" }), async () => {})
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.match(notifications.at(-1) ?? "", /Unable to mount storage: Connect a Flipper/)
    storage = [root("/ext")]
    handleMenuClick("mount", invoke, async () => {})
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.match(notifications.at(-1) ?? "", /Mounted Test storage/)
    windows.length = 0
    session = {}
    failCreate = true
    handleMenuClick("remote", invoke, async () => {})
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.match(notifications.at(-1) ?? "", /Unable to open window: window denied/)
    failCreate = false
    await openViewWindow("remote")
    assert.equal(windows.length, 1)
    await openViewWindow("connect", "bluetooth")
    assert.equal(windows.length, 2)
    assert.equal(windowTypes.at(-1), "normal")
    assert.equal((session["flipperdock.pairingTransport"] as { transport: string }).transport, "bluetooth")
    await openViewWindow("connect", "serial")
    assert.equal(windows.length, 2)
    assert.equal((session["flipperdock.pairingTransport"] as { transport: string }).transport, "serial")
    assert.deepEqual(updates.at(-1), { id: 2, focused: true })
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

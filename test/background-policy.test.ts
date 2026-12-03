import assert from "node:assert/strict"
import test from "node:test"
import type { ConnectionState, FlipperRequest } from "../src/shared/types"
import { getEnglishMessage } from "./i18n-mock"

test("background preferences, remembered Bluetooth and ChromeOS auto-mount follow connection lifecycle", async () => {
  const listener = { addListener: () => undefined }
  const storage: Record<string, unknown> = {}
  const configurations: Record<string, unknown>[] = []
  const systems: Array<{ fileSystemId: string }> = []
  let mountCount = 0
  let disconnectCalls = 0
  let startup: (() => void) | undefined
  let connect: ((port: chrome.runtime.Port) => void) | undefined
  let message: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  let changed: Parameters<typeof chrome.storage.onChanged.addListener>[0] | undefined
  let disconnectPort: (() => void) | undefined
  let state: ConnectionState = { status: "disconnected" }
  let alarm = false
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const provider = new Proxy({
    getAll: async () => systems.slice(),
    mount: async (options: { fileSystemId: string }) => {
      mountCount++
      systems.push({ fileSystemId: options.fileSystemId })
    },
    unmount: async (options: { fileSystemId: string }) => {
      const index = systems.findIndex((entry) => entry.fileSystemId === options.fileSystemId)
      if (index >= 0) systems.splice(index, 1)
    }
  }, {
    get(target, key) {
      if (typeof key === "string" && key.startsWith("on")) return listener
      return Reflect.get(target, key)
    }
  })
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      i18n: { getMessage: getEnglishMessage },
      runtime: {
        getContexts: async () => [{ documentUrl: "chrome-extension://test/dist/offscreen.html" }],
        getPlatformInfo: async () => ({ os: "cros" }),
        onConnect: { addListener: (callback: typeof connect) => { connect = callback } },
        onStartup: { addListener: (callback: typeof startup) => { startup = callback } },
        onInstalled: listener,
        onMessage: { addListener: (callback: typeof message) => { message = callback } },
        sendMessage: async (request: FlipperRequest) => {
          if (request.method === "connection.configureReconnect") configurations.push(request.params ?? {})
          if (request.method === "connection.disconnect") {
            disconnectCalls++
            state = { status: "disconnected" }
          }
          return {
            channel: "flipper-response",
            id: request.id,
            result: request.method === "connection.state" ? state : { status: "connected" }
          }
        }
      },
      offscreen: { createDocument: async () => undefined },
      alarms: {
        onAlarm: listener,
        get: async () => alarm ? { name: "flipperdock.reconnect" } : undefined,
        create: async () => { alarm = true },
        clear: async () => { alarm = false; return true }
      },
      storage: {
        onChanged: { addListener: (callback: typeof changed) => { changed = callback } },
        local: {
          get: async () => ({ ...storage }),
          set: async (values: Record<string, unknown>) => { Object.assign(storage, values) }
        }
      },
      fileSystemProvider: provider,
      contextMenus: { onClicked: listener, update: (_id: string, _options: unknown, callback: () => void) => callback() },
      action: { onClicked: listener },
      notifications: { create: async () => "notification" }
    }
  })
  const waitFor = async (condition: () => boolean): Promise<void> => {
    for (let count = 0; count < 100 && !condition(); count++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.ok(condition(), "Timed out waiting for background operation")
  }
  try {
    await import("../src/background")
    assert.ok(startup && connect && message && changed)
    startup()
    await waitFor(() => configurations.length >= 1)
    assert.deepEqual(configurations.at(-1), {
      enabled: true, paused: false, background: true, preferred: "serial", bluetoothIds: []
    })
    assert.equal(alarm, true)

    storage["flipperdock.backgroundReconnect"] = false
    changed({ "flipperdock.backgroundReconnect": { newValue: false } }, "local")
    await waitFor(() => configurations.at(-1)?.enabled === false)
    assert.equal(alarm, false)
    const port = {
      name: "flipper-ui",
      onDisconnect: { addListener: (callback: () => void) => { disconnectPort = callback } }
    } as chrome.runtime.Port
    connect(port)
    await waitFor(() => configurations.at(-1)?.enabled === true)
    assert.ok(disconnectPort)
    state = { status: "connected", transport: "serial" }
    disconnectPort()
    await waitFor(() => configurations.at(-1)?.enabled === false)
    assert.equal(state.status, "connected")
    assert.equal(disconnectCalls, 0)

    const request = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
      new Promise((resolve) => message!({
        channel: "flipper", target: "background", id: method, method, params
      }, {}, resolve))
    await request("connection.pauseAutoReconnect")
    assert.equal(storage["flipperdock.reconnectPaused"], true)
    await request("connection.connect", { transport: "bluetooth", selectedDevice: "paired-device" })
    assert.equal(storage["flipperdock.reconnectPaused"], false)
    assert.deepEqual(storage["flipperdock.bluetoothDevices"], ["paired-device"])
    assert.equal(storage["flipperdock.lastTransport"], "bluetooth")
    await request("connection.disconnect")
    assert.equal(storage["flipperdock.reconnectPaused"], true)
    storage["flipperdock.backgroundReconnect"] = true
    changed({ "flipperdock.backgroundReconnect": { newValue: true } }, "local")
    await waitFor(() => configurations.at(-1)?.paused === true && configurations.at(-1)?.background === true)
    assert.equal(alarm, false)
    startup()
    await waitFor(() => configurations.at(-1)?.paused === true)
    storage["flipperdock.autoReconnect"] = false
    changed({ "flipperdock.autoReconnect": { newValue: false } }, "local")
    await waitFor(() => configurations.at(-1)?.enabled === false)
    storage["flipperdock.autoReconnect"] = true
    changed({ "flipperdock.autoReconnect": { newValue: true } }, "local")
    await waitFor(() => configurations.at(-1)?.enabled === true && configurations.at(-1)?.paused === false)
    assert.equal(storage["flipperdock.reconnectPaused"], false)
    assert.equal(alarm, true)

    const connected: ConnectionState = {
      status: "connected",
      transport: "serial",
      device: { name: "Test", transport: "serial", storage: [{ path: "/ext", label: "SD", available: true, total: 1, free: 1 }] }
    }
    const emit = (next: ConnectionState): void => {
      state = next
      message!({ channel: "flipper-event", event: "connection-state", detail: next }, {}, () => undefined)
    }
    emit(connected)
    await waitFor(() => mountCount === 1)
    assert.equal(systems[0]?.fileSystemId, "flipper-test-ext")
    emit(connected)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(mountCount, 1)
    storage["flipperdock.autoMount"] = false
    emit({ status: "disconnected" })
    await waitFor(() => systems.length === 0)
    emit(connected)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(mountCount, 1)
    storage["flipperdock.autoMount"] = true
    emit(connected)
    emit({ status: "disconnected" })
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(mountCount, 1)
  } finally {
    if (original) Object.defineProperty(globalThis, "chrome", original)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

import assert from "node:assert/strict"
import test from "node:test"
import type { ConnectionState, FlipperRequest } from "../src/shared/types"
import { getEnglishMessage } from "./i18n-mock"

test("toolbar connection action uses shared manual connection policy and pairing fallback", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const listener = { addListener: () => undefined }
  const stored: Record<string, unknown> = {}
  const session: Record<string, unknown> = {}
  const requests: FlipperRequest[] = []
  const titles: string[] = []
  const notifications: string[] = []
  const windowTypes: string[] = []
  const windows: Array<{ id: number; state: string; tabs: Array<{ url: string }> }> = []
  let state: ConnectionState = { status: "disconnected" }
  let releaseInitialState: (() => void) | undefined
  let initialStatePending = true
  let selected: string | number | null = 0
  let selectionError = ""
  let connectionError = ""
  let releaseSelection: ((value: string | number | null) => void) | undefined
  let holdSelection = false
  let onMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  let onClick: ((info: { menuItemId: string | number }) => void) | undefined
  const emit = (next: ConnectionState): void => {
    state = next
    onMessage?.({ channel: "flipper-event", event: "connection-state", detail: next }, {}, () => {})
  }
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      i18n: { getMessage: getEnglishMessage },
      runtime: {
        getContexts: async ({ documentUrls }: { documentUrls?: string[] }) => documentUrls
          ? windows.filter((window) => window.tabs.some((tab) => documentUrls.includes(tab.url))).map((window) => ({ windowId: window.id }))
          : [{ documentUrl: "chrome-extension://test/dist/offscreen.html" }],
        getURL: (path: string) => `chrome-extension://test/${path}`,
        getPlatformInfo: async () => ({ os: "linux" }),
        onConnect: listener, onStartup: listener, onInstalled: listener,
        onMessage: { addListener: (callback: typeof onMessage) => { onMessage = callback } },
        sendMessage: async (request: FlipperRequest) => {
          requests.push(request)
          if (request.method === "connection.state" && initialStatePending) {
            initialStatePending = false
            const snapshot = state
            await new Promise<void>((resolve) => { releaseInitialState = resolve })
            return { channel: "flipper-response", id: request.id, result: snapshot }
          }
          if (request.method === "connection.findAuthorizedDevice" && holdSelection) {
            selected = await new Promise((resolve) => { releaseSelection = resolve })
          }
          if (request.method === "connection.findAuthorizedDevice" && selectionError) {
            return { channel: "flipper-response", id: request.id, error: selectionError }
          }
          if (request.method === "connection.connect" && connectionError) {
            return { channel: "flipper-response", id: request.id, error: connectionError }
          }
          if (request.method === "connection.disconnect") emit({ status: "disconnected" })
          if (request.method === "connection.pauseAutoReconnect" && state.reconnecting) emit({ status: "disconnected" })
          if (request.method === "connection.connect") emit({ status: "connected", transport: request.params?.transport as "serial" | "bluetooth" })
          const result = request.method === "connection.findAuthorizedDevice" ? selected : state
          return { channel: "flipper-response", id: request.id, result }
        }
      },
      offscreen: { createDocument: async () => undefined },
      alarms: { onAlarm: listener, get: async () => undefined, create: async () => {}, clear: async () => true },
      storage: {
        onChanged: listener,
        local: { get: async () => ({ ...stored }), set: async (value: Record<string, unknown>) => { Object.assign(stored, value) } },
        session: { get: async () => ({ ...session }), set: async (value: Record<string, unknown>) => { Object.assign(session, value) } }
      },
      contextMenus: {
        onClicked: { addListener: (callback: typeof onClick) => { onClick = callback } },
        update: (_id: string, value: { title: string }, callback: () => void) => { titles.push(value.title); callback() }
      },
      windows: {
        getAll: async () => windows,
        create: async ({ url, type }: { url: string; type: string }) => {
          windowTypes.push(type)
          const window = { id: 1, state: "normal", tabs: [{ url }] }
          windows.push(window)
          return window
        },
        update: async () => {}
      },
      action: { onClicked: listener },
      notifications: { create: async ({ message }: { message: string }) => { notifications.push(message) } }
    }
  })
  const waitFor = async (condition: () => boolean): Promise<void> => {
    for (let count = 0; count < 100 && !condition(); count++) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.ok(condition(), "Timed out waiting for menu action")
  }
  try {
    await import("../src/background")
    assert.ok(onClick)
    await waitFor(() => Boolean(releaseInitialState))
    emit({ status: "connected", transport: "serial" })
    await waitFor(() => titles.at(-1) === "Disconnect")
    releaseInitialState?.()
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(titles.at(-1), "Disconnect")
    onClick({ menuItemId: "connection" })
    await waitFor(() => stored["flipperdock.reconnectPaused"] === true && state.status === "disconnected")

    onClick({ menuItemId: "connection" })
    await waitFor(() => state.status === "connected" && stored["flipperdock.reconnectPaused"] === false)
    assert.deepEqual(requests.find((request) => request.method === "connection.connect")?.params, { transport: "serial", selectedDevice: 0 })
    assert.equal(windows.length, 0)

    emit({ status: "connecting", transport: "bluetooth", reconnecting: true })
    await waitFor(() => titles.at(-1) === "Connect")
    stored["flipperdock.lastTransport"] = "bluetooth"
    stored["flipperdock.bluetoothDevices"] = ["known"]
    selected = "known"
    onClick({ menuItemId: "connection" })
    await waitFor(() => requests.filter((request) => request.method === "connection.connect").length === 2)
    await waitFor(() => stored["flipperdock.reconnectPaused"] === false)
    assert.deepEqual(requests.filter((request) => request.method === "connection.connect").at(-1)?.params, { transport: "bluetooth", selectedDevice: "known" })

    emit({ status: "disconnected" })
    selected = null
    onClick({ menuItemId: "connection" })
    await waitFor(() => windows.length === 1)
    assert.match(windows[0]!.tabs[0]!.url, /popup\.html\?view=connect$/)
    assert.equal(windowTypes[0], "normal")
    assert.equal((session["flipperdock.pairingTransport"] as { transport: string }).transport, "bluetooth")
    assert.equal(stored["flipperdock.reconnectPaused"], true)
    onClick({ menuItemId: "connection" })
    await waitFor(() => requests.filter((request) => request.method === "connection.findAuthorizedDevice").length === 4)
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(windows.length, 1)

    selectionError = "enumeration denied"
    onClick({ menuItemId: "connection" })
    await waitFor(() => notifications.some((message) => message.includes("enumeration denied")))
    selectionError = ""
    selected = "known"
    connectionError = "device unavailable"
    onClick({ menuItemId: "connection" })
    await waitFor(() => notifications.some((message) => message.includes("device unavailable")))
    assert.equal(stored["flipperdock.reconnectPaused"], true)
    connectionError = ""
    holdSelection = true
    onClick({ menuItemId: "connection" })
    await waitFor(() => Boolean(releaseSelection))
    const connections = requests.filter((request) => request.method === "connection.connect").length
    onClick({ menuItemId: "connection" })
    await waitFor(() => requests.filter((request) => request.method === "connection.disconnect").length === 2)
    releaseSelection?.("known")
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(requests.filter((request) => request.method === "connection.connect").length, connections)
    assert.equal(stored["flipperdock.reconnectPaused"], true)
  } finally {
    releaseInitialState?.()
    releaseSelection?.(null)
    if (original) Object.defineProperty(globalThis, "chrome", original)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

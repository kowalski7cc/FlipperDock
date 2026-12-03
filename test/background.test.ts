import assert from "node:assert/strict"
import test from "node:test"
import type { FlipperRequest } from "../src/shared/types"
import { getEnglishMessage } from "./i18n-mock"

test("concurrent requests wait for the offscreen host to finish starting", async () => {
  let created = false
  let ready = false
  let finishCreation = () => {}
  let creationStarted = () => {}
  const started = new Promise<void>((resolve) => { creationStarted = resolve })
  const creation = new Promise<void>((resolve) => { finishCreation = resolve })
  const listener = { addListener: () => undefined }
  let onMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  let onChanged: Parameters<typeof chrome.storage.onChanged.addListener>[0] | undefined
  let preferenceReadStarted = () => {}
  let finishPreferenceRead: (value: Record<string, boolean>) => void = () => {}
  let settingUpdated = () => {}
  const readingPreference = new Promise<void>((resolve) => { preferenceReadStarted = resolve })
  const preference = new Promise<Record<string, boolean>>((resolve) => { finishPreferenceRead = resolve })
  const updated = new Promise<void>((resolve) => { settingUpdated = resolve })
  const messages: FlipperRequest[] = []
  let preferenceReads = 0
  let configurationCalls = 0
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      i18n: { getMessage: getEnglishMessage },
      runtime: {
        getContexts: async () => created ? [{ documentUrl: "chrome-extension://test/dist/offscreen.html" }] : [],
        sendMessage: async (message: FlipperRequest) => {
          messages.push(message)
          if (message.method === "connection.configureReconnect" && ++configurationCalls === 2) settingUpdated()
          return ready ? { channel: "flipper-response", id: message.id, result: "ready" } : undefined
        },
        onInstalled: listener,
        onStartup: listener,
        onConnect: listener,
        onMessage: { addListener: (callback: typeof onMessage) => { onMessage = callback } }
      },
      offscreen: {
        createDocument: async () => {
          created = true
          creationStarted()
          await creation
          ready = true
        }
      },
      alarms: {
        onAlarm: listener,
        get: async () => ({ name: "flipperdock.reconnect" }),
        create: async () => undefined,
        clear: async () => true
      },
      storage: {
        onChanged: { addListener: (callback: typeof onChanged) => { onChanged = callback } },
        local: { set: async () => undefined, get: async () => {
          preferenceReadStarted()
          return preferenceReads++ === 0 ? preference : {}
        } }
      },
      contextMenus: { onClicked: listener, update: (_id: string, _options: unknown, callback: () => void) => callback() },
      action: { onClicked: listener }
    }
  })
  try {
    const { invokeOffscreen } = await import("../src/background")
    const first = invokeOffscreen({
      channel: "flipper", target: "offscreen", id: "first", method: "connection.state"
    })
    await started
    const second = invokeOffscreen({
      channel: "flipper", target: "offscreen", id: "second", method: "connection.state"
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    finishCreation()
    assert.deepEqual(await Promise.all([first, second]), [
      { channel: "flipper-response", id: "first", result: "ready" },
      { channel: "flipper-response", id: "second", result: "ready" }
    ])
    ready = false
    await assert.rejects(invokeOffscreen({
      channel: "flipper", target: "offscreen", id: "missing", method: "connection.state"
    }), /offscreen host did not respond/)
    ready = true
    assert.equal((await invokeOffscreen({
      channel: "flipper", target: "offscreen", id: "retry", method: "connection.state"
    })).result, "ready")
    assert.ok(onMessage)
    assert.ok(onChanged)
    const response = new Promise<unknown>((resolve) => {
      assert.equal(onMessage!({
        channel: "flipper", target: "background", id: "start", method: "connection.startAutoReconnect"
      }, {}, resolve), true)
    })
    await readingPreference
    onChanged({ "flipperdock.autoReconnect": { newValue: true } }, "local")
    finishPreferenceRead({ "flipperdock.autoReconnect": false })
    assert.deepEqual(await response, { channel: "flipper-response", id: "start", result: "ready" })
    await updated
    assert.deepEqual(messages.filter((message) => message.method.startsWith("connection.") &&
      message.method !== "connection.state").map(({ method, params }) => ({ method, params })), [
      { method: "connection.configureReconnect", params: { enabled: false, paused: false, background: true, preferred: "serial", bluetoothIds: [] } },
      { method: "connection.configureReconnect", params: { enabled: true, paused: false, background: true, preferred: "serial", bluetoothIds: [] } }
    ])
    await new Promise<unknown>((resolve) => {
      onMessage!({
        channel: "flipper", target: "background", id: "default", method: "connection.startAutoReconnect"
      }, {}, resolve)
    })
    assert.deepEqual(messages.at(-1)?.params, { enabled: true, paused: false, background: true, preferred: "serial", bluetoothIds: [] })
  } finally {
    finishCreation()
    finishPreferenceRead({})
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

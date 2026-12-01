import assert from "node:assert/strict"
import test from "node:test"
import { getEnglishMessage } from "./i18n-mock"

test("offscreen host starts with only runtime and localization APIs available", async (t) => {
  let onMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  let heartbeats = 0
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      i18n: { getMessage: getEnglishMessage },
      runtime: {
        onConnect: { addListener: () => undefined },
        onMessage: {
          addListener: (listener: typeof onMessage) => { onMessage = listener }
        },
        sendMessage: async (value: { channel?: string }) => {
          if (value.channel === "flipper-heartbeat") heartbeats++
        }
      }
    }
  })
  try {
    await import("../src/offscreen")
    assert.ok(onMessage)
    const send = (method: string, enabled: unknown): unknown => {
      let response: unknown
      const keepOpen = onMessage!({
        channel: "flipper", target: "offscreen", id: method, method, params: { enabled }
      }, {}, (value) => { response = value })
      assert.equal(keepOpen, false)
      return response
    }
    assert.deepEqual(send("connection.startAutoReconnect", false), {
      channel: "flipper-response",
      id: "connection.startAutoReconnect",
      result: { status: "disconnected" }
    })
    assert.deepEqual(send("connection.setAutoReconnect", true), {
      channel: "flipper-response",
      id: "connection.setAutoReconnect",
      result: { status: "connecting", transport: "serial", reconnecting: true, message: "Waiting for an authorized Flipper…" }
    })
    send("connection.setAutoReconnect", false)
    assert.deepEqual(send("connection.setAutoReconnect", "true"), {
      channel: "flipper-response",
      id: "connection.setAutoReconnect",
      error: "Auto-reconnect setting must be a boolean"
    })
    t.mock.timers.enable({ apis: ["setInterval"] })
    const configure = (background: boolean): void => {
      onMessage!({
        channel: "flipper", target: "offscreen", id: "configure", method: "connection.configureReconnect",
        params: { enabled: true, paused: false, preferred: "serial", bluetoothIds: [], background }
      }, {}, () => undefined)
    }
    configure(true)
    t.mock.timers.tick(20_000)
    assert.equal(heartbeats, 1)
    configure(false)
    t.mock.timers.tick(20_000)
    assert.equal(heartbeats, 1)
    send("connection.setAutoReconnect", false)
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

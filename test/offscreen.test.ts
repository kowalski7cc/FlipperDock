import assert from "node:assert/strict"
import test from "node:test"

test("offscreen host starts with only the runtime API available", async () => {
  let onMessage: Parameters<typeof chrome.runtime.onMessage.addListener>[0] | undefined
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: {
        onConnect: { addListener: () => undefined },
        onMessage: {
          addListener: (listener: typeof onMessage) => { onMessage = listener }
        },
        sendMessage: async () => undefined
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
      result: { status: "connecting", transport: "serial", reconnecting: true, message: "Waiting for USB Flipper…" }
    })
    send("connection.setAutoReconnect", false)
    assert.deepEqual(send("connection.setAutoReconnect", "true"), {
      channel: "flipper-response",
      id: "connection.setAutoReconnect",
      error: "Auto-reconnect setting must be a boolean"
    })
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

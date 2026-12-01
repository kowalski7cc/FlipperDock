import assert from "node:assert/strict"
import test from "node:test"
import { FlipperBridge } from "../src/ui/bridge"
import { setupPopupConnection } from "../src/ui/popup-connection"
import type { ConnectionState, TransportKind } from "../src/shared/types"

class Element extends EventTarget {
  textContent = ""
  title = ""
  dataset: Record<string, string> = {}
  hidden = false
  disabled = false
  value = "serial"
  click(): void { this.dispatchEvent(new Event("click")) }
  setAttribute(): void {}
}

test("popup toolbar tracks shared state and manages connection actions", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() })
  const status = new Element()
  const label = new Element()
  const message = new Element()
  const transport = new Element()
  const connect = new Element()
  const manual = new Element()
  let emit: (event: string, detail: unknown) => void = () => {}
  let finishState: (state: ConnectionState) => void = () => {}
  const initial = new Promise<ConnectionState>((resolve) => { finishState = resolve })
  const calls: string[] = []
  let fail = false
  const bridge = {
    onEvent: (listener: typeof emit) => { emit = listener; return () => {} },
    call: async (method: string) => {
      calls.push(method)
      return method === "connection.state" ? initial : { status: "disconnected" }
    },
    connect: async (kind: TransportKind) => {
      calls.push(`connect:${kind}`)
      if (fail) throw new Error("pairing denied")
      return { status: "connected", transport: kind, device: { name: "Test", transport: kind } }
    }
  } as unknown as Pick<FlipperBridge, "call" | "connect" | "onEvent">
  const states: string[] = []
  try {
    const initialized = setupPopupConnection(bridge, {
      status: status as unknown as HTMLElement,
      label: label as unknown as HTMLElement,
      message: message as unknown as HTMLElement,
      transport: transport as unknown as HTMLSelectElement,
      connect: connect as unknown as HTMLButtonElement,
      manual: manual as unknown as HTMLButtonElement
    }, (state) => states.push(state.status))
    emit("connection-state", { status: "connecting", reconnecting: true, message: "Waiting for USB" })
    finishState({ status: "disconnected" })
    await initialized
    assert.equal(label.textContent, "Waiting for USB")
    assert.equal(status.dataset.state, "connecting")
    assert.equal(connect.textContent, "Cancel")
    assert.equal(manual.hidden, false)
    manual.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connect:serial")
    assert.equal(label.textContent, "Test · USB")
    assert.equal(status.dataset.state, "connected")
    assert.equal(connect.textContent, "Disconnect")
    assert.equal(transport.disabled, false)
    connect.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connection.disconnect")
    assert.equal(label.textContent, "Disconnected")
    assert.equal(transport.disabled, false)
    transport.value = "bluetooth"
    fail = true
    connect.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connect:bluetooth")
    assert.equal(message.textContent, "pairing denied")
    assert.equal(message.hidden, false)
    assert.equal(connect.disabled, false)
    assert.deepEqual(states, ["connecting", "connected", "disconnected"])
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow)
    else Reflect.deleteProperty(globalThis, "window")
  }
})

test("shared pairing starts from the user gesture before awaiting reconnect pause", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { runtime: { onMessage: { addListener: () => undefined } } }
  })
  const calls: string[] = []
  let finishPause: () => void = () => {}
  const pause = new Promise<void>((resolve) => { finishPause = resolve })
  class TestBridge extends FlipperBridge {
    override async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push(`${method}:${JSON.stringify(params)}`)
      if (method === "connection.pauseAutoReconnect") await pause
      return { status: "connected" } as T
    }
    override async pairSerial(): Promise<number> {
      calls.push("pair:serial")
      return 3
    }
  }
  try {
    const connecting = new TestBridge().connect("serial")
    assert.deepEqual(calls, ["connection.pauseAutoReconnect:{}", "pair:serial"])
    finishPause()
    assert.deepEqual(await connecting, { status: "connected" })
    assert.equal(calls.at(-1), 'connection.connect:{"transport":"serial","selectedDevice":3}')
  } finally {
    finishPause()
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

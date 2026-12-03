import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { FlipperBridge } from "../src/ui/bridge"
import { observePopupConnection, setupPopupConnection } from "../src/ui/popup-connection"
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

test("popup views observe shared connection changes without a toolbar", async () => {
  let emit: (event: string, detail: unknown) => void = () => {}
  let finishState: (state: ConnectionState) => void = () => {}
  const initial = new Promise<ConnectionState>((resolve) => { finishState = resolve })
  const bridge = {
    onEvent: (listener: typeof emit) => { emit = listener; return () => {} },
    call: async () => initial
  } as unknown as Pick<FlipperBridge, "call" | "onEvent">
  const states: string[] = []
  const errors: unknown[] = []
  const ready = observePopupConnection(bridge, (state) => states.push(state.status), (error) => errors.push(error))
  emit("connection-state", { status: "connected" })
  finishState({ status: "disconnected" })
  await ready
  emit("connection-state", { status: "disconnected" })
  assert.deepEqual(states, ["connected", "disconnected"])
  assert.equal(errors.length, 0)

  const failure = new Error("state unavailable")
  const failedBridge = {
    onEvent: () => () => {},
    call: async () => { throw failure }
  } as unknown as Pick<FlipperBridge, "call" | "onEvent">
  await observePopupConnection(failedBridge, () => {}, (error) => errors.push(error))
  assert.deepEqual(errors, [failure])
})

test("popup toolbar tracks shared state and manages connection actions", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const messages = JSON.parse(readFileSync(new URL("../_locales/en/messages.json", import.meta.url), "utf8")) as Record<string, {
    message: string
    placeholders?: Record<string, { content: string }>
  }>
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { i18n: { getMessage: (key: string, substitutions?: string | string[]) => {
      const entry = messages[key]
      if (!entry) return ""
      const values = typeof substitutions === "string" ? [substitutions] : substitutions ?? []
      return entry.message.replace(/\$([A-Z_]+)\$/g, (_, name: string) => {
        const content = entry.placeholders?.[name.toLowerCase()]?.content ?? ""
        return content.replace(/\$(\d)/g, (_placeholder, index: string) => values[Number(index) - 1] ?? "")
      })
    } } }
  })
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
    connect: async (kind: TransportKind, manual = false) => {
      calls.push(`connect:${kind}:${manual}`)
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
    assert.equal(connect.textContent, "Connect")
    assert.equal(manual.hidden, false)
    connect.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connect:serial:false")
    assert.equal(label.textContent, "Test · USB")
    assert.equal(status.dataset.state, "connected")
    assert.equal(connect.textContent, "Disconnect")
    assert.equal(transport.disabled, false)
    emit("connection-state", { status: "connecting", reconnecting: true, message: "Waiting for USB" })
    assert.equal(connect.textContent, "Connect")
    manual.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connect:serial:true")
    assert.equal(label.textContent, "Test · USB")
    connect.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connection.disconnect")
    assert.equal(label.textContent, "Disconnected")
    assert.equal(transport.disabled, false)
    transport.value = "bluetooth"
    fail = true
    connect.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.at(-1), "connect:bluetooth:false")
    assert.equal(message.textContent, "pairing denied")
    assert.equal(message.hidden, false)
    assert.equal(connect.disabled, false)
    assert.deepEqual(states, ["connecting", "connected", "connecting", "connected", "disconnected"])
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow)
    else Reflect.deleteProperty(globalThis, "window")
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("pairing window starts the device chooser directly from the Connect click", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() })
  const status = new Element()
  const label = new Element()
  const message = new Element()
  const transport = new Element()
  transport.value = "bluetooth"
  const connect = new Element()
  const manual = new Element()
  const attempts: Array<{ transport: TransportKind; manual: boolean }> = []
  const bridge = {
    onEvent: () => () => {},
    call: async () => ({ status: "disconnected" }),
    connect: async (kind: TransportKind, choose = false) => {
      attempts.push({ transport: kind, manual: choose })
      return { status: "connected", transport: kind }
    }
  } as unknown as Pick<FlipperBridge, "call" | "connect" | "onEvent">
  try {
    await setupPopupConnection(bridge, {
      status: status as unknown as HTMLElement, label: label as unknown as HTMLElement,
      message: message as unknown as HTMLElement, transport: transport as unknown as HTMLSelectElement,
      connect: connect as unknown as HTMLButtonElement, manual: manual as unknown as HTMLButtonElement
    }, () => {}, true)
    connect.click()
    assert.deepEqual(attempts, [{ transport: "bluetooth", manual: true }])
    await new Promise((resolve) => setTimeout(resolve, 0))
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow)
    else Reflect.deleteProperty(globalThis, "window")
  }
})

test("shared pairing starts from the user gesture before awaiting reconnect pause", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { runtime: { onMessage: { addListener: () => undefined } } }
  })
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serial: { getPorts: async () => [] } }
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
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(calls, ["connection.pauseAutoReconnect:{}", "pair:serial"])
    finishPause()
    assert.deepEqual(await connecting, { status: "connected" })
    assert.equal(calls.at(-1), 'connection.connect:{"transport":"serial","selectedDevice":3}')
  } finally {
    finishPause()
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator)
    else Reflect.deleteProperty(globalThis, "navigator")
  }
})

test("connect reuses an authorized Flipper USB port before requesting a new one", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { runtime: { onMessage: { addListener: () => undefined } } }
  })
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      serial: {
        getPorts: async () => [{
          getInfo: () => ({ usbVendorId: 0x0483, usbProductId: 0x5740 })
        }]
      }
    }
  })
  const calls: string[] = []
  class TestBridge extends FlipperBridge {
    override async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push(`${method}:${JSON.stringify(params)}`)
      return { status: "connected" } as T
    }
    override async pairSerial(): Promise<number> {
      calls.push("pair:serial")
      return 3
    }
  }
  try {
    await new TestBridge().connect("serial")
    assert.deepEqual(calls, [
      "connection.pauseAutoReconnect:{}",
      'connection.connect:{"transport":"serial","selectedDevice":0}'
    ])
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator)
    else Reflect.deleteProperty(globalThis, "navigator")
  }
})

test("connect reuses a remembered authorized Bluetooth device before requesting a new one", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: { onMessage: { addListener: () => undefined } },
      storage: { local: { get: async () => ({ "flipperdock.bluetoothDevices": ["known"] }) } }
    }
  })
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      bluetooth: {
        getDevices: async () => [{ id: "known" }, { id: "unrelated" }]
      }
    }
  })
  const calls: string[] = []
  class TestBridge extends FlipperBridge {
    override async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push(`${method}:${JSON.stringify(params)}`)
      return { status: "connected" } as T
    }
    override async pairBluetooth(): Promise<string> {
      calls.push("pair:bluetooth")
      return "new"
    }
  }
  try {
    await new TestBridge().connect("bluetooth")
    assert.deepEqual(calls, [
      "connection.pauseAutoReconnect:{}",
      'connection.connect:{"transport":"bluetooth","selectedDevice":"known"}'
    ])
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator)
    else Reflect.deleteProperty(globalThis, "navigator")
  }
})

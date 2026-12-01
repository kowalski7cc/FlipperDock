import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
import { CliSession } from "../src/core/cli-session"
import { ConnectionHost } from "../src/core/connection-host"
import { decodeMain, encodeMain } from "../src/core/protobuf-codec"
import type { FlipperTransport } from "../src/core/transport"
import type { TransportKind } from "../src/shared/types"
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

class DeviceTransport implements FlipperTransport {
  connected = false
  opens = 0
  readonly writes: Uint8Array[] = []
  readonly failOpenAt = new Set<number>()
  holdListing = false
  failScreenStart = false
  failScreenStop = false
  holdScreenStart = false
  private screenStart?: Record<string, unknown>
  private listing?: Record<string, unknown>
  private readonly dataListeners = new Set<(data: Uint8Array) => void>()
  private readonly disconnectListeners = new Set<(reason: unknown) => void>()

  constructor(readonly kind: TransportKind = "serial") {}

  async open(): Promise<void> {
    this.opens++
    if (this.failOpenAt.has(this.opens)) throw new Error("open failed")
    this.connected = true
  }

  async close(): Promise<void> {
    this.connected = false
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.connected) throw new Error("not connected")
    this.writes.push(data.slice())
    const text = new TextDecoder().decode(data)
    if (text === "start_rpc_session\r") {
      queueMicrotask(() => this.receive(new TextEncoder().encode("start_rpc_session\r\n")))
      return
    }
    if (this.kind === "serial" && this.opens % 2 === 0) {
      if (text === "\r\n\x01\r\n") {
        const splash = new TextEncoder().encode("\x1b[31mFlipper 🐬\x1b[0m\r\n>: ")
        const split = splash.indexOf(0xf0) + 2
        this.receive(splash.slice(0, split))
        this.receive(splash.slice(split))
      }
      return
    }
    const request = decodeMain(data)
    if (request.content === "guiStartScreenStreamRequest" && this.holdScreenStart) {
      this.screenStart = request
      return
    }
    if (request.content === "storageListRequest" && this.holdListing) {
      this.listing = request
      return
    }
    this.respond(request)
  }

  finishListing(): void {
    if (!this.listing) throw new Error("No listing is pending")
    this.respond(this.listing)
    this.listing = undefined
  }

  finishScreenStart(): void {
    if (!this.screenStart) throw new Error("No screen start is pending")
    this.respond(this.screenStart)
    this.screenStart = undefined
  }

  onData(listener: (data: Uint8Array) => void): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  onDisconnect(listener: (reason: unknown) => void): () => void {
    this.disconnectListeners.add(listener)
    return () => this.disconnectListeners.delete(listener)
  }

  disconnect(): void {
    this.connected = false
    for (const listener of this.disconnectListeners) listener(new Error("unplugged"))
  }

  receive(data: Uint8Array): void {
    for (const listener of this.dataListeners) listener(data)
  }

  private respond(request: Record<string, unknown>): void {
    const content = String(request.content)
    const responses: Record<string, [string, Record<string, unknown>]> = {
      systemPingRequest: ["systemPingResponse", {}],
      systemProtobufVersionRequest: ["systemProtobufVersionResponse", { major: 1, minor: 0 }],
      propertyGetRequest: ["propertyGetResponse", { key: "hardware.name", value: "Test" }],
      storageInfoRequest: ["storageInfoResponse", { totalSpace: 100, freeSpace: 50 }],
      storageListRequest: ["storageListResponse", { file: [] }],
      guiStartScreenStreamRequest: ["empty", {}],
      guiStopScreenStreamRequest: ["empty", {}],
      systemSetDatetimeRequest: ["empty", {}],
      desktopUnlockRequest: ["empty", {}]
    }
    const response = responses[content]
    if (!response) throw new Error(`Unexpected RPC: ${content}`)
    queueMicrotask(() => this.receive(encodeMain({
      commandId: request.commandId,
      commandStatus: (content === "guiStartScreenStreamRequest" && this.failScreenStart) ||
        (content === "guiStopScreenStreamRequest" && this.failScreenStop)
        ? "ERROR_INVALID_PARAMETERS"
        : "OK",
      hasNext: false,
      [response[0]]: response[1]
    })))
  }
}

test("CLI streams split UTF-8 and VT output and preserves interactive input", async () => {
  const transport = new DeviceTransport()
  await transport.open()
  await transport.close()
  await transport.open()
  const output: string[] = []
  const cli = new CliSession(transport, (text) => output.push(text), () => undefined)
  await cli.start()
  assert.equal(output.join(""), "\x1b[31mFlipper 🐬\x1b[0m\r\n>: ")
  await Promise.all([cli.write("storage list /ext\r"), cli.write("\x1b[A"), cli.write("\x03")])
  assert.deepEqual(
    transport.writes.map((data) => new TextDecoder().decode(data)),
    ["\r\n\x01\r\n", "storage list /ext\r", "\x1b[A", "\x03"]
  )
  await cli.close(false)
  await assert.rejects(cli.write("help\r"), /closed/)
})

test("CLI waits for RPC, keeps its owner and restores the same device", async () => {
  const transport = new DeviceTransport()
  let selected: string | number | undefined
  const host = new ConnectionHost((_kind, device) => {
    selected = device
    return transport
  })
  const output: string[] = []
  const states: string[] = []
  host.onEvent((event) => {
    if (event.event === "connection-state") {
      states.push((event.detail as { status: string }).status)
    }
    if (event.event === "cli-output") {
      const detail = event.detail as { owner: string; text: string }
      assert.equal(detail.owner, "owner")
      output.push(detail.text)
    }
  })
  await host.connect("serial", 3)
  assert.equal(selected, 3)
  transport.holdListing = true
  const listing = host.command("storage.list", { path: "/ext" })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const entering = host.enterCli("owner")
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(transport.opens, 1)
  await assert.rejects(host.command("device.info", {}), /Close the console/)
  transport.finishListing()
  await listing
  await entering
  assert.equal(transport.opens, 2)
  assert.equal(output.join(""), "\x1b[31mFlipper 🐬\x1b[0m\r\n>: ")
  await assert.rejects(host.enterCli("another"), /another tab/)
  await assert.rejects(host.command("console.write", { owner: "another", data: "help\r" }), /not active/)
  await host.command("console.write", { owner: "owner", data: "storage list /ext\r" })
  await host.leaveCli("another")
  assert.equal(transport.opens, 2)
  await host.leaveCli("owner")
  assert.equal(transport.opens, 3)
  assert.equal(host.getState().status, "connected")
  assert.deepEqual(states, ["disconnected", "connecting", "connected"])
  assert.equal((await host.command("device.info", {}) as { name: string }).name, "Test")
  await host.disconnect()
})

test("Bluetooth CLI is rejected without disturbing its RPC connection", async () => {
  const transport = new DeviceTransport("bluetooth")
  const host = new ConnectionHost(() => transport)
  await host.connect("bluetooth", "device")
  await assert.rejects(host.enterCli("owner"), /Connect over USB/)
  assert.equal(host.getState().status, "connected")
  assert.equal(transport.opens, 1)
  await host.disconnect()
})

test("unplugging during CLI reports disconnection and rejects later input", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  await host.enterCli("owner")
  transport.disconnect()
  assert.equal(host.getState().status, "disconnected")
  await assert.rejects(host.command("console.write", { owner: "owner", data: "help\r" }), /not active/)
  await host.leaveCli("owner")
})

test("a failed CLI open restores RPC and reports the original error", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  transport.failOpenAt.add(2)
  await assert.rejects(host.enterCli("owner"), /open failed/)
  assert.equal(transport.opens, 3)
  assert.equal(host.getState().status, "connected")
  assert.equal((await host.command("device.info", {}) as { name: string }).name, "Test")
  await host.disconnect()
})

test("a failed RPC restoration leaves an explicit error and no usable session", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  await host.enterCli("owner")
  transport.failOpenAt.add(3)
  await assert.rejects(host.leaveCli("owner"), /open failed/)
  assert.equal(host.getState().status, "error")
  await assert.rejects(host.command("device.info", {}), /Connect to a Flipper/)
  await host.disconnect()
})

test("an active screen stream blocks CLI without interrupting RPC", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  await host.command("screen.start", {})
  await assert.rejects(host.enterCli("owner"), /Stop the screen stream/)
  assert.equal(transport.opens, 1)
  await host.command("screen.stop", {})
  await host.enterCli("owner")
  await host.leaveCli("owner")
  await host.disconnect()
})

test("a console close queued while RPC is busy restores RPC after entry", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  transport.holdListing = true
  const listing = host.command("storage.list", { path: "/ext" })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const entering = host.enterCli("owner")
  const leaving = host.leaveCli("owner")
  transport.finishListing()
  await Promise.all([listing, entering, leaving])
  assert.equal(host.getState().status, "connected")
  assert.equal(transport.opens, 3)
  await host.disconnect()
})

test("CLI waits for a multi-request activity without interrupting its later requests", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  host.beginActivity("transfer")
  const entering = host.enterCli("console")
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(transport.opens, 1)
  assert.throws(() => host.beginActivity("new-transfer"), /unavailable/)
  assert.deepEqual(await host.command("storage.list", { path: "/ext" }), [])
  assert.deepEqual(await host.command("storage.list", { path: "/int" }), [])
  host.endActivity("transfer")
  await entering
  assert.equal(transport.opens, 2)
  await host.leaveCli("console")
  await host.disconnect()
})

test("screen frames survive JSON messaging independently of RPC acknowledgement and id", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  const frames: unknown[] = []
  host.onEvent((event) => {
    if (event.event === "screen-frame") frames.push(JSON.parse(JSON.stringify(event.detail)))
  })
  await host.connect("serial")
  transport.holdScreenStart = true
  const starting = host.startScreen("remote")
  await new Promise((resolve) => setTimeout(resolve, 0))
  const data = new Uint8Array(1024)
  data[0] = 128
  transport.receive(encodeMain({ commandId: 0, guiScreenFrame: { data, orientation: "VERTICAL" } }))
  transport.finishScreenStart()
  await starting
  transport.receive(encodeMain({ commandId: 999, guiScreenFrame: { data, orientation: "VERTICAL" } }))
  assert.equal(frames.length, 2)
  assert.deepEqual(frames[0], { data: Array.from(data), orientation: "VERTICAL" })
  await host.stopScreen("remote")
  await host.disconnect()
})

test("screen start errors propagate without blocking the console", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  transport.failScreenStart = true
  await assert.rejects(host.startScreen("remote"), /ERROR_INVALID_PARAMETERS/)
  await host.enterCli("console")
  await host.leaveCli("console")
  await host.disconnect()
})

test("screen ownership is shared and the last tab stops the stream", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  transport.holdScreenStart = true
  const first = host.startScreen("one")
  const second = host.startScreen("two")
  await new Promise((resolve) => setTimeout(resolve, 0))
  transport.finishScreenStart()
  await Promise.all([first, second])
  await host.stopScreen("one")
  assert.equal(transport.writes.filter((data) => {
    try { return decodeMain(data).content === "guiStopScreenStreamRequest" } catch { return false }
  }).length, 0)
  await host.stopScreen("two")
  assert.equal(transport.writes.filter((data) => {
    try { return decodeMain(data).content === "guiStopScreenStreamRequest" } catch { return false }
  }).length, 1)
  await host.disconnect()
})

test("firmware activity refuses other screen owners and prevents new streams", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  await host.startScreen("remote")
  await assert.rejects(host.beginFirmwareActivity("update"), /Close other live screens/)
  await host.stopScreen("remote")
  await host.beginFirmwareActivity("update")
  await assert.rejects(host.startScreen("another-tab"), /firmware update/)
  host.endActivity("update")
  await host.startScreen("another-tab")
  await host.stopScreen("another-tab")
  await host.disconnect()
})

test("screen unlock sends the firmware RPC", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  await host.command("screen.unlock", {})
  assert.equal(decodeMain(transport.writes.at(-1)!).content, "desktopUnlockRequest")
  await host.disconnect()
})

test("a failed stop is surfaced and retried before a new stream", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  await host.startScreen("one")
  transport.failScreenStop = true
  await assert.rejects(host.stopScreen("one"), /ERROR_INVALID_PARAMETERS/)
  await assert.rejects(host.startScreen("two"), /ERROR_INVALID_PARAMETERS/)
  transport.failScreenStop = false
  await host.startScreen("two")
  await host.stopScreen("two")
  await host.disconnect()
})

test("closing a remote during pending start releases the stream", async () => {
  const transport = new DeviceTransport()
  const host = new ConnectionHost(() => transport)
  await host.connect("serial")
  transport.holdScreenStart = true
  const starting = host.startScreen("remote")
  const stopping = host.stopScreen("remote")
  await new Promise((resolve) => setTimeout(resolve, 0))
  transport.finishScreenStart()
  await Promise.all([starting, stopping])
  await host.enterCli("console")
  await host.leaveCli("console")
  await host.disconnect()
})

async function waitUntil(check: () => boolean, timeout = 3_000): Promise<void> {
  const end = Date.now() + timeout
  while (!check() && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.ok(check(), "Timed out waiting for connection state")
}

class ReconnectTransport extends DeviceTransport {
  closes = 0
  gate?: Promise<void>

  override async open(): Promise<void> {
    await this.gate
    await super.open()
  }

  override async close(): Promise<void> {
    this.closes++
    await super.close()
  }
}

const serialCandidates = async (): Promise<Array<{ kind: "serial" }>> => [{ kind: "serial" }]

test("USB auto-reconnect retries sequentially and recovers after RPC loss", async () => {
  const transports: ReconnectTransport[] = []
  const selections: Array<string | number | undefined> = []
  const host = new ConnectionHost((_kind, selected) => {
    selections.push(selected)
    const transport = new ReconnectTransport()
    if (!transports.length) transport.failOpenAt.add(1)
    transports.push(transport)
    return transport
  }, serialCandidates)
  try {
    host.startAutoReconnect(true)
    host.startAutoReconnect(true)
    await waitUntil(() => transports.length === 1)
    assert.equal(host.getState().status, "connecting")
    await waitUntil(() => host.getState().status === "connected")
    assert.equal(transports.length, 2)
    assert.deepEqual(selections, [undefined, undefined])
    transports[1]!.disconnect()
    await waitUntil(() => transports.length === 3 && host.getState().status === "connected")
    assert.ok(transports[1]!.closes > 0)
  } finally {
    await host.disconnect()
  }
})

test("USB auto-reconnect recovers from CLI disconnect", async () => {
  const transports: ReconnectTransport[] = []
  const host = new ConnectionHost(() => {
    const transport = new ReconnectTransport()
    transports.push(transport)
    return transport
  }, serialCandidates)

  try {
    host.startAutoReconnect(true)
    await waitUntil(() => host.getState().status === "connected")
    await host.enterCli("console")
    transports[0]!.disconnect()
    await waitUntil(() => transports.length === 2 && host.getState().status === "connected")
    assert.ok(transports[0]!.closes >= 2)
  } finally {
    await host.disconnect()
  }
})

test("USB loss while CLI waits for an RPC operation also triggers reconnect", async () => {
  const transports: ReconnectTransport[] = []
  const host = new ConnectionHost(() => {
    const transport = new ReconnectTransport()
    transports.push(transport)
    return transport
  }, serialCandidates)
  try {
    host.startAutoReconnect(true)
    await waitUntil(() => host.getState().status === "connected")
    transports[0]!.holdListing = true
    const listing = host.command("storage.list", { path: "/ext" })
    const listingFailed = assert.rejects(listing, /connection was lost/)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const entering = host.enterCli("console")
    const enteringFailed = assert.rejects(entering, /disconnected/)
    await new Promise((resolve) => setTimeout(resolve, 0))
    transports[0]!.disconnect()
    await Promise.all([listingFailed, enteringFailed])
    await waitUntil(() => transports.length === 2 && host.getState().status === "connected")
  } finally {
    await host.disconnect()
  }
})

test("manual disconnect pauses retries until re-enabled or explicitly connected", async () => {
  const transports: ReconnectTransport[] = []
  const host = new ConnectionHost(() => {
    const transport = new ReconnectTransport()
    transports.push(transport)
    return transport
  }, serialCandidates)
  try {
    host.startAutoReconnect(true)
    await waitUntil(() => host.getState().status === "connected")
    await host.disconnect()
    host.startAutoReconnect(true)
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    assert.equal(transports.length, 1)
    host.setAutoReconnect(false)
    host.setAutoReconnect(true)
    await waitUntil(() => host.getState().status === "connected")
    await host.disconnect()
    await host.connect("serial", 3)
    transports[2]!.disconnect()
    await waitUntil(() => transports.length === 4 && host.getState().status === "connected")
  } finally {
    await host.disconnect()
  }
})

test("disabling auto-reconnect cancels an in-flight attempt without publishing a connection", async () => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  const transport = new ReconnectTransport()
  transport.gate = gate
  const host = new ConnectionHost(() => transport, serialCandidates)
  const states: string[] = []
  host.onEvent((event) => {
    if (event.event === "connection-state") states.push((event.detail as { status: string }).status)
  })
  host.startAutoReconnect(true)
  await new Promise((resolve) => setTimeout(resolve, 20))
  host.setAutoReconnect(false)
  release()
  await waitUntil(() => transport.closes > 0)
  assert.equal(host.getState().status, "disconnected")
  assert.ok(!states.includes("connected"))
  await host.disconnect()
})

test("manual cancellation invalidates an in-flight connection", async () => {
  let release = () => {}
  const transport = new ReconnectTransport()
  transport.gate = new Promise<void>((resolve) => { release = resolve })
  const host = new ConnectionHost(() => transport)
  const connecting = host.connect("serial")
  const rejected = assert.rejects(connecting, /cancelled/)
  await waitUntil(() => host.getState().status === "connecting")
  const disconnecting = host.disconnect()
  release()
  await Promise.all([rejected, disconnecting])
  assert.equal(host.getState().status, "disconnected")
  assert.equal(transport.connected, false)
})

test("manual connection supersedes an in-flight automatic attempt", async () => {
  let release = () => {}
  const automatic = new ReconnectTransport()
  automatic.gate = new Promise<void>((resolve) => { release = resolve })
  const manual = new ReconnectTransport()
  const selections: Array<string | number | undefined> = []
  const host = new ConnectionHost((_kind, selected) => {
    selections.push(selected)
    return selections.length === 1 ? automatic : manual
  }, serialCandidates)
  try {
    host.startAutoReconnect(true)
    await waitUntil(() => selections.length === 1)
    const connecting = host.connect("serial", 3)
    release()
    await connecting
    assert.deepEqual(selections, [undefined, 3])
    assert.equal(automatic.connected, false)
    assert.equal(host.getState().status, "connected")
    assert.equal(manual.connected, true)
  } finally {
    await host.disconnect()
  }
})

test("changing auto-reconnect does not cancel a manual connection", async () => {
  let release = () => {}
  const transport = new ReconnectTransport()
  transport.gate = new Promise<void>((resolve) => { release = resolve })
  const host = new ConnectionHost(() => transport)
  host.startAutoReconnect(false)
  const connecting = host.connect("serial")
  await waitUntil(() => host.getState().status === "connecting")
  host.setAutoReconnect(true)
  host.setAutoReconnect(false)
  release()
  await connecting
  assert.equal(host.getState().status, "connected")
  await host.disconnect()
})

test("auto-reconnect does not replace a Bluetooth connection", async () => {
  const transport = new DeviceTransport("bluetooth")
  const host = new ConnectionHost(() => transport)
  await host.connect("bluetooth", "device")
  host.startAutoReconnect(true)
  host.setAutoReconnect(false)
  host.setAutoReconnect(true)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(host.getState().transport, "bluetooth")
  assert.equal(host.getState().status, "connected")
  assert.equal(transport.opens, 1)
  await host.disconnect()
})

test("reconnect tries remembered Bluetooth before USB and falls back after failure", async () => {
  const attempts: Array<[TransportKind, string | number | undefined]> = []
  const bluetooth = new ReconnectTransport("bluetooth")
  bluetooth.failOpenAt.add(1)
  const usb = new ReconnectTransport("serial")
  const host = new ConnectionHost((kind, selected) => {
    attempts.push([kind, selected])
    return kind === "bluetooth" ? bluetooth : usb
  }, async (ids, preferred) => {
    assert.deepEqual(ids, ["remembered"])
    assert.equal(preferred, "bluetooth")
    return [
      { kind: "bluetooth", selectedDevice: "remembered" },
      { kind: "serial", selectedDevice: 0 }
    ]
  })
  try {
    host.configureReconnect(true, false, "bluetooth", ["remembered"])
    await waitUntil(() => host.getState().status === "connected")
    assert.deepEqual(attempts, [["bluetooth", "remembered"], ["serial", 0]])
    assert.equal(host.getState().transport, "serial")
    assert.equal(bluetooth.connected, false)
  } finally {
    await host.disconnect()
  }
})

test("Bluetooth link loss reconnects a remembered device", async () => {
  const transports: ReconnectTransport[] = []
  const host = new ConnectionHost(() => {
    const transport = new ReconnectTransport("bluetooth")
    transports.push(transport)
    return transport
  }, async () => [{ kind: "bluetooth", selectedDevice: "remembered" }])
  try {
    host.configureReconnect(true, false, "bluetooth", ["remembered"])
    await waitUntil(() => host.getState().status === "connected")
    transports[0]!.disconnect()
    await waitUntil(() => transports.length === 2 && host.getState().status === "connected")
    assert.equal(host.getState().transport, "bluetooth")
  } finally {
    await host.disconnect()
  }
})

test("persisted reconnect pause and background disable suppress automatic attempts", async () => {
  let attempts = 0
  const host = new ConnectionHost(() => {
    attempts++
    return new ReconnectTransport()
  }, serialCandidates)
  try {
    host.configureReconnect(true, true, "serial", [])
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(attempts, 0)
    host.configureReconnect(false, false, "serial", [])
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(attempts, 0)
    host.configureReconnect(true, false, "serial", [])
    await waitUntil(() => host.getState().status === "connected")
    assert.equal(attempts, 1)
    host.configureReconnect(false, false, "serial", [])
    assert.equal(host.getState().status, "connected")
  } finally {
    await host.disconnect()
  }
})

test("heartbeat uses RPC ping and skips active device operations", async () => {
  const transport = new DeviceTransport("bluetooth")
  const host = new ConnectionHost(() => transport)
  const pings = (): number => transport.writes.filter((data) => decodeMain(data).content === "systemPingRequest").length
  try {
    await host.connect("bluetooth", "device")
    const initial = pings()
    await host.heartbeat()
    assert.equal(pings(), initial + 1)
    transport.holdListing = true
    const listing = host.command("storage.list", { path: "/ext" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await host.heartbeat()
    assert.equal(pings(), initial + 1)
    transport.finishListing()
    await listing
    host.beginActivity("firmware")
    await host.heartbeat()
    assert.equal(pings(), initial + 1)
    host.endActivity("firmware")
  } finally {
    await host.disconnect()
  }
})

import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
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
import {
  DeviceApi,
  flattenProperties,
  formatProperties,
  normalizeFirmwareTarget,
  normalizePath,
  parentPath
} from "../src/core/device-api"
import { decodeMain, encodeMain } from "../src/core/protobuf-codec"
import { RpcClient } from "../src/core/rpc-client"
import { SerialTransport } from "../src/core/serial-transport"
import { BluetoothTransport } from "../src/core/bluetooth-transport"
import { MemoryTransport } from "../src/core/transport"

test("serial reconnect selects the first authorized matching USB port", async () => {
  class Port extends EventTarget {
    readonly readable = new ReadableStream<Uint8Array>()
    readonly writable = new WritableStream<Uint8Array>()
    opens = 0

    constructor(private readonly usbVendorId: number) {
      super()
    }

    getInfo() {
      return { usbVendorId: this.usbVendorId, usbProductId: 0x5740 }
    }

    async open(): Promise<void> {
      this.opens++
    }

    async close(): Promise<void> {}
  }
  const unrelated = new Port(1)
  const first = new Port(0x0483)
  const second = new Port(0x0483)
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serial: { getPorts: async () => [unrelated, first, second] } }
  })
  const transport = new SerialTransport()
  try {
    await transport.open()
    assert.deepEqual([unrelated.opens, first.opens, second.opens], [0, 1, 0])
    await transport.close()
    await assert.rejects(new SerialTransport(2).open(), /No authorized Flipper serial port/)
    assert.deepEqual([unrelated.opens, first.opens, second.opens], [0, 1, 0])
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor)
    else Reflect.deleteProperty(globalThis, "navigator")
  }
})

test("Bluetooth reconnect does not substitute an unrelated authorized device", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator")
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { bluetooth: { getDevices: async () => [{ id: "other" }] } }
  })
  try {
    await assert.rejects(new BluetoothTransport("missing").open(), /No authorized Flipper Bluetooth device/)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor)
    else Reflect.deleteProperty(globalThis, "navigator")
  }
})

async function waitForWrites(transport: MemoryTransport, count: number): Promise<void> {
  for (let attempt = 0; attempt < 20 && transport.sent.length < count; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.equal(transport.sent.length, count)
}

test("normalizes untrusted Flipper paths", () => {
  assert.equal(normalizePath("/ext/nfc/../subghz/file.sub"), "/ext/subghz/file.sub")
  assert.equal(normalizePath("ext//nfc"), "/ext/nfc")
  assert.equal(parentPath("/ext/nfc/file.nfc"), "/ext/nfc")
  assert.equal(parentPath("/ext"), "/")
  assert.equal(normalizeFirmwareTarget("7"), "f7")
  assert.equal(normalizeFirmwareTarget("f7"), "f7")
})

test("formats current dotted Flipper properties like Flipper Lab", () => {
  const nested = formatProperties(
    [
      { key: "hardware.name", value: "Pterodactyl" },
      { key: "firmware.version", value: "1.2.3" },
      { key: "firmware.commit.hash", value: "abc123" },
      { key: "firmware.branch.name", value: "release" },
      { key: "", value: "ignored terminal chunk" },
      {},
      null
    ],
    "."
  )
  assert.deepEqual(nested, {
    hardware: { name: "Pterodactyl" },
    firmware: {
      version: "1.2.3",
      commit: { hash: "abc123" },
      branch: { name: "release" }
    }
  })
  assert.deepEqual(flattenProperties(nested), {
    hardware_name: "Pterodactyl",
    firmware_version: "1.2.3",
    firmware_commit_hash: "abc123",
    firmware_branch_name: "release"
  })
})

test("formats legacy underscore device info and repeated continuations", () => {
  const nested = formatProperties(
    [
      { key: "hardware_name", value: "Flipper Legacy" },
      { key: "firmware_api_major", value: 7 },
      { key: "firmware_api_minor", value: 3 },
      { key: undefined, value: "ignored" }
    ],
    "_"
  )
  assert.deepEqual(flattenProperties(nested), {
    hardware_name: "Flipper Legacy",
    firmware_api_major: "7",
    firmware_api_minor: "3"
  })
})

test("encodes and decodes delimited Main messages", () => {
  const bytes = encodeMain({
    commandId: 12,
    hasNext: false,
    systemPingResponse: {}
  })
  const decoded = decodeMain(bytes)
  assert.equal(decoded.commandId, 12)
  assert.equal(decoded.content, "systemPingResponse")
})

test("RPC client starts a session and correlates responses", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  const starting = rpc.start(1_000)
  assert.equal(
    new TextDecoder().decode(transport.sent[0]),
    "start_rpc_session\r"
  )
  assert.equal(transport.sent.length, 1)
  transport.receive(
    new TextEncoder().encode(
      "\u001b[38;2;255;130;0m _.-------.._ -, .-\"```\"--..,,_/ /`-, -, \\\n" +
        "Flipper Zero CLI ready\r\n" +
        ">: start_rpc_session\r"
    )
  )
  assert.equal(transport.sent.length, 1)
  transport.receive(new TextEncoder().encode("\n"))
  await waitForWrites(transport, 2)
  assert.equal(transport.sent.length, 2)
  const request = decodeMain(transport.sent[1]!)
  transport.receive(
    encodeMain({
      commandId: request.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemPingResponse: {}
    })
  )
  await starting

  const listing = rpc.request("storageListRequest", { path: "/ext" })
  await waitForWrites(transport, 3)
  const listRequest = decodeMain(transport.sent[2]!)
  transport.receive(
    encodeMain({
      commandId: listRequest.commandId,
      commandStatus: "OK",
      hasNext: true,
      storageListResponse: {
        file: [{ type: "DIR", name: "nfc", size: 0 }]
      }
    })
  )
  transport.receive(
    encodeMain({
      commandId: listRequest.commandId,
      commandStatus: "OK",
      hasNext: false,
      storageListResponse: {
        file: [{ type: "FILE", name: "capture.sub", size: 42 }]
      }
    })
  )
  const result = (await listing) as Array<{
    file: Array<{ type: string; name: string; size: number }>
  }>
  assert.deepEqual(
    result.map((chunk) => chunk.file.map(({ type, name, size }) => ({ type, name, size }))),
    [
      [{ type: "DIR", name: "nfc", size: 0 }],
      [{ type: "FILE", name: "capture.sub", size: 42 }]
    ]
  )
  await rpc.close()
})

test("RPC client recognizes a fragmented handshake after arbitrary banner output", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  const starting = rpc.start(1_000)
  assert.equal(transport.sent.length, 1)

  transport.receive(new TextEncoder().encode("x".repeat(512)))
  transport.receive(new TextEncoder().encode("\u001b[0m\n>: start_rpc_"))
  assert.equal(transport.sent.length, 1)
  transport.receive(new TextEncoder().encode("session\r"))
  assert.equal(transport.sent.length, 1)
  transport.receive(new TextEncoder().encode("\n"))
  await waitForWrites(transport, 2)

  const ping = decodeMain(transport.sent[1]!)
  transport.receive(
    encodeMain({
      commandId: ping.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemPingResponse: {}
    })
  )
  await starting
  await rpc.close()
})

test("RPC client times out when the serial handshake is never acknowledged", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  transport.receive(
    new TextEncoder().encode("\u001b[38;2;255;130;0mFlipper CLI banner\r\n")
  )
  await assert.rejects(rpc.start(20), /did not acknowledge start_rpc_session/)
  assert.equal(transport.sent.length, 1)
  await rpc.close()
})

test("RPC client surfaces command status errors", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  const starting = rpc.start(1_000)
  transport.receive(new TextEncoder().encode("start_rpc_session\r\n"))
  await waitForWrites(transport, 2)
  const ping = decodeMain(transport.sent[1]!)
  transport.receive(
    encodeMain({
      commandId: ping.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemPingResponse: {}
    })
  )
  await starting
  const request = rpc.request("storageStatRequest", { path: "/missing" }, 1000)
  await waitForWrites(transport, 3)
  const sent = decodeMain(transport.sent[2]!)
  transport.receive(
    encodeMain({
      commandId: sent.commandId,
      commandStatus: "ERROR_STORAGE_NOT_EXIST",
      hasNext: false,
      empty: {}
    })
  )
  await assert.rejects(request, /ERROR_STORAGE_NOT_EXIST/)
  await rpc.close()
})

test("RPC client serializes ordinary commands", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  const starting = rpc.start(1_000)
  transport.receive(new TextEncoder().encode("start_rpc_session\r\n"))
  await waitForWrites(transport, 2)
  const ping = decodeMain(transport.sent[1]!)
  transport.receive(
    encodeMain({
      commandId: ping.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemPingResponse: {}
    })
  )
  await starting

  const first = rpc.request("storageStatRequest", { path: "/ext/a" })
  const second = rpc.request("storageStatRequest", { path: "/ext/b" })
  await waitForWrites(transport, 3)
  assert.equal(transport.sent.length, 3)
  const firstRequest = decodeMain(transport.sent[2]!)
  transport.receive(
    encodeMain({
      commandId: firstRequest.commandId,
      commandStatus: "OK",
      hasNext: false,
      storageStatResponse: { file: { name: "a", type: "FILE" } }
    })
  )
  await first
  await waitForWrites(transport, 4)
  const secondRequest = decodeMain(transport.sent[3]!)
  transport.receive(
    encodeMain({
      commandId: secondRequest.commandId,
      commandStatus: "OK",
      hasNext: false,
      storageStatResponse: { file: { name: "b", type: "FILE" } }
    })
  )
  await second
  await rpc.close()
})

test("RPC client preserves property continuations before a terminal empty response", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  const starting = rpc.start(1_000)
  transport.receive(new TextEncoder().encode("start_rpc_session\r\n"))
  await waitForWrites(transport, 2)
  const ping = decodeMain(transport.sent[1]!)
  transport.receive(
    encodeMain({
      commandId: ping.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemPingResponse: {}
    })
  )
  await starting

  const properties = rpc.request("propertyGetRequest", { key: "devinfo" })
  await waitForWrites(transport, 3)
  const request = decodeMain(transport.sent[2]!)
  transport.receive(
    encodeMain({
      commandId: request.commandId,
      commandStatus: "OK",
      hasNext: true,
      propertyGetResponse: {
        key: "hardware.name",
        value: "Pterodactyl"
      }
    })
  )
  transport.receive(
    encodeMain({
      commandId: request.commandId,
      commandStatus: "OK",
      hasNext: false,
      empty: {}
    })
  )
  const result = (await properties) as Array<Record<string, unknown>>
  assert.equal(result[0]?.key, "hardware.name")
  assert.equal(result[0]?.value, "Pterodactyl")
  assert.deepEqual(result[1], {})
  const formatted = formatProperties(result, ".")
  assert.equal(flattenProperties(formatted).hardware_name, "Pterodactyl")
  await rpc.close()
})

test("firmware update preserves symbolic protobuf result codes", async () => {
  const transport = new MemoryTransport()
  await transport.open()
  const rpc = new RpcClient(transport)
  const starting = rpc.start(1_000)
  transport.receive(new TextEncoder().encode("start_rpc_session\r\n"))
  await waitForWrites(transport, 2)
  const ping = decodeMain(transport.sent[1]!)
  transport.receive(
    encodeMain({
      commandId: ping.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemPingResponse: {}
    })
  )
  await starting

  const updating = new DeviceApi(rpc).update("/ext/update.fuf")
  await waitForWrites(transport, 3)
  const request = decodeMain(transport.sent[2]!)
  transport.receive(
    encodeMain({
      commandId: request.commandId,
      commandStatus: "OK",
      hasNext: false,
      systemUpdateResponse: { code: "OK" }
    })
  )
  assert.equal(await updating, "OK")
  await rpc.close()
})

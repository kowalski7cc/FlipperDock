import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
import { infraredCatalogFile, infraredCatalogList, saveInfrared, sendInfrared } from "../src/features/infrared"
import { parseInfraredDocument, serializeInfraredDocument } from "../src/tools/infrared"
import type { FlipperBridge } from "../src/ui/bridge"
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

const sample = `Filetype: IR signals file
Version: 1
# attribution
#
name: Power
type: raw
frequency: 38000
duty_cycle: 0.330000
data: 100 200
custom: preserved
#
name: Volume
type: parsed
protocol: NEC
address: 00 00 00 00
command: 01 00 00 00
`

test("editing preserves raw fields, unknown fields, and attribution", () => {
  const document = parseInfraredDocument(sample)
  const first = document.signals[0]!
  const second = document.signals[1]!
  const text = serializeInfraredDocument({ ...document, signals: [second, { ...first, name: "Power $&" }] })
  assert.match(text, /# attribution/)
  assert.match(text, /duty_cycle: 0\.330000/)
  assert.match(text, /custom: preserved/)
  assert.deepEqual(parseInfraredDocument(text).signals.map((signal) => signal.name), ["Volume", "Power $&"])
  assert.throws(() => parseInfraredDocument("not an infrared file"))
  assert.throws(() => parseInfraredDocument("Filetype: IR signals file\nVersion: 1\n"))
})

test("catalog uses official endpoints and rejects invalid responses", async () => {
  const original = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = async (input) => {
    urls.push(String(input))
    if (urls.length === 1) return Response.json({ brands: [{ id: 8, name: "Sony" }] })
    if (urls.length === 2) return Response.json({ content: sample })
    return Response.json({ brands: [{ id: "invalid", name: "Sony" }] })
  }
  try {
    assert.deepEqual(await infraredCatalogList("brands", 4), [{ id: 8, name: "Sony" }])
    assert.equal(await infraredCatalogFile(3), sample)
    await assert.rejects(infraredCatalogList("brands", 4), /Invalid infrared catalog entry/)
    assert.deepEqual(urls.slice(0, 2), [
      "https://infrared.flipperzero.one/brands?category_id=4",
      "https://infrared.flipperzero.one/key?ifr_file_id=3"
    ])
  } finally { globalThis.fetch = original }
})

function fakeBridge(existing: boolean): { bridge: Pick<FlipperBridge, "call">; calls: Array<{ method: string; params: Record<string, unknown> }> } {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const bridge = {
    async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push({ method, params })
      if (method === "storage.stat" && !existing) throw new Error("ERROR_STORAGE_NOT_EXIST")
      return true as T
    }
  }
  return { bridge, calls }
}

test("saving requires confirmation before replacing a device file", async () => {
  const { bridge, calls } = fakeBridge(true)
  assert.equal(await saveInfrared(bridge, "TV", sample, () => false), false)
  assert.equal(calls.some((call) => call.method === "storage.write"), false)
})

test("sending loads a temporary remote, presses the selected button, and cleans up", async () => {
  const { bridge, calls } = fakeBridge(false)
  await sendInfrared(bridge, { name: "Flipper", transport: "serial", protobufVersion: { major: 0, minor: 25 } }, sample, 1, "Volume")
  assert.deepEqual(calls.map((call) => call.method), ["storage.mkdir", "storage.stat", "storage.write", "app.start", "app.load", "app.pressRelease", "app.exit", "storage.delete"])
  const path = calls.find((call) => call.method === "storage.write")?.params.path
  assert.match(String(path), /^\/ext\/infrared\/\.flipperdock-.+\.ir$/)
  assert.equal(calls.find((call) => call.method === "app.load")?.params.path, path)
  assert.equal(calls.find((call) => call.method === "storage.delete")?.params.path, path)
  assert.deepEqual(calls.find((call) => call.method === "app.pressRelease")?.params, { index: 1 })
})

test("legacy RPC sends by name and releases the button", async () => {
  const { bridge, calls } = fakeBridge(false)
  await sendInfrared(bridge, { name: "Flipper", transport: "serial", protobufVersion: { major: 0, minor: 20 } }, sample, 1, "Volume")
  assert.deepEqual(calls.find((call) => call.method === "app.press")?.params, { args: "Volume" })
  assert.ok(calls.some((call) => call.method === "app.release"))
})

test("send failure closes the app and reports cleanup failures", async () => {
  const calls: string[] = []
  const bridge = {
    async call<T>(method: string): Promise<T> {
      calls.push(method)
      if (method === "storage.stat") throw new Error("ERROR_STORAGE_NOT_EXIST")
      if (method === "app.load") throw new Error("load failed")
      if (method === "storage.delete") throw new Error("delete failed")
      return true as T
    }
  }
  await assert.rejects(
    sendInfrared(bridge, { name: "Flipper", transport: "serial", protobufVersion: { major: 0, minor: 25 } }, sample, 0, "Power"),
    /load failed; Could not remove .*delete failed/
  )
  assert.deepEqual(calls.slice(-2), ["app.exit", "storage.delete"])
})

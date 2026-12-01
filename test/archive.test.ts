import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { mifareLayout, parseKey, replaceNfcBlock } from "../src/features/keys/fff"
import { parseIrui } from "../src/features/keys/irui"
import { classifyPath } from "../src/features/keys/key-types"
import { shareKeyFile } from "../src/features/keys/share"
import { MemoryKeyStore, newRecord, renameKey, setFavorite, softDelete, updateContent } from "../src/features/keys/store"
import { syncArchive, type ArchiveBridge } from "../src/features/keys/sync"

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")

test("sharing a key uses the native share sheet when available", async () => {
  const file = new File(["signal"], "TV.ir", { type: "text/plain" })
  let shared: ShareData | undefined
  const result = await shareKeyFile(file, "TV", () => assert.fail("unexpected download"), {
    canShare: (data) => data?.files?.[0] === file,
    share: async (data) => { shared = data }
  })
  assert.equal(result, "shared")
  assert.deepEqual(shared, { files: [file], title: "TV" })
})

test("sharing falls back to download when file sharing is unavailable", async () => {
  const file = new File(["signal"], "TV.ir", { type: "text/plain" })
  let downloaded: { blob: Blob; name: string } | undefined
  const result = await shareKeyFile(file, "TV", (blob, name) => { downloaded = { blob, name } }, {
    canShare: () => false,
    share: async () => assert.fail("unexpected share")
  })
  assert.equal(result, "downloaded")
  assert.equal(downloaded?.name, "TV.ir")
  assert.equal(await downloaded?.blob.text(), "signal")
})

test("native sharing failures are propagated instead of silently discarded", async () => {
  const file = new File(["signal"], "TV.ir")
  const error = new DOMException("No share target", "AbortError")
  await assert.rejects(shareKeyFile(file, "TV", () => assert.fail("unexpected download"), {
    canShare: () => true,
    share: async () => { throw error }
  }), error)
})

test("sharing falls back to download when the browser denies share permission", async () => {
  const file = new File(["signal"], "TV.ir")
  let downloaded = ""
  const result = await shareKeyFile(file, "TV", (_blob, name) => { downloaded = name }, {
    canShare: () => true,
    share: async () => { throw new DOMException("Permission denied", "NotAllowedError") }
  })
  assert.equal(result, "downloaded")
  assert.equal(downloaded, "TV.ir")
})

test("classifies key and companion files", () => {
  assert.equal(classifyPath("infrared/TV.ir")?.kind, "key")
  assert.equal(classifyPath("infrared/TV.irui")?.kind, "extra")
  assert.equal(classifyPath("nfc/Card.shd")?.kind, "extra")
  assert.equal(classifyPath("subghz/.hidden.sub"), undefined)
  assert.equal(classifyPath("apps/foo.sub"), undefined)
})

test("parses key fields per type", () => {
  const sub = parseKey("subghz", "Frequency: 433920000\nProtocol: RAW\nRAW_Data: 100 -200 300\nRAW_Data: -400")
  assert.equal(sub.fields.find((f) => f.label === "Frequency")?.value, "433.92 MHz")
  assert.equal(sub.totalTimeMs, 1)
  assert.deepEqual(parseKey("infrared", fixture("Xbox.ir")).signals.slice(0, 2), ["Xbox", "Square"])
  assert.equal(parseKey("rfid", "Key type: EM4100\nData: 01 02").fields[1]?.value, "01 02")
})

test("lays out mifare sectors and edits blocks", () => {
  const text = ["Block 0: 00 11", "Block 1: 22 33", "Block 2: 44 55", "Block 3: 66 77", "Block 4: 88 99"].join("\n")
  const layout = mifareLayout(parseKey("nfc", text).nfc!.blocks)
  assert.equal(layout.length, 2)
  assert.equal(layout[0]!.blocks[3]!.trailer, true)
  assert.match(replaceNfcBlock(text, 1, "AA BB"), /Block 1: AA BB/)
})

test("parses the Xbox irui remote", () => {
  const [page] = parseIrui(fixture("Xbox.irui")).pages
  assert.ok(page)
  const dpad = page.buttons.find((b) => b.kind === "dpad")
  assert.ok(dpad && dpad.kind === "dpad")
  assert.equal(dpad.ok, "Enter")
  assert.equal(dpad.position.width, 3)
  assert.equal(page.buttons.filter((b) => b.kind === "image").every((b) => b.kind === "image" && b.src.startsWith("data:image/png")), true)
  assert.ok(page.buttons.some((b) => b.kind === "rocker" && b.role === "volume"))
})

test("gives a navigation pad without a container size a 3x3 cell", () => {
  const [page] = parseIrui(fixture("Rokutv.irui")).pages
  const pad = page?.buttons.find((b) => b.kind === "navigation")
  assert.ok(pad)
  assert.deepEqual([pad.position.x, pad.position.width, pad.position.height], [1, 3, 3])
})

class FakeDevice implements ArchiveBridge {
  files = new Map<string, string>()
  md5(path: string): string {
    const text = this.files.get(path) ?? ""
    let hash = 0
    for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
    return String(hash)
  }
  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const path = String(params.path ?? "")
    switch (method) {
      case "storage.list": {
        const prefix = `${path}/`
        const children = new Map<string, "file" | "directory">()
        for (const file of this.files.keys()) {
          if (!file.startsWith(prefix)) continue
          const rest = file.slice(prefix.length)
          children.set(rest.split("/")[0]!, rest.includes("/") ? "directory" : "file")
        }
        if (!children.size) throw new Error("ERROR_STORAGE_NOT_EXIST")
        return [...children].map(([name, type]) => ({ name, type, path: `${prefix}${name}`, md5sum: type === "file" ? this.md5(`${prefix}${name}`) : undefined })) as T
      }
      case "storage.read":
        if (!this.files.has(path)) throw new Error("ERROR_STORAGE_NOT_EXIST")
        return Array.from(new TextEncoder().encode(this.files.get(path))) as T
      case "storage.write":
        this.files.set(path, new TextDecoder().decode(Uint8Array.from(params.data as number[])))
        return true as T
      case "storage.delete":
        this.files.delete(path)
        return true as T
      default:
        return true as T
    }
  }
}

test("sync downloads, uploads, deletes and merges favorites", async () => {
  const device = new FakeDevice()
  device.files.set("/ext/subghz/Gate.sub", "Protocol: Princeton")
  device.files.set("/ext/infrared/TV.ir", "name: Power")
  device.files.set("/ext/infrared/TV.irui", "{}")
  device.files.set("/ext/favorites.txt", "/ext/subghz/Gate.sub\n")
  const store = new MemoryKeyStore()

  let result = await syncArchive(device, store)
  assert.equal(result.downloaded, 2)
  const tv = await store.get("infrared/TV.ir")
  assert.deepEqual(tv?.extras, { irui: "{}" })
  assert.equal((await store.get("subghz/Gate.sub"))?.favorite, true)

  await store.put(newRecord("nfc/Card.nfc", "UID: 01"))
  await updateContent(store, "subghz/Gate.sub", "Protocol: Changed")
  await setFavorite(store, "infrared/TV.ir", true)
  await softDelete(store, "subghz/Gate.sub")
  result = await syncArchive(device, store)
  assert.equal(result.uploaded, 1)
  assert.equal(device.files.has("/ext/subghz/Gate.sub"), false)
  assert.equal(device.files.get("/ext/nfc/Card.nfc"), "UID: 01")
  assert.equal(device.files.get("/ext/favorites.txt"), "/ext/infrared/TV.ir\n")
  assert.equal((await store.get("subghz/Gate.sub"))?.deleted, true)

  device.files.set("/ext/infrared/TV.ir", "name: Power\nname: Mute")
  await updateContent(store, "infrared/TV.ir", "name: Local")
  result = await syncArchive(device, store)
  assert.equal(result.conflicts, 1)
  assert.equal((await store.get("infrared/TV.ir"))?.content, "name: Power\nname: Mute")
  assert.equal((await store.get("infrared/TV_local.ir"))?.content, "name: Local")

  device.files.delete("/ext/nfc/Card.nfc")
  result = await syncArchive(device, store)
  assert.equal(result.removedLocally, 1)
  assert.equal(await store.get("nfc/Card.nfc"), undefined)
})

test("renaming moves the key and removes the old file on sync", async () => {
  const device = new FakeDevice()
  device.files.set("/ext/subghz/Old.sub", "Protocol: A")
  const store = new MemoryKeyStore()
  await syncArchive(device, store)
  await renameKey(store, "subghz/Old.sub", "New")
  await syncArchive(device, store)
  assert.deepEqual([...device.files.keys()], ["/ext/subghz/New.sub"])
  assert.equal(await store.get("subghz/Old.sub"), undefined)
})

import { openRemote, startEmulation } from "../src/features/keys/emulate"

function recorder(): { bridge: ArchiveBridge; calls: Array<{ method: string; params: Record<string, unknown> }> } {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  return { calls, bridge: { async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> { calls.push({ method, params }); return true as T } } }
}

test("NFC emulation loads the key and stays active until stopped", async () => {
  const { bridge, calls } = recorder()
  const handle = await startEmulation(bridge, newRecord("nfc/Card.nfc", "UID: 01"), true)
  assert.deepEqual(calls.map((c) => c.method), ["app.start", "app.load"])
  assert.equal(calls[1]!.params.path, "/ext/nfc/Card.nfc")
  await handle.stop()
  assert.equal(calls.at(-1)!.method, "app.exit")
})

test("unsynced keys are staged as a temporary file and removed afterwards", async () => {
  const { bridge, calls } = recorder()
  const session = await openRemote(bridge, { name: "F", transport: "serial", protobufVersion: { major: 0, minor: 25 } }, newRecord("infrared/TV.ir", "name: A"), false)
  await session.press(2, "A")
  await session.close()
  assert.deepEqual(calls.map((c) => c.method), ["storage.write", "app.start", "app.load", "app.pressRelease", "app.exit", "storage.delete"])
  assert.match(String(calls[0]!.params.path), /^\/ext\/infrared\/\.flipperdock-.+\.ir$/)
  assert.deepEqual(calls[3]!.params, { index: 2 })
})

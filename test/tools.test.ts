import assert from "node:assert/strict"
import test from "node:test"
import { gzipSync } from "node:zlib"
import { unpackGzipTar } from "../src/features/archive"
import { compatibleFirmwareVersions, firmwareChannelStatus, firmwareStatus, getFirmwareChannels, type FirmwareChannel } from "../src/features/firmware"
import { FlipperBridge } from "../src/ui/bridge"
import { parseInfraredFile, serializeInfraredFile } from "../src/tools/infrared"
import { parseMfkeyLog, parseNfcText, validateNfcDump } from "../src/tools/nfc"
import { parsePulseFile } from "../src/tools/pulse"
import { getEnglishMessage, withEnglishMessages } from "./i18n-mock"

test("host permissions are requested only when access is not already granted", async () => {
  const chromeDescriptor = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  let granted = true
  let requestGranted = true
  let requests = 0
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: { onMessage: { addListener: () => undefined } },
      i18n: { getMessage: getEnglishMessage },
      permissions: {
        contains: async () => granted,
        request: async () => {
          requests++
          return requestGranted
        }
      }
    }
  })
  try {
    const bridge = new FlipperBridge()
    await bridge.requireHostPermission("https://catalog.flipperzero.one/*")
    assert.equal(requests, 0)

    granted = false
    await bridge.requireHostPermission("https://catalog.flipperzero.one/*")
    assert.equal(requests, 1)

    requestGranted = false
    await assert.rejects(
      bridge.requireHostPermission("https://catalog.flipperzero.one/*"),
      /Access to https:\/\/catalog\.flipperzero\.one\/\* is required/
    )
    assert.equal(requests, 2)
  } finally {
    if (chromeDescriptor) Object.defineProperty(globalThis, "chrome", chromeDescriptor)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("firmware channels select only explicitly requested compatible releases", () => {
  const channels: FirmwareChannel[] = [
    { id: "development", title: "Development", description: "", versions: [
      { version: "2.0.0", timestamp: 0, files: [{ type: "update_tgz", target: "f7", url: "dev" }] }
    ] },
    { id: "release", title: "Release", description: "", versions: [
      { version: "1.5.0", timestamp: 0, files: [{ type: "update_tgz", target: "f7", url: "stable" }] },
      { version: "1.4.0", timestamp: 0, files: [{ type: "update_tgz", target: "other", url: "other" }] }
    ] }
  ]
  assert.deepEqual(compatibleFirmwareVersions(channels, "release", "f7").map((item) => item.version), ["1.5.0"])
  assert.deepEqual(compatibleFirmwareVersions(channels, "release-candidate", "f7"), [])
  assert.deepEqual(compatibleFirmwareVersions(channels, "release", undefined), [])
  assert.deepEqual(compatibleFirmwareVersions(channels, "other", "f7"), [])
  assert.equal(firmwareStatus("1.9.0", "1.10.0"), "updateAvailable")
  assert.equal(firmwareStatus("1.10.0", "1.10.0"), "upToDate")
  assert.equal(firmwareStatus("1.10.0-rc1", "1.10.0"), "unknown")
})

test("firmware status recognizes release version tags while keeping unknown builds uncertain", () => {
  assert.equal(firmwareChannelStatus({ version: "1.5.1", branch: "1.5.1" }, "1.5.1", "release"),
    "upToDate")
  assert.equal(firmwareChannelStatus({ version: "1.5.1", branch: "v1.5.1" }, "1.5.2", "release"),
    "updateAvailable")
  assert.equal(firmwareChannelStatus({ version: "1.5.1", branch: "dev" }, "1.5.1", "release"),
    "unknown")
  assert.equal(firmwareChannelStatus({ version: "1.5.1", branch: "1.5.1" }, "1.5.1", "development"),
    "unknown")
  assert.equal(firmwareChannelStatus({ version: "1.5.1" }, "1.5.1", "release"),
    "unknown")
})

test("automatic firmware checks never request permission or fetch without a grant", async () => {
  const chromeDescriptor = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const originalFetch = globalThis.fetch
  let requests = 0
  let fetches = 0
  let granted = false
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { permissions: { contains: async () => granted }, i18n: { getMessage: getEnglishMessage } }
  })
  globalThis.fetch = async () => {
    fetches++
    return new Response(JSON.stringify({ channels: [] }), { status: 200 })
  }
  const bridge = {
    requireHostPermission: async () => { requests++ }
  } as unknown as FlipperBridge
  try {
    await assert.rejects(getFirmwareChannels(bridge, false), /Permission/)
    assert.equal(fetches, 0)
    assert.equal(requests, 0)
    granted = true
    assert.deepEqual(await getFirmwareChannels(bridge, false), [])
    assert.equal(fetches, 1)
    assert.equal(requests, 0)
  } finally {
    globalThis.fetch = originalFetch
    if (chromeDescriptor) Object.defineProperty(globalThis, "chrome", chromeDescriptor)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("parses Flipper mfkey logs into mfkey arguments", () => {
  const entries = parseMfkeyLog(
    "Sec 1 key A cuid 11223344 nonce 55667788 nt 99 ar AA nr BB at CC\n"
  )
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0]?.args, [
    "11223344",
    "55667788",
    "99",
    "AA",
    "BB",
    "CC"
  ])
  const realistic = parseMfkeyLog(
    "Sector 0 key A cuid 2a234f80 nt0 240bd022 nr0 ad2e1687 ar0 57e6f7e4 nt1 18a4bd3e nr1 accc1a23 ar1 6f10e401"
  )
  assert.deepEqual(realistic[0]?.args, [
    "2a234f80", "240bd022", "ad2e1687", "57e6f7e4", "18a4bd3e", "accc1a23", "6f10e401"
  ])
})

test("validates essential NFC text dump fields", () => {
  const dump =
    "Filetype: Flipper NFC device\nVersion: 4\nDevice type: MIFARE Classic\nUID: 12 34 56 78\nBlock 0: AA BB CC DD\n"
  assert.deepEqual(validateNfcDump(dump), [])
  assert.deepEqual(parseNfcText(dump).get("UID"), ["12 34 56 78"])
  withEnglishMessages(() => {
    assert.match(validateNfcDump("Filetype: invalid\n").join(" "), /Localized filetype/)
    assert.deepEqual(validateNfcDump("Filetype: invalid\nBlock 2: ZZ"), [
      "Localized filetype",
      "The dump has no UID.",
      "Block 2 contains invalid hex."
    ])
  }, { nfcInvalidFiletype: "Localized filetype" })
})

test("parses and serializes infrared buttons", () => {
  const text =
    "Filetype: IR signals file\nVersion: 1\n#\nname: Power\ntype: parsed\nprotocol: NEC\naddress: 04 00 00 00\ncommand: 08 00 00 00\n"
  const signals = parseInfraredFile(text)
  assert.equal(signals.length, 1)
  assert.equal(signals[0]?.name, "Power")
  assert.match(serializeInfraredFile(signals, "TV"), /name: Power/)
})

test("parses signed Sub-GHz pulse durations", () => {
  const capture = parsePulseFile(
    "Filetype: Flipper SubGhz RAW File\nFrequency: 433920000\nRAW_Data: 400 -220 600 -120\n"
  )
  assert.equal(capture.count, 4)
  assert.equal(capture.frequency, 433920000)
  assert.deepEqual(capture.raw.at(-1), { time: 1220, duration: -120 })
  withEnglishMessages(() => assert.throws(() => parsePulseFile("Filetype: empty"), /RAW_Data/))
})

test("rejects firmware archives with path traversal", async () => {
  const chromeDescriptor = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: { i18n: { getMessage: getEnglishMessage } } })
  const tar = new Uint8Array(1024)
  new TextEncoder().encodeInto("../evil.sh", tar.subarray(0, 100))
  new TextEncoder().encodeInto("00000000000", tar.subarray(124, 136))
  tar[156] = "0".charCodeAt(0)
  const gzip = gzipSync(tar)
  const compressed = gzip.buffer.slice(
    gzip.byteOffset,
    gzip.byteOffset + gzip.byteLength
  ) as ArrayBuffer
  try {
    await assert.rejects(() => unpackGzipTar(compressed), /Unsafe path/)
  } finally {
    if (chromeDescriptor) Object.defineProperty(globalThis, "chrome", chromeDescriptor)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

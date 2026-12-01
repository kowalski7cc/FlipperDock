import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { localizeDocument, message } from "../src/shared/i18n"
import { newRecord } from "../src/features/keys/store"
import { keySummary } from "../src/ui/archive/key-card"
import { withEnglishMessages } from "./i18n-mock"

test("localized messages forward substitutions and reject missing keys", () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      i18n: {
        getMessage: (key: string, substitutions?: string | string[]) =>
          key === "menuMounted" ? `Localized: ${substitutions}` : ""
      }
    }
  })

  try {
    assert.equal(message("menuMounted", "Disk"), "Localized: Disk")
    assert.throws(() => message("missingKey"), /Missing localization message: missingKey/)
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("English messages are used when Chrome localization is unavailable or fails", () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  const originalWarn = console.warn
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: undefined })

  try {
    assert.equal(message("navOverview"), "Overview")
    assert.equal(message("fileDelete", "capture.sub"), "Delete capture.sub")

    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: { i18n: { getMessage: () => { throw new Error("localization unavailable") } } }
    })
    console.warn = () => {}
    assert.equal(message("filesReadFailed", "/ext/file.txt"), "Unable to read /ext/file.txt")
  } finally {
    console.warn = originalWarn
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("literal message lookups exist in the default locale", () => {
  const catalog = JSON.parse(readFileSync(new URL("../_locales/en/messages.json", import.meta.url), "utf8")) as Record<string, { message: string }>
  const scan = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) scan(path)
      else if (/\.tsx?$/.test(entry.name)) {
        const source = readFileSync(path, "utf8")
        for (const match of source.matchAll(/\b(?:i18nText|message|localizedMessage)\("([A-Za-z0-9_]+)"/g)) {
          assert.ok(catalog[match[1]!]?.message, `Missing message ${match[1]} in ${path}`)
        }
      }
    }
  }
  scan(fileURLToPath(new URL("../src", import.meta.url)))
})

test("locale metadata describes the selected translation, including direction", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document")
  const documentElement = { lang: "", dir: "" }
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement } })
  try {
    withEnglishMessages(() => localizeDocument(), { documentLanguage: "ar", documentDirection: "rtl" })
    assert.deepEqual(documentElement, { lang: "ar", dir: "rtl" })
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original)
    else Reflect.deleteProperty(globalThis, "document")
  }
})

test("archive button summaries select singular or plural and substitute the count", () => {
  const empty = newRecord("infrared/remote.ir", "")
  const one = newRecord("infrared/remote.ir", "name: Power\n")
  const two = newRecord("infrared/remote.ir", "name: Power\nname: Volume\n")
  withEnglishMessages(() => {
    assert.equal(keySummary(empty), "plural 0")
    assert.equal(keySummary(one), "singular 1")
    assert.equal(keySummary(two), "plural 2")
  }, { archiveRemoteButtonsOne: "singular $COUNT$", archiveRemoteButtonsMany: "plural $COUNT$" })
})

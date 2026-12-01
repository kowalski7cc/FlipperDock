import type { KeyType } from "./key-types"

export type FffEntries = Array<[string, string]>

export function parseFff(text: string): FffEntries {
  const entries: FffEntries = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue
    const index = line.indexOf(":")
    if (index < 0) continue
    entries.push([line.slice(0, index).trim(), line.slice(index + 1).trim()])
  }
  return entries
}

function first(entries: FffEntries, key: string): string | undefined {
  const lower = key.toLowerCase()
  return entries.find(([name]) => name.toLowerCase() === lower)?.[1]
}

export type ParsedFieldLabel = "Protocol" | "Frequency" | "Preset" | "Bit" | "Key" | "Duration" |
  "Key type" | "Data" | "Device type" | "Mifare Classic type" | "UID" | "ATQA" | "SAK" | "Buttons" | "Protocols"

export interface ParsedField {
  label: ParsedFieldLabel
  value: string
  mono?: boolean
}

export interface NfcSummary {
  deviceType?: string
  mifareClassicType?: string
  uid?: string
  atqa?: string
  sak?: string
  blocks: Array<{ index: number; hex: string }>
}

export interface ParsedKey {
  fields: ParsedField[]
  /** Infrared signal names in file order */
  signals: string[]
  /** Estimated duration of a RAW Sub-GHz capture */
  totalTimeMs?: number
  nfc?: NfcSummary
}

export function parseKey(type: KeyType, text: string): ParsedKey {
  const entries = parseFff(text)
  const fields: ParsedField[] = []
  const add = (label: ParsedFieldLabel, value: string | undefined, mono = false): void => {
    if (value) fields.push({ label, value, mono })
  }
  const parsed: ParsedKey = { fields, signals: [] }
  switch (type) {
    case "subghz": {
      const protocol = first(entries, "Protocol")
      add("Protocol", protocol)
      add("Frequency", formatFrequency(first(entries, "Frequency")))
      add("Preset", first(entries, "Preset")?.replace("FuriHalSubGhzPreset", ""))
      add("Bit", first(entries, "Bit"))
      add("Key", first(entries, "Key"), true)
      if (protocol?.toUpperCase() === "RAW") {
        const micros = entries
          .filter(([name]) => name === "RAW_Data")
          .flatMap(([, value]) => value.split(/\s+/).map(Number))
          .filter(Number.isFinite)
          .reduce((sum, value) => sum + Math.abs(value), 0)
        parsed.totalTimeMs = Math.round(micros / 1000)
        add("Duration", `${(parsed.totalTimeMs / 1000).toFixed(1)} s`)
      }
      break
    }
    case "rfid":
    case "ibutton":
      add("Key type", first(entries, "Key type"))
      add("Data", first(entries, "Data"), true)
      break
    case "nfc": {
      const summary: NfcSummary = {
        deviceType: first(entries, "Device type"),
        mifareClassicType: first(entries, "Mifare Classic type"),
        uid: first(entries, "UID"),
        atqa: first(entries, "ATQA"),
        sak: first(entries, "SAK"),
        blocks: entries.flatMap(([name, value]) => {
          const match = /^Block (\d+)$/.exec(name)
          return match ? [{ index: Number(match[1]), hex: value }] : []
        })
      }
      parsed.nfc = summary
      add("Device type", summary.deviceType)
      add("Mifare Classic type", summary.mifareClassicType)
      add("UID", summary.uid, true)
      add("ATQA", summary.atqa, true)
      add("SAK", summary.sak, true)
      break
    }
    case "infrared": {
      parsed.signals = entries.filter(([name]) => name === "name").map(([, value]) => value)
      const protocols = [...new Set(entries.filter(([name]) => name === "protocol").map(([, value]) => value))]
      add("Buttons", String(parsed.signals.length))
      add("Protocols", protocols.join(", "))
      break
    }
  }
  return parsed
}

function formatFrequency(value: string | undefined): string | undefined {
  const hz = Number(value)
  return Number.isFinite(hz) && hz > 0 ? `${(hz / 1_000_000).toFixed(2)} MHz` : value
}

export interface MifareBlock {
  index: number
  bytes: string[]
  trailer: boolean
}

export interface MifareSector {
  index: number
  blocks: MifareBlock[]
}

/** Groups dump blocks into MIFARE Classic sectors (4 blocks each; 16 for the large sectors of a 4K card). */
export function mifareLayout(blocks: NfcSummary["blocks"]): MifareSector[] {
  const sectors: MifareSector[] = []
  for (const block of [...blocks].sort((a, b) => a.index - b.index)) {
    const large = block.index >= 128
    const size = large ? 16 : 4
    const sectorIndex = large ? 32 + Math.floor((block.index - 128) / 16) : Math.floor(block.index / 4)
    const start = large ? 128 + (sectorIndex - 32) * 16 : sectorIndex * 4
    let sector = sectors.find((item) => item.index === sectorIndex)
    if (!sector) {
      sector = { index: sectorIndex, blocks: [] }
      sectors.push(sector)
    }
    sector.blocks.push({ index: block.index, bytes: block.hex.trim().split(/\s+/), trailer: block.index === start + size - 1 })
  }
  return sectors
}

export function replaceNfcBlock(text: string, index: number, hex: string): string {
  return text.replace(new RegExp(`^(Block ${index}:)[^\\r\\n]*`, "m"), (_match, head: string) => `${head} ${hex}`)
}

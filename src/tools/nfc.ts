import { message } from "../shared/i18n"

export interface NfcLogEntry {
  raw: string
  args: string[]
}

export function parseMfkeyLog(text: string): NfcLogEntry[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((raw) => {
      const start = raw.indexOf("cuid")
      const tokens = start >= 0 ? raw.slice(start).split(/\s+/) : []
      return {
        raw,
        args: tokens.filter((_token, index) => index % 2 === 1)
      }
    })
    .filter((entry) => entry.args.length > 0)
}

export function crackMfkey(
  args: string[],
  timeoutMs = 15_000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(chrome.runtime.getURL("dist/mfkey.js"), { type: "module" })
    const timer = setTimeout(() => {
      worker.terminate()
      reject(new Error(message("mfkeyTimeout")))
    }, timeoutMs)
    worker.onerror = (event) => {
      clearTimeout(timer)
      worker.terminate()
      reject(new Error(event.message))
    }
    worker.onmessage = (event: MessageEvent<{ operation: string; data: string }>) => {
      if (event.data.operation === "output") {
        clearTimeout(timer)
        worker.terminate()
        resolve(event.data.data.trim())
      } else if (event.data.operation === "error") {
        clearTimeout(timer)
        worker.terminate()
        const detail = event.data.data
        reject(new Error(detail === "MFKEY_INVALID_DATA" ? message("mfkeyInvalidData")
          : detail === "MFKEY_NO_KEY" ? message("mfkeyNoKey") : detail))
      }
    }
    worker.postMessage({ operation: "start", data: args })
  })
}

export function parseNfcText(text: string): Map<string, string[]> {
  const result = new Map<string, string[]>()
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf(":")
    if (index < 0) continue
    const key = line.slice(0, index).trim()
    const value = line.slice(index + 1).trim()
    const current = result.get(key) ?? []
    current.push(value)
    result.set(key, current)
  }
  return result
}

export function validateNfcDump(text: string): string[] {
  const errors: string[] = []
  const fields = parseNfcText(text)
  if (fields.get("Filetype")?.[0] !== "Flipper NFC device") {
    errors.push(message("nfcInvalidFiletype"))
  }
  if (!fields.has("UID") && !fields.has("UID (hex)")) {
    errors.push(message("nfcMissingUid"))
  }
  const blockPattern = /^(?:[0-9A-Fa-f]{2}[\s:]?)+$/
  for (const [key, values] of fields) {
    if (key === "Block" || /^Block \d+$/.test(key)) {
      for (const value of values) {
        if (!blockPattern.test(value)) errors.push(message("nfcInvalidBlockHex", key))
      }
    }
  }
  return errors
}

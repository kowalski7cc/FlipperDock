import { readFileSync } from "node:fs"

const catalog = JSON.parse(readFileSync(new URL("../_locales/en/messages.json", import.meta.url), "utf8")) as Record<string, {
  message: string
  placeholders?: Record<string, { content: string }>
}>

export function getEnglishMessage(key: string, substitutions?: string | string[], overrides: Record<string, string> = {}): string {
  const entry = catalog[key]
  if (!entry) return ""
  const values = typeof substitutions === "string" ? [substitutions] : substitutions ?? []
  return (overrides[key] ?? entry.message).replace(/\$([A-Z_]+)\$/gi, (_, name: string) =>
    (entry.placeholders?.[name.toLowerCase()]?.content ?? "")
      .replace(/\$(\d)/g, (_placeholder, index: string) => values[Number(index) - 1] ?? ""))
}

export function withEnglishMessages<T>(run: () => T, overrides: Record<string, string> = {}): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
      i18n: { getMessage: (key: string, substitutions?: string | string[]) =>
        getEnglishMessage(key, substitutions, overrides) }
    }
  })
  try {
    return run()
  } finally {
    if (original) Object.defineProperty(globalThis, "chrome", original)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
}

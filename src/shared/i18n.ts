import englishCatalog from "../../_locales/en/messages.json"

type CatalogEntry = {
  message: string
  placeholders?: Record<string, { content: string }>
}

const englishMessages = englishCatalog as Record<string, CatalogEntry>

function englishFallback(key: string, substitutions?: string | string[]): string {
  const entry = englishMessages[key]
  if (!entry) throw new Error(`Missing localization message: ${key}`)

  const values = Array.isArray(substitutions) ? substitutions : [substitutions ?? ""]
  let result = entry.message
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(/^\$(\d+)$/.exec(placeholder.content)?.[1]) - 1
    const value = values[index]
    if (value !== undefined) result = result.replaceAll(`$${name.toUpperCase()}$`, value)
  }
  return result
}

export function message(key: string, substitutions?: string | string[]): string {
  try {
    if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
      const result = chrome.i18n.getMessage(key, substitutions)
      if (result) return result
    }
  } catch (error) {
    console.warn(`Chrome localization failed for "${key}"; using the English message.`, error)
  }
  return englishFallback(key, substitutions)
}

export function localizeDocument(): void {
  document.documentElement.lang = message("documentLanguage")
  document.documentElement.dir = message("documentDirection")
}

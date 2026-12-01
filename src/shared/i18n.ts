export function message(key: string, substitutions?: string | string[]): string {
  const result = chrome.i18n.getMessage(key, substitutions)
  if (!result) throw new Error(`Missing localization message: ${key}`)
  return result
}

export function localizeDocument(): void {
  document.documentElement.lang = message("documentLanguage")
  document.documentElement.dir = message("documentDirection")
}

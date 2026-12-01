import { message } from "../shared/i18n"

export interface InfraredSignal {
  name: string
  type: string
  protocol: string
  address: string
  command: string
  frequency?: number
  data?: number[]
  source?: string
}

export function parseInfraredFile(text: string): InfraredSignal[] {
  const blocks = text
    .split(/\r?\n(?=name:)/i)
    .map((block) => block.trim())
    .filter(Boolean)
  const signals: InfraredSignal[] = []
  for (const block of blocks) {
    const fields = new Map<string, string>()
    let data: number[] | undefined
    for (const line of block.split(/\r?\n/)) {
      const index = line.indexOf(":")
      if (index < 0) continue
      const key = line.slice(0, index).trim().toLowerCase()
      const value = line.slice(index + 1).trim()
      if (key === "data") data = value.split(/\s+/).map(Number).filter(Number.isFinite)
      else fields.set(key, value)
    }
    const name = fields.get("name")
    if (name === undefined) continue
    signals.push({
      name,
      type: fields.get("type") ?? "",
      protocol: fields.get("protocol") ?? "",
      address: fields.get("address") ?? "",
      command: fields.get("command") ?? "",
      frequency: fields.has("frequency") ? Number(fields.get("frequency")) : undefined,
      data,
      source: block
    })
  }
  return signals
}

export function serializeInfraredSignal(signal: InfraredSignal): string {
  if (signal.source) {
    return signal.source.replace(/^name:.*$/im, () => `name: ${signal.name}`)
  }
  const lines = [
    "name: " + signal.name,
    "type: " + signal.type,
    signal.protocol && "protocol: " + signal.protocol,
    signal.address && "address: " + signal.address,
    signal.command && "command: " + signal.command,
    signal.frequency && "frequency: " + signal.frequency,
    signal.data?.length ? "data: " + signal.data.join(" ") : ""
  ]
  return lines.filter(Boolean).join("\n")
}

export interface InfraredDocument {
  header: string
  signals: InfraredSignal[]
}

export function parseInfraredDocument(text: string): InfraredDocument {
  const normalized = text.replace(/\r\n/g, "\n")
  if (!/^Filetype:\s*IR signals file\s*$/im.test(normalized) || !/^Version:\s*1\s*$/im.test(normalized)) {
    throw new Error(message("infraredUnsupportedFile"))
  }
  const first = normalized.search(/^name:/im)
  if (first < 0) throw new Error(message("infraredNoButtons"))
  const signals = parseInfraredFile(normalized)
  if (!signals.length || signals.some((signal) => !signal.name.trim() || !["raw", "parsed"].includes(signal.type.toLowerCase()))) {
    throw new Error(message("infraredInvalidButton"))
  }
  return { header: normalized.slice(0, first), signals }
}

export function serializeInfraredDocument(document: InfraredDocument): string {
  return document.header + document.signals.map(serializeInfraredSignal).join("\n") + "\n"
}

export function serializeInfraredFile(signals: InfraredSignal[], name: string): string {
  return [
    "Filetype: IR signals file",
    "Version: 1",
    `# ${name}`,
    ...signals.map(serializeInfraredSignal)
  ].join("\n#\n")
}

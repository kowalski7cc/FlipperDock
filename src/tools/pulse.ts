import { message } from "../shared/i18n"

export interface PulseSample {
  time: number
  duration: number
}

export interface PulseCapture {
  raw: PulseSample[]
  frequency?: number
  count: number
}

export function parsePulseFile(text: string): PulseCapture {
  const rawDurations: number[] = []
  let frequency: number | undefined
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("Frequency:")) {
      frequency = Number(line.slice("Frequency:".length).trim())
    }
    if (!line.startsWith("RAW_Data:")) continue
    for (const token of line.slice("RAW_Data:".length).trim().split(/\s+/)) {
      const value = Number(token)
      if (Number.isFinite(value) && value !== 0) rawDurations.push(value)
    }
  }
  if (!rawDurations.length) {
    throw new Error(message("pulseNoRawData"))
  }
  let time = 0
  const raw = rawDurations.map((duration) => {
    const sample = { time, duration }
    time += Math.abs(duration)
    return sample
  })
  return { raw, frequency, count: rawDurations.length }
}

export function drawPulsePlot(
  canvas: HTMLCanvasElement,
  capture: PulseCapture
): void {
  const context = canvas.getContext("2d")
  if (!context) throw new Error(message("pulseCanvasUnsupported"))
  const width = Math.max(600, canvas.clientWidth)
  const height = Math.max(260, canvas.clientHeight)
  canvas.width = width
  canvas.height = height
  context.fillStyle = "#111111"
  context.fillRect(0, 0, width, height)
  const total = capture.raw.reduce((sum, pulse) => sum + Math.abs(pulse.duration), 0)
  if (!total) return
  const pad = 18
  const graphWidth = width - pad * 2
  const graphHeight = height - pad * 2
  context.strokeStyle = "#373737"
  context.lineWidth = 1
  for (let i = 0; i <= 4; i++) {
    const y = pad + (graphHeight * i) / 4
    context.beginPath()
    context.moveTo(pad, y)
    context.lineTo(width - pad, y)
    context.stroke()
  }
  const highY = pad + graphHeight * 0.2
  const lowY = pad + graphHeight * 0.8
  context.strokeStyle = "#ff8a2b"
  context.lineWidth = 2
  context.beginPath()
  let x = pad
  let level = capture.raw[0]?.duration && capture.raw[0].duration > 0 ? highY : lowY
  context.moveTo(x, level)
  for (const pulse of capture.raw) {
    const next = pad + (pulse.time / total) * graphWidth
    context.lineTo(next, level)
    level = pulse.duration > 0 ? highY : lowY
    context.lineTo(next, level)
    x = next
  }
  context.lineTo(x, level)
  context.stroke()
}

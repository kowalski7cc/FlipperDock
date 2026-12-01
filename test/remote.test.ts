import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
import { decodeScreenFrame } from "../src/ui/screen-frame"
import { RemoteInput } from "../src/ui/remote-input"
import { RemoteFullscreen, type RemoteFullscreenHost } from "../src/ui/remote-fullscreen"
import { OverviewScreen } from "../src/ui/overview-screen"
import { RemoteView } from "../src/ui/remote"
import type { FlipperBridge } from "../src/ui/bridge"
import { getEnglishMessage } from "./i18n-mock"

let originalChrome: PropertyDescriptor | undefined
beforeEach(() => {
  originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  Object.defineProperty(globalThis, "chrome", { configurable: true, value: { i18n: { getMessage: getEnglishMessage } } })
})
afterEach(() => {
  if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
  else Reflect.deleteProperty(globalThis, "chrome")
})

test("remote clears its waiting status after a frame but still reports errors", async () => {
  const originals = new Map(
    ["chrome", "document", "window", "navigator"].map((key) =>
      [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  )
  class Element extends EventTarget {
    innerHTML = ""
    textContent = ""
    hidden = false
    disabled = false
    tabIndex = 0
    setAttribute(): void {}
    focus(): void {}
  }
  const elements = new Map<string, Element>()
  for (const selector of [
    "#remote-canvas", "#remote-status", "#remote-screenshot", "#remote-unlock",
    ".remote-stage", "#remote-fullscreen", "#remote-fullscreen-notice", "#remote-retry"
  ]) elements.set(selector, new Element())
  Object.assign(elements.get("#remote-canvas")!, {
    width: 128,
    height: 64,
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: () => undefined,
      clearRect: () => undefined
    })
  })
  const container = Object.assign(new Element(), {
    querySelector: (selector: string) => elements.get(selector),
    querySelectorAll: () => []
  })
  let emit: (event: string, detail: unknown) => void = () => {}
  const bridge = {
    onEvent: (listener: typeof emit) => { emit = listener },
    call: async () => undefined
  } as unknown as FlipperBridge
  const port = {
    onMessage: { addListener: (listener: (value: unknown) => void) => queueMicrotask(() => listener({ ready: true })) },
    onDisconnect: { addListener: () => undefined },
    disconnect: () => undefined
  }
  Object.defineProperties(globalThis, {
    chrome: { configurable: true, value: { runtime: { connect: () => port }, i18n: { getMessage: getEnglishMessage } } },
    document: { configurable: true, value: new EventTarget() },
    window: { configurable: true, value: new EventTarget() },
    navigator: { configurable: true, value: {} }
  })
  try {
    const view = new RemoteView(bridge, container as unknown as HTMLElement, true)
    await view.show()
    view.connectionChanged({ status: "connected" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.match(elements.get("#remote-status")!.textContent, /Waiting for the first screen frame/)
    emit("screen-frame", { data: Array<number>(1024).fill(0), orientation: "HORIZONTAL" })
    assert.equal(elements.get("#remote-status")!.textContent, "")
    emit("screen-error", "Stream failed")
    assert.match(elements.get("#remote-status")!.textContent, /Stream failed/)
    assert.equal(elements.get("#remote-retry")!.hidden, false)
    await view.hide()
  } finally {
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test("overview releases a pending stream start before navigation completes", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  let finishStart: (() => void) | undefined
  const calls: string[] = []
  const port = {
    onMessage: { addListener: (listener: (message: unknown) => void) => queueMicrotask(() => listener({ ready: true })) },
    onDisconnect: { addListener: () => undefined },
    disconnect: () => undefined
  }
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { runtime: { connect: () => port }, i18n: { getMessage: getEnglishMessage } }
  })
  const bridge = {
    onEvent: () => () => undefined,
    call: async (method: string) => {
      calls.push(method)
      if (method === "screen.start") await new Promise<void>((resolve) => { finishStart = resolve })
    }
  } as unknown as FlipperBridge
  const canvas = {
    width: 128,
    height: 64,
    getContext: () => ({ clearRect: () => undefined })
  } as unknown as HTMLCanvasElement
  const status = { textContent: "" } as HTMLElement
  const retry = { hidden: true, addEventListener: () => undefined } as unknown as HTMLButtonElement
  try {
    const preview = new OverviewScreen(bridge, canvas, status, retry)
    preview.connectionChanged({ status: "connected" })
    const showing = preview.show()
    for (let attempt = 0; attempt < 20 && !finishStart; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    assert.ok(finishStart)
    const hiding = preview.hide()
    finishStart()
    await Promise.all([showing, hiding])
    assert.deepEqual(calls, ["connection.state", "screen.start", "screen.stop"])
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("overview uses localized status and clears it after a frame while reporting stream errors", async () => {
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome")
  let emit: (event: string, detail: unknown) => void = () => {}
  const port = {
    onMessage: { addListener: (listener: (message: unknown) => void) => queueMicrotask(() => listener({ ready: true })) },
    onDisconnect: { addListener: () => undefined },
    disconnect: () => undefined
  }
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: { connect: () => port },
      i18n: { getMessage: (key: string) => getEnglishMessage(key, undefined, { screenWaitingFirstFrame: "Translated waiting status" }) }
    }
  })
  const bridge = {
    onEvent: (listener: typeof emit) => { emit = listener },
    call: async () => undefined
  } as unknown as FlipperBridge
  const canvas = {
    width: 128,
    height: 64,
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: () => undefined,
      clearRect: () => undefined
    })
  } as unknown as HTMLCanvasElement
  const status = { textContent: "" } as HTMLElement
  const retry = { hidden: true, addEventListener: () => undefined } as unknown as HTMLButtonElement
  try {
    const preview = new OverviewScreen(bridge, canvas, status, retry)
    preview.connectionChanged({ status: "connected" })
    await preview.show()
    assert.equal(status.textContent, "Translated waiting status")
    emit("screen-frame", { data: Array<number>(1024).fill(0), orientation: "HORIZONTAL" })
    assert.equal(status.textContent, "")
    emit("screen-error", "Stream failed")
    assert.equal(status.textContent, "Stream failed")
    assert.equal(retry.hidden, false)
    await preview.hide()
  } finally {
    if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome)
    else Reflect.deleteProperty(globalThis, "chrome")
  }
})

test("screen decoding handles pixel packing and all orientations", () => {
  const bytes = Array<number>(1024).fill(0)
  bytes[0] = 1
  bytes[128 + 10] = 4
  const cases = [
    { orientation: "HORIZONTAL", width: 128, height: 64, x: 0, y: 0 },
    { orientation: "HORIZONTAL_FLIP", width: 128, height: 64, x: 127, y: 63 },
    { orientation: "VERTICAL", width: 64, height: 128, x: 63, y: 0 },
    { orientation: "VERTICAL_FLIP", width: 64, height: 128, x: 0, y: 127 }
  ]
  for (const item of cases) {
    const frame = decodeScreenFrame({ data: bytes, orientation: item.orientation })
    assert.equal(frame.width, item.width)
    assert.equal(frame.height, item.height)
    const offset = (item.y * item.width + item.x) * 4
    assert.deepEqual(Array.from(frame.data.slice(offset, offset + 4)), [0, 0, 0, 255])
  }
  const frame = decodeScreenFrame({ data: bytes, orientation: 0 })
  assert.deepEqual(Array.from(frame.data.slice((10 * 128 + 10) * 4, (10 * 128 + 10) * 4 + 4)), [0, 0, 0, 255])
  assert.deepEqual(Array.from(frame.data.slice(4, 8)), [255, 130, 1, 255])
})

test("screen decoding rejects malformed frames and orientations", () => {
  assert.throws(() => decodeScreenFrame({ data: [1], orientation: 0 }), /data/)
  const bytes = Array<number>(1024).fill(0)
  bytes[10] = 256
  assert.throws(() => decodeScreenFrame({ data: bytes, orientation: 0 }), /data/)
  assert.throws(() => decodeScreenFrame({ data: Array<number>(1024).fill(0), orientation: 4 }), /orientation/)
})

test("remote controls send ordered short and cancelled input events", () => {
  const events: Array<[number, number]> = []
  const input = new RemoteInput((key, type) => events.push([key, type]))
  input.press(0)
  input.press(0)
  input.release(0)
  input.press(5)
  input.releaseAll()
  assert.deepEqual(events, [[0, 0], [0, 2], [0, 1], [5, 0], [5, 1]])
})

test("held remote input sends long and repeat events before release", async () => {
  const events: number[] = []
  const input = new RemoteInput((_key, type) => events.push(type))
  input.press(4)
  await new Promise((resolve) => setTimeout(resolve, 750))
  input.release(4)
  assert.deepEqual(events, [0, 3, 4, 1])
})

test("fullscreen locks Escape and releases the lock and held inputs on exit", async () => {
  let active = false
  let unlocked = 0
  let released = 0
  const notices: Array<[boolean, string]> = []
  const host: RemoteFullscreenHost = {
    active: () => active,
    enter: async () => { active = true; fullscreen.changed() },
    exit: async () => { active = false; fullscreen.changed() },
    lock: async () => undefined,
    unlock: () => { unlocked++ }
  }
  const fullscreen = new RemoteFullscreen(host, (state, notice) => notices.push([state, notice]), () => { released++ })
  fullscreen.show()
  await fullscreen.toggle()
  assert.equal(fullscreen.locked, true)
  assert.match(notices.at(-1)?.[1] ?? "", /Hold Escape/)
  await fullscreen.toggle()
  assert.equal(fullscreen.locked, false)
  assert.equal(unlocked, 1)
  assert.equal(released, 2)
  assert.deepEqual(notices.at(-1), [false, ""])
})

test("fullscreen errors and unavailable or rejected keyboard lock are reported independently", async () => {
  let active = false
  const notices: string[] = []
  const host: RemoteFullscreenHost = {
    active: () => active,
    enter: async () => { throw new Error("blocked") },
    exit: async () => { active = false; fullscreen.changed() }
  }
  const fullscreen = new RemoteFullscreen(host, (_state, notice) => notices.push(notice), () => undefined)
  fullscreen.show()
  await fullscreen.toggle()
  assert.match(notices.at(-1) ?? "", /Unable to enter fullscreen: blocked/)
  active = true
  fullscreen.changed()
  assert.match(notices.at(-1) ?? "", /unavailable.*Backspace/)
  host.lock = async () => { throw new Error("denied") }
  fullscreen.changed()
  await Promise.resolve()
  assert.match(notices.at(-1) ?? "", /denied.*Backspace/)
  await fullscreen.hide()
  assert.equal(active, false)
})

test("leaving during fullscreen entry exits and late keyboard locks are released", async () => {
  let active = false
  let finishEnter: (() => void) | undefined
  let finishLock: (() => void) | undefined
  let unlocks = 0
  const host: RemoteFullscreenHost = {
    active: () => active,
    enter: () => new Promise<void>((resolve) => {
      finishEnter = () => { active = true; fullscreen.changed(); resolve() }
    }),
    exit: async () => { active = false; fullscreen.changed() },
    lock: () => new Promise<void>((resolve) => { finishLock = resolve }),
    unlock: () => { unlocks++ }
  }
  const fullscreen = new RemoteFullscreen(host, () => undefined, () => undefined)
  fullscreen.show()
  const entering = fullscreen.toggle()
  finishEnter?.()
  const leaving = fullscreen.hide()
  await entering
  await leaving
  finishLock?.()
  await Promise.resolve()
  assert.equal(active, false)
  assert.equal(fullscreen.locked, false)
  assert.equal(unlocks, 2)
})

test("a failed fullscreen exit is reported and prevents navigation", async () => {
  const notices: string[] = []
  const fullscreen = new RemoteFullscreen({
    active: () => true,
    enter: async () => undefined,
    exit: async () => { throw new Error("exit blocked") }
  }, (_state, notice) => notices.push(notice), () => undefined)
  fullscreen.show()
  await assert.rejects(fullscreen.hide(), /fullscreen is active/)
  assert.match(notices.at(-1) ?? "", /Unable to exit fullscreen: exit blocked/)
})

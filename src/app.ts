import { cacheBytes, clearCache, listCachedFiles } from "./data/cache"
import { getCatalogApps, installCatalogApp } from "./features/catalog"
import {
  extractBundleForInspection,
  compatibleFirmwareVersions,
  firmwareChannelStatus,
  getFirmwareChannels,
  installFirmware,
  type FirmwareChannel
} from "./features/firmware"
import { errorMessage } from "./shared/errors"
import { AUTO_RECONNECT_KEY } from "./shared/settings"
import type {
  ConnectionState,
  DeviceInfo,
  FlipperFile,
  TransportKind
} from "./shared/types"
import {
  crackMfkey,
  parseMfkeyLog,
  validateNfcDump
} from "./tools/nfc"
import { drawPulsePlot, parsePulseFile } from "./tools/pulse"
import {
  parseInfraredFile,
  serializeInfraredFile,
  type InfraredSignal
} from "./tools/infrared"
import { FlipperBridge } from "./ui/bridge"
import { ConsoleView } from "./ui/console"
import { RemoteView } from "./ui/remote"
import { OverviewScreen } from "./ui/overview-screen"

const bridge = new FlipperBridge()
let connection: ConnectionState = { status: "disconnected" }
let currentPath = "/ext"
let currentFiles: FlipperFile[] = []
let infraredSignals: InfraredSignal[] = []
const initializedViews = new Set<string>()
let consoleView: ConsoleView | undefined
let remoteView: RemoteView | undefined
let currentView = "dashboard"
let navigationRevision = 0
let connectionRevision = 0
let autoReconnectSettingRevision = 0
let firmwareChannels: FirmwareChannel[] = []
let firmwareRevision = 0
let firmwareBusy = false
let firmwareAwaitingReboot = false
let firmwareState: "idle" | "loading" | "ready" | "error" = "idle"
let firmwareError = ""

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing element #${id}`)
  return element as T
}

function button(id: string): HTMLButtonElement {
  return byId<HTMLButtonElement>(id)
}

const overviewScreen = new OverviewScreen(
  bridge,
  byId<HTMLCanvasElement>("overview-canvas"),
  byId("overview-screen-status"),
  button("overview-screen-retry")
)

function showToast(message: string, kind: "info" | "error" = "info"): void {
  const toast = document.createElement("div")
  toast.className = "toast"
  toast.dataset.kind = kind
  toast.textContent = message
  byId("toast-region").append(toast)
  setTimeout(() => toast.remove(), 5_000)
}

function log(message: string): void {
  const item = document.createElement("li")
  item.textContent = `${new Date().toLocaleTimeString()} — ${message}`
  byId("activity-log").prepend(item)
}

function requireConnection(): DeviceInfo {
  if (connection.status !== "connected" || !connection.device) {
    throw new Error("Connect a Flipper Zero first")
  }
  return connection.device
}

async function safe<T>(action: () => Promise<T>, fallback: string): Promise<T | undefined> {
  try {
    return await action()
  } catch (error) {
    const message = errorMessage(error)
    showToast(message || fallback, "error")
    log(`Error: ${message || fallback}`)
    return undefined
  }
}

function updateConnection(next: ConnectionState): void {
  const wasConnected = connection.status === "connected"
  connection = next
  byId("overview-illustration").dataset.connected = String(next.status === "connected")
  if (next.status !== "connected") firmwareAwaitingReboot = false
  consoleView?.connectionChanged(next)
  remoteView?.connectionChanged(next)
  overviewScreen.connectionChanged(next)
  const element = byId("connection-status")
  element.dataset.state = next.status
  const label =
    next.status === "connected"
      ? `${next.device?.name ?? "Flipper Zero"} · ${next.transport === "bluetooth" ? "Bluetooth" : "USB"}`
      : next.message ?? (next.status === "connecting" ? "Connecting…" : "Disconnected")
  element.querySelector(".status-label")!.textContent = label
  element.setAttribute("aria-label", label)
  element.title = label
  button("connect-button").textContent =
    next.status === "connected" ? "Disconnect" : next.status === "connecting" ? "Cancel" : "Connect"
  button("manual-connect-button").hidden =
    next.status !== "connecting" || !next.reconnecting
  button("alert-button").disabled = next.status !== "connected"
  button("mount-button").disabled = next.status !== "connected"
  button("device-details-button").disabled = next.status !== "connected"
  if (next.device) renderDevice(next.device)
  else clearDevice()
  renderFirmware()
  if (!wasConnected && next.status === "connected") {
    void autoCheckFirmware()
    if (currentView === "dashboard" && !firmwareBusy) {
      void overviewScreen.show().catch(() => undefined)
    }
  }
  if (!wasConnected && next.status === "connected" && currentView === "files" && initializedViews.has("files")) {
    void refreshFiles()
  }
}

function clearDevice(): void {
  for (const element of document.querySelectorAll("[data-info]")) element.textContent = "—"
  byId("dashboard-title").textContent = "Flipper Zero"
  byId("overview-illustration").dataset.color = "white"
  const dialog = byId<HTMLDialogElement>("device-details-dialog")
  if (dialog.open) dialog.close()
  byId("device-details-content").replaceChildren()
  byId("device-summary").textContent =
    "Connect a Flipper Zero over USB or Bluetooth to begin."
  currentPath = "/ext"
  currentFiles = []
  document.getElementById("files-list")?.replaceChildren()
  const screen = document.getElementById("remote-canvas") as HTMLCanvasElement | null
  screen?.getContext("2d")?.clearRect(0, 0, screen.width, screen.height)
}

function renderDevice(device: DeviceInfo): void {
  const firmware = device.firmware?.version
    ? `${device.firmware.version}${device.firmware.branch && device.firmware.branch !== device.firmware.version ? ` (${device.firmware.branch})` : ""}`
    : "Unknown"
  const storage = device.storage?.find((root) => root.path === "/ext")
  document.querySelector("[data-info='firmware']")!.textContent = firmware
  document.querySelector("[data-info='build-date']")!.textContent =
    device.firmware?.buildDate ?? "Unknown"
  document.querySelector("[data-info='hardware']")!.textContent =
    [device.hardware?.["hardware_ver"], device.hardware?.["hardware_target"] && `F${device.hardware["hardware_target"]}`, device.hardware?.["hardware_body"] && `B${device.hardware["hardware_body"]}`, device.hardware?.["hardware_connect"] && `C${device.hardware["hardware_connect"]}`].filter(Boolean).join("") || device.firmware?.target || "Unknown"
  const radio = ["radio_stack_major", "radio_stack_minor", "radio_stack_sub"].map((key) => device.hardware?.[key])
  document.querySelector("[data-info='radio']")!.textContent =
    radio.every((value) => value !== undefined) ? radio.join(".") : "Unknown"
  const battery = device.power?.["battery_level"] ?? device.power?.["charge_level"]
  document.querySelector("[data-info='battery']")!.textContent =
    battery === undefined ? "Unknown" : /^\d+$/.test(battery) ? `${battery}%` : battery
  document.querySelector("[data-info='storage']")!.textContent = storage
    ? `${formatBytes(storage.total - storage.free)} used / ${formatBytes(storage.total)}`
    : "Unavailable"
  byId("dashboard-title").textContent = device.name
  const color = device.hardware?.["hardware_color"]
  byId("overview-illustration").dataset.color =
    color === "1" ? "black" : color === "3" ? "transparent" : "white"
  byId("device-summary").textContent = `${device.name} is connected through ${device.transport === "bluetooth" ? "Bluetooth" : "USB"}.`
  const roots = device.storage?.map((root) => root.path) ?? []
  button("mount-button").disabled = roots.length === 0
  if (!roots.some((root) => currentPath === root || currentPath.startsWith(`${root}/`))) {
    currentPath = roots.includes("/ext") ? "/ext" : roots.includes("/int") ? "/int" : "/"
  }
}

async function connect(manual = false): Promise<void> {
  if (!manual && (connection.status === "connected" || connection.status === "connecting")) {
    await bridge.call("connection.disconnect")
    return
  }
  const transport = byId<HTMLSelectElement>("transport-select").value as TransportKind
  if (transport === "bluetooth") {
    showToast(
      "Select your Flipper in the chooser. Keep it awake: the next step should display the same numeric pairing code on ChromeOS and on the Flipper.",
      "info"
    )
  }
  const pause = bridge.call("connection.pauseAutoReconnect")
  const pairing =
    transport === "serial"
      ? bridge.pairSerial()
      : bridge.pairBluetooth()
  const [, selectedDevice] = await Promise.all([pause, pairing])
  const state = await bridge.call<ConnectionState>("connection.connect", { transport, selectedDevice })
  log(`Connected to ${state.device?.name ?? "Flipper Zero"}`)
}

function setupNavigation(): void {
  document.querySelectorAll<HTMLButtonElement>(".nav-item").forEach((item) => {
    item.addEventListener("click", async () => {
      const revision = ++navigationRevision
      const view = item.dataset.view
      if (!view) return
      if (currentView === "dashboard" && view !== "dashboard") {
        await overviewScreen.hide()
      }
      if (currentView === "console" && view !== "console") {
        await consoleView?.hide()
      }
      if (currentView === "remote" && view !== "remote") {
        await remoteView?.hide()
      }
      if (revision !== navigationRevision) return
      currentView = view
      document.querySelectorAll<HTMLButtonElement>(".nav-item").forEach((nav) => {
        nav.classList.toggle("active", nav.dataset.view === view)
      })
      document.querySelectorAll<HTMLElement>(".view").forEach((view) => {
        view.hidden = view.id !== `view-${item.dataset.view}`
        view.classList.toggle("active", !view.hidden)
      })
      if (!initializedViews.has(view)) {
        initializedViews.add(view)
        await initializeView(view)
      }
      if (revision !== navigationRevision) return
      if (view === "console") void consoleView?.show()
      else if (view === "remote") void remoteView?.show()
      else {
        if (view === "dashboard" && !firmwareBusy) void overviewScreen.show().catch(() => undefined)
        byId("content").focus()
      }
    })
  })
}

async function initializeView(view: string): Promise<void> {
  const initializers: Record<string, () => Promise<void>> = {
    files: setupFilesView,
    console: setupConsoleView,
    remote: setupRemoteView,
    nfc: setupNfcView,
    pulse: setupPulseView,
    infrared: setupInfraredView,
    apps: setupAppsView
  }
  await initializers[view]?.()
}

async function setupFilesView(): Promise<void> {
  byId("view-files").innerHTML = `
    <div class="section-heading"><div><p class="eyebrow">Storage</p><h1>Flipper files</h1></div></div>
    <div class="toolbar">
      <button id="files-refresh" class="button">Refresh</button>
      <button id="files-up" class="button">Parent</button>
      <label class="button">Upload<input id="files-upload" type="file" multiple hidden></label>
      <button id="files-sync" class="button">Sync folder locally</button>
      <button id="files-cache" class="button">Cached files</button>
      <button id="files-mount" class="button">Mount in ChromeOS Files</button>
    </div>
    <div class="pathbar"><input id="files-path" aria-label="Current Flipper path" value="/ext"></div>
    <article class="card">
      <table class="file-table"><thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Actions</th></tr></thead>
      <tbody id="files-list"></tbody></table>
    </article>
  `
  button("files-refresh").addEventListener("click", () => void refreshFiles())
  button("files-up").addEventListener("click", () => {
    const parts = currentPath.split("/").filter(Boolean)
    if (parts.length > 1) parts.pop()
    currentPath = parts.length ? `/${parts.join("/")}` : "/"
    void refreshFiles()
  })
  byId<HTMLInputElement>("files-upload").addEventListener("change", (event) =>
    void uploadFiles((event.target as HTMLInputElement).files)
  )
  button("files-sync").addEventListener("click", () => void syncCurrentFolder())
  button("files-cache").addEventListener("click", () => void showCachedFiles())
  button("files-mount").addEventListener("click", () => void mountFiles())
  byId<HTMLInputElement>("files-path").addEventListener("change", (event) => {
    currentPath = normalizeRoot((event.target as HTMLInputElement).value)
    void refreshFiles()
  })
  await refreshFiles()
}

async function refreshFiles(): Promise<void> {
  const pathInput = document.getElementById("files-path") as HTMLInputElement | null
  if (!pathInput) return
  if (connection.status !== "connected") return
  pathInput.value = currentPath
  const list = await safe(
    () => bridge.call<FlipperFile[]>("storage.list", { path: currentPath }),
    "Unable to list storage"
  )
  if (!list) return
  currentFiles = list
  renderFiles(list)
}

function renderFiles(files: FlipperFile[]): void {
  const body = byId<HTMLTableSectionElement>("files-list")
  body.replaceChildren()
  for (const file of files) {
    const row = document.createElement("tr")
    row.className = "file-row"
    const actions = file.type === "file"
      ? `<button class="button button--small" data-action="download">Download</button>
         <button class="button button--small" data-action="share">Share</button>
         <button class="button button--small" data-action="run">Run</button>`
      : ""
    row.innerHTML = `<td>${escapeHtml(file.type === "directory" ? "📁 " : "📄 ")}${escapeHtml(file.name)}</td>
      <td>${file.type}</td><td>${file.type === "file" ? formatBytes(file.size) : "—"}</td><td>${actions}
      <button class="button button--small" data-action="rename">Rename</button>
      <button class="button button--small" data-action="delete">Delete</button></td>`
    row.addEventListener("click", async (event) => {
      const action = (event.target as HTMLElement).closest<HTMLButtonElement>("button")?.dataset.action
      if (action) {
        event.stopPropagation()
        await fileAction(file, action)
      } else if (file.type === "directory") {
        currentPath = file.path
        await refreshFiles()
      }
    })
    body.append(row)
  }
}

async function fileAction(file: FlipperFile, action: string): Promise<void> {
  if (action === "download" || action === "share") {
    const data = await downloadFile(file.path)
    if (!data) return
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    const blob = new Blob([buffer], { type: "application/octet-stream" })
    if (action === "share" && navigator.canShare?.({ files: [new File([blob], file.name)] })) {
      await navigator.share({ files: [new File([blob], file.name)], title: file.name })
    } else {
      saveDownload(blob, file.name)
    }
  } else if (action === "delete") {
    if (!confirm(`Delete ${file.name}?`)) return
    await bridge.call("storage.delete", { path: file.path, recursive: file.type === "directory" })
    await refreshFiles()
  } else if (action === "rename") {
    const name = prompt("New name", file.name)?.trim()
    if (!name) return
    const parent = file.path.slice(0, file.path.lastIndexOf("/")) || "/"
    await bridge.call("storage.rename", {
      oldPath: file.path,
      newPath: `${parent}/${name}`
    })
    await refreshFiles()
  } else if (action === "run") {
    await runRemoteFile(file)
  }
}

async function downloadFile(path: string): Promise<Uint8Array | undefined> {
  requireConnection()
  const response = await safe(
    () => bridge.call<number[]>("storage.read", { path }),
    `Unable to read ${path}`
  )
  if (!response) return undefined
  const data = Uint8Array.from(response)
  await cacheBytes(path, data, "device")
  return data
}

async function uploadFiles(files: FileList | null): Promise<void> {
  if (!files?.length) return
  requireConnection()
  await bridge.withDeviceActivity(async () => {
    for (const file of Array.from(files)) {
      const data = new Uint8Array(await file.arrayBuffer())
      await bridge.call("storage.write", {
        path: `${currentPath}/${file.name}`,
        data: Array.from(data)
      })
      await cacheBytes(`${currentPath}/${file.name}`, data, "browser")
    }
    await refreshFiles()
  })
  showToast(`Uploaded ${files.length} file(s)`)
}

async function syncCurrentFolder(): Promise<void> {
  requireConnection()
  const completed = await bridge.withDeviceActivity(async () => {
    let count = 0
    for (const file of currentFiles.filter((entry) => entry.type === "file")) {
      const data = await downloadFile(file.path)
      if (data) count += 1
    }
    return count
  })
  showToast(`Synchronized ${completed} file(s) into browser storage`)
}

async function showCachedFiles(): Promise<void> {
  const cached = await listCachedFiles()
  const lines = cached.length
    ? cached.map((file) => `${file.path} (${formatBytes(file.size)}, ${file.hash.slice(0, 10)})`).join("\n")
    : "No files are cached."
  if (confirm(`${lines}\n\nClear the browser cache?`)) {
    await clearCache()
    showToast("Browser cache cleared")
  }
}

async function mountFiles(): Promise<void> {
  const device = requireConnection()
  const root = device.storage?.some((storage) => storage.path === "/ext")
    ? "/ext"
    : device.storage?.some((storage) => storage.path === "/int")
      ? "/int"
      : undefined
  if (!root) throw new Error("No mountable Flipper storage root is available")
  const result = await safe(
    () => bridge.call<{ displayName: string }>("provider.mount", { root }),
    "Unable to mount Flipper storage"
  )
  if (result) showToast(`Mounted ${result.displayName} in ChromeOS Files`)
}

async function runRemoteFile(file: FlipperFile): Promise<void> {
  const extension = file.name.toLowerCase().split(".").pop() ?? ""
  const applications: Record<string, string> = {
    ir: "Infrared",
    nfc: "NFC",
    sub: "Sub-GHz",
    ibutton: "iButton"
  }
  const app = applications[extension]
  if (!app) throw new Error(`No remote application is available for .${extension}`)
  await bridge.call("app.start", { name: app, args: "RPC" })
  await new Promise((resolve) => setTimeout(resolve, 250))
  await bridge.call("app.load", { path: file.path })
  showToast(`Loaded ${file.name} in ${app}. Use the remote-control view to interact.`)
}

async function setupConsoleView(): Promise<void> {
  consoleView = new ConsoleView(bridge, byId("view-console"))
  consoleView.connectionChanged(connection)
}

async function setupRemoteView(): Promise<void> {
  remoteView = new RemoteView(bridge, byId("view-remote"))
  remoteView.connectionChanged(connection)
}

async function setupNfcView(): Promise<void> {
  byId("view-nfc").innerHTML = `
    <p class="eyebrow">NFC utilities</p><h1>Keys and dumps</h1>
    <div class="panel-grid">
      <section class="card">
        <h2>Crack MFKey32 nonces</h2>
        <p>Read the Flipper log at <code>/ext/nfc/.mfkey32.log</code> or import it manually.</p>
        <div class="toolbar">
          <button id="nfc-load-log" class="button">Load from Flipper</button>
          <label class="button">Import log<input id="nfc-log-file" type="file" hidden></label>
          <button id="nfc-crack" class="button button--primary">Recover keys</button>
        </div>
        <pre id="nfc-status" class="terminal">No nonce log loaded.</pre>
      </section>
      <section class="card">
        <h2>Edit NFC dump</h2>
        <div class="toolbar">
          <label class="button">Open dump<input id="nfc-dump-file" type="file" accept=".nfc,.mfc" hidden></label>
          <button id="nfc-validate" class="button">Validate</button>
          <button id="nfc-save" class="button button--primary">Save to Flipper</button>
          <button id="nfc-emulate" class="button">Emulate</button>
        </div>
        <textarea id="nfc-editor" class="hex-editor" spellcheck="false" aria-label="NFC dump editor"></textarea>
      </section>
    </div>`
  let entries = parseMfkeyLog("")
  let dumpName = ""
  const loadLog = (text: string) => {
    entries = parseMfkeyLog(text)
    byId("nfc-status").textContent = entries.length
      ? `${entries.length} nonce capture(s) ready.`
      : "No valid cuid/nonce records found."
  }
  button("nfc-load-log").addEventListener("click", async () => {
    requireConnection()
    const data = await bridge.call<number[]>("storage.read", {
      path: "/ext/nfc/.mfkey32.log"
    })
    loadLog(new TextDecoder().decode(Uint8Array.from(data)))
  })
  byId<HTMLInputElement>("nfc-log-file").addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (file) loadLog(await file.text())
  })
  button("nfc-crack").addEventListener("click", async () => {
    if (!entries.length) throw new Error("Load a nonce log first")
    await bridge.requireHostPermission("https://cdn.flipper.net/*")
    const keys = new Set<string>()
    for (const [index, entry] of entries.entries()) {
      byId("nfc-status").textContent = `Cracking ${index + 1}/${entries.length}…`
      try {
        const key = await crackMfkey(entry.args)
        if (/^[0-9a-fA-F]{12}$/.test(key)) keys.add(key)
      } catch (error) {
        log(`MFKey: ${errorMessage(error)}`)
      }
    }
    byId("nfc-status").textContent = keys.size
      ? `Recovered ${keys.size} key(s):\n${Array.from(keys).join("\n")}`
      : "No keys were recovered."
    if (keys.size) {
      const path = "/ext/nfc/assets/mf_classic_dict_user.nfc"
      const existing = await safe(
        () => bridge.call<number[]>("storage.read", { path }),
        ""
      )
      const dictionary = new Set(
        (existing ? new TextDecoder().decode(Uint8Array.from(existing)) : "")
          .split(/\r?\n/)
          .filter(Boolean)
      )
      keys.forEach((key) => dictionary.add(key))
      await bridge.call("storage.write", {
        path,
        data: Array.from(new TextEncoder().encode(Array.from(dictionary).join("\n")))
      })
      showToast("Recovered keys added to the Flipper user dictionary")
    }
  })
  byId<HTMLInputElement>("nfc-dump-file").addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    dumpName = file.name
    byId<HTMLTextAreaElement>("nfc-editor").value =
      file.name.endsWith(".nfc")
        ? await file.text()
        : new Uint8Array(await file.arrayBuffer()).reduce(
            (text, byte) => text + byte.toString(16).padStart(2, "0") + " ",
            ""
          )
  })
  button("nfc-validate").addEventListener("click", () => {
    const errors = validateNfcDump(byId<HTMLTextAreaElement>("nfc-editor").value)
    showToast(errors.length ? errors.join(" ") : "NFC dump is valid", errors.length ? "error" : "info")
  })
  button("nfc-save").addEventListener("click", async () => {
    const errors = validateNfcDump(byId<HTMLTextAreaElement>("nfc-editor").value)
    if (errors.length) throw new Error(errors.join(" "))
    const name = dumpName || "edited.nfc"
    await bridge.call("storage.write", {
      path: `/ext/nfc/${name}`,
      data: Array.from(
        new TextEncoder().encode(byId<HTMLTextAreaElement>("nfc-editor").value)
      )
    })
    showToast(`Saved ${name}`)
  })
  button("nfc-emulate").addEventListener("click", async () => {
    const path = `/ext/nfc/${dumpName || "edited.nfc"}`
    await bridge.call("app.start", { name: "NFC", args: "RPC" })
    await new Promise((resolve) => setTimeout(resolve, 250))
    await bridge.call("app.load", { path })
  })
}

async function setupPulseView(): Promise<void> {
  byId("view-pulse").innerHTML = `
    <p class="eyebrow">Sub-GHz capture analysis</p><h1>Pulse plotter</h1>
    <div class="toolbar">
      <label class="button">Open .sub<input id="pulse-file" type="file" accept=".sub" hidden></label>
      <button id="pulse-fit" class="button">Fit</button>
    </div>
    <div class="card"><div class="plot"><canvas id="pulse-canvas"></canvas></div>
    <p id="pulse-meta">Import a Flipper Sub-GHz RAW file to inspect its pulse train.</p></div>`
  let capture: ReturnType<typeof parsePulseFile> | undefined
  byId<HTMLInputElement>("pulse-file").addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    capture = parsePulseFile(await file.text())
    drawPulsePlot(byId<HTMLCanvasElement>("pulse-canvas"), capture)
    byId("pulse-meta").textContent =
      `${capture.count} samples${capture.frequency ? ` · ${capture.frequency} Hz` : ""}`
  })
  button("pulse-fit").addEventListener("click", () => {
    if (capture) drawPulsePlot(byId<HTMLCanvasElement>("pulse-canvas"), capture)
  })
}

async function setupInfraredView(): Promise<void> {
  byId("view-infrared").innerHTML = `
    <p class="eyebrow">Infrared remotes</p><h1>Remote library and blaster</h1>
    <div class="toolbar">
      <label class="button">Open .ir<input id="ir-file" type="file" accept=".ir" hidden></label>
      <button id="ir-save" class="button">Save to Flipper</button>
      <button id="ir-library" class="button button--primary">Browse Flipper IRDB</button>
      <button id="ir-download-current" class="button">Download edited .ir</button>
    </div>
    <label class="stack-label">Library search<input id="ir-search" placeholder="TV/Sony/..."></label>
    <div class="panel-grid">
      <section class="card"><h2>Library</h2><div id="ir-library-list" class="activity-log"><p>Load a local file or browse the official library.</p></div></section>
      <section class="card"><h2 id="ir-title">Remote buttons</h2><div id="ir-buttons" class="grid-cards"></div></section>
    </div>`
  let name = "Remote"
  const render = () => {
    byId("ir-title").textContent = name
    const container = byId("ir-buttons")
    container.replaceChildren()
    for (const signal of infraredSignals) {
      const control = document.createElement("button")
      control.className = "remote-button"
      control.textContent = signal.name
      control.addEventListener("click", async () => {
        requireConnection()
        const path = `/ext/infrared/${safeFileName(name)}.ir`
        await bridge.call("storage.write", {
          path,
          data: Array.from(
            new TextEncoder().encode(
              serializeInfraredFile([signal], `${name}-${signal.name}`)
            )
          )
        })
        await bridge.call("app.start", { name: "Infrared", args: "RPC" })
        await new Promise((resolve) => setTimeout(resolve, 250))
        await bridge.call("app.load", { path })
      })
      container.append(control)
    }
  }
  byId<HTMLInputElement>("ir-file").addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    name = file.name.replace(/\.ir$/i, "")
    infraredSignals = parseInfraredFile(await file.text())
    render()
  })
  button("ir-save").addEventListener("click", async () => {
    requireConnection()
    await bridge.call("storage.mkdir", { path: "/ext/infrared" }).catch(() => undefined)
    await bridge.call("storage.write", {
      path: `/ext/infrared/${safeFileName(name)}.ir`,
      data: Array.from(
        new TextEncoder().encode(serializeInfraredFile(infraredSignals, name))
      )
    })
    showToast("Infrared remote saved to the Flipper")
  })
  button("ir-download-current").addEventListener("click", () => {
    saveDownload(
      new Blob([serializeInfraredFile(infraredSignals, name)], { type: "text/plain" }),
      `${safeFileName(name)}.ir`
    )
  })
  button("ir-library").addEventListener("click", () => void loadInfraredLibrary())
}

async function loadInfraredLibrary(): Promise<void> {
  await bridge.requireHostPermission("https://api.github.com/*")
  await bridge.requireHostPermission("https://raw.githubusercontent.com/*")
  const response = await fetch(
    "https://api.github.com/repos/flipperdevices/Flipper-IRDB/git/trees/main?recursive=1"
  )
  if (!response.ok) throw new Error(`IRDB returned ${response.status}`)
  const data = (await response.json()) as { tree: Array<{ path: string; type: string }> }
  const list = byId("ir-library-list")
  list.replaceChildren()
  const entries = data.tree
    .filter((entry) => entry.type === "blob" && entry.path.endsWith(".ir"))
    .filter((entry) =>
      entry.path.toLowerCase().includes(
        byId<HTMLInputElement>("ir-search").value.toLowerCase()
      )
    )
    .slice(0, 250)
  for (const entry of entries) {
    const control = document.createElement("button")
    control.className = "button"
    control.textContent = entry.path
    control.addEventListener("click", async () => {
      const raw = await fetch(
        `https://raw.githubusercontent.com/flipperdevices/Flipper-IRDB/main/${encodeURI(entry.path)}`
      )
      if (!raw.ok) throw new Error(`Unable to open ${entry.path}`)
      infraredSignals = parseInfraredFile(await raw.text())
      byId("ir-title").textContent = entry.path.split("/").pop() ?? entry.path
      const container = byId("ir-buttons")
      container.replaceChildren()
      for (const signal of infraredSignals) {
        const button = document.createElement("button")
        button.className = "remote-button"
        button.textContent = signal.name
        button.addEventListener("click", async () => {
          requireConnection()
          const remoteName = entry.path.split("/").pop()?.replace(/\.ir$/i, "") ?? "Remote"
          const path = `/ext/infrared/${safeFileName(remoteName)}-${safeFileName(signal.name)}.ir`
          await bridge.call("storage.mkdir", { path: "/ext/infrared" }).catch(() => undefined)
          await bridge.call("storage.write", {
            path,
            data: Array.from(
              new TextEncoder().encode(serializeInfraredFile([signal], remoteName))
            )
          })
          await bridge.call("app.start", { name: "Infrared", args: "RPC" })
          await new Promise((resolve) => setTimeout(resolve, 250))
          await bridge.call("app.load", { path })
        })
        container.append(button)
      }
    })
    list.append(control)
  }
  if (!entries.length) list.textContent = "No library entries match that search."
}

async function setupAppsView(): Promise<void> {
  byId("view-apps").innerHTML = `
    <div class="section-heading"><div><p class="eyebrow">Flipper Application Catalog</p><h1>Install apps</h1></div>
    <button id="apps-refresh" class="button button--primary">Refresh catalog</button></div>
    <div id="apps-list" class="grid-cards"><p class="card">Load the official catalog to browse compatible apps.</p></div>`
  button("apps-refresh").addEventListener("click", () => void refreshCatalog())
}

async function refreshCatalog(): Promise<void> {
  const apps = await safe(() => getCatalogApps(bridge), "Unable to load the app catalog")
  if (!apps) return
  const list = byId("apps-list")
  list.replaceChildren()
  for (const app of apps) {
    const card = document.createElement("article")
    card.className = "card"
    const description = document.createElement("p")
    description.textContent = app.shortDescription ?? ""
    const title = document.createElement("h2")
    title.textContent = app.name
    const install = document.createElement("button")
    install.className = "button button--primary"
    install.textContent = "Install"
    install.addEventListener("click", async () => {
      const device = requireConnection()
      install.disabled = true
      try {
        await bridge.withDeviceActivity(() => installCatalogApp(bridge, app, device))
        showToast(`${app.name} installed`)
        log(`Installed catalog app ${app.name}`)
      } finally {
        install.disabled = false
      }
    })
    card.append(title, description, install)
    list.append(card)
  }
}

function renderFirmware(): void {
  const channelSelect = byId<HTMLSelectElement>("firmware-channel")
  const versionSelect = byId<HTMLSelectElement>("firmware-version")
  const previous = versionSelect.value
  const device = connection.status === "connected" ? connection.device : undefined
  const target = device?.firmware?.target
  const versions = compatibleFirmwareVersions(firmwareChannels, channelSelect.value, target)
  versionSelect.replaceChildren()
  for (const version of versions) {
    const option = document.createElement("option")
    option.value = version.version
    option.textContent = `${version.version} · ${new Date(version.timestamp * 1000).toLocaleDateString()}`
    versionSelect.append(option)
  }
  if (versions.some((version) => version.version === previous)) versionSelect.value = previous
  const selected = versions.find((version) => version.version === versionSelect.value)
  const channelLabel = channelSelect.selectedOptions[0]?.textContent ?? "Unknown"
  byId("firmware-selected").textContent = selected ? `${channelLabel} · ${selected.version}` : `${channelLabel} · Unavailable`
  const local = byId<HTMLInputElement>("firmware-file").files?.[0]
  button("firmware-install").disabled = firmwareBusy || firmwareAwaitingReboot || !device ||
    (!local && (firmwareState !== "ready" || !selected))
  button("firmware-refresh").disabled = firmwareBusy
  button("firmware-inspect").disabled = firmwareBusy
  channelSelect.disabled = firmwareBusy
  versionSelect.disabled = firmwareBusy
  byId<HTMLInputElement>("firmware-file").disabled = firmwareBusy
  const comparison = firmwareChannelStatus(device?.firmware, selected?.version, channelSelect.value)
  button("firmware-install").textContent = local ? "Install from file" :
    comparison === "Your firmware is up to date."
      ? "Reinstall firmware" : "Install firmware"
  byId("firmware-status").textContent = firmwareAwaitingReboot ? "Waiting for Flipper to reboot." :
    !device ? "Connect a Flipper to install firmware." :
    firmwareState === "loading" ? "Checking for updates…" :
      firmwareState === "error" ? `Unable to check for updates: ${firmwareError}` :
    firmwareState === "idle" ? "Check for firmware updates." :
      !target ? "Device target is unknown. Remote firmware cannot be selected." :
        !selected ? "No compatible release is available in this channel." :
          comparison
}

async function loadFirmware(requestPermission: boolean): Promise<void> {
    const revision = ++firmwareRevision
    firmwareState = "loading"
    renderFirmware()
    try {
      const channels = await getFirmwareChannels(bridge, requestPermission)
      if (revision !== firmwareRevision) return
      firmwareChannels = channels
      firmwareState = "ready"
      renderFirmware()
    } catch (error) {
      if (revision !== firmwareRevision) return
      firmwareState = "error"
      firmwareError = errorMessage(error)
      renderFirmware()
      log(`Firmware check failed: ${firmwareError}`)
    }
}

async function autoCheckFirmware(): Promise<void> {
  try {
    const granted = await chrome.permissions.contains({ origins: ["https://update.flipperzero.one/*"] })
    if (granted && firmwareState !== "loading") await loadFirmware(false)
  } catch (error) {
    showToast(`Unable to check firmware permission: ${errorMessage(error)}`, "error")
  }
}

function setupFirmware(): void {
  const channel = byId<HTMLSelectElement>("firmware-channel")
  const version = byId<HTMLSelectElement>("firmware-version")
  const file = byId<HTMLInputElement>("firmware-file")
  channel.addEventListener("change", () => {
    version.replaceChildren()
    renderFirmware()
  })
  version.addEventListener("change", renderFirmware)
  file.addEventListener("change", renderFirmware)
  button("firmware-refresh").addEventListener("click", () => void loadFirmware(true))
  button("firmware-inspect").addEventListener("click", () => void safe(async () => {
    const local = file.files?.[0]
    if (!local) throw new Error("Choose a .tgz firmware bundle")
    const entries = await extractBundleForInspection(local)
    byId("firmware-output").textContent = entries.map((entry) => entry.path).join("\n")
  }, "Unable to inspect firmware"))
  button("firmware-install").addEventListener("click", () => void safe(async () => {
    const device = requireConnection()
    const revision = connectionRevision
    const local = file.files?.[0]
    const selected = firmwareChannels.find((entry) => entry.id === channel.value)
      ?.versions.find((entry) => entry.version === version.value)
    const remote = selected?.files.find((entry) =>
      entry.type === "update_tgz" && entry.target === device.firmware?.target
    )
    if (!local && !remote) throw new Error("No compatible firmware file is available")
    if (!confirm("Stop the active Flipper workflow and install this firmware?")) return
    firmwareBusy = true
    renderFirmware()
    let started = false
    try {
      await overviewScreen.hide()
      if (connectionRevision !== revision || connection.status !== "connected") {
        throw new Error("The Flipper connection changed before the update started")
      }
      byId("firmware-output").textContent = "Staging update…\n"
      await bridge.withFirmwareActivity(() => {
        if (connectionRevision !== revision || connection.status !== "connected") {
          throw new Error("The Flipper connection changed before the update started")
        }
        return installFirmware(
          bridge,
          local ?? remote!.url,
          device,
          local ? undefined : remote?.sha256,
          (completed, total, label) => {
            byId("firmware-output").textContent =
              `${completed}/${total} ${label}\n` + byId("firmware-output").textContent
          }
        )
      })
      started = true
      firmwareAwaitingReboot = connection.status === "connected" && connectionRevision === revision
      const autoReconnect = byId<HTMLInputElement>("auto-reconnect").checked
      showToast(device.transport === "serial" && autoReconnect
        ? "Firmware update started. FlipperDock will reconnect after reboot."
        : "Firmware update started. Reconnect manually after reboot.")
    } finally {
      firmwareBusy = false
      renderFirmware()
      if ((!started || connectionRevision !== revision) && currentView === "dashboard" && connection.status === "connected") {
        void overviewScreen.show().catch(() => undefined)
      }
    }
  }, "Unable to install firmware"))
  void autoCheckFirmware()
}

function saveDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

function normalizeRoot(path: string): string {
  const normalized = `/${path.split("/").filter(Boolean).join("/")}`
  return normalized === "/int" || normalized.startsWith("/int/")
    ? normalized
    : normalized === "/ext" || normalized.startsWith("/ext/")
      ? normalized
      : "/ext"
}

function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9_.-]/g, "_")
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  const units = ["KB", "MB", "GB", "TB"]
  let amount = value / 1024
  let unit = units[0]!
  for (let index = 1; index < units.length && amount >= 1024; index++) {
    amount /= 1024
    unit = units[index]!
  }
  return `${amount.toFixed(amount >= 10 ? 0 : 1)} ${unit}`
}

function escapeHtml(value: string): string {
  const div = document.createElement("div")
  div.textContent = value
  return div.innerHTML
}

button("connect-button").addEventListener("click", () => void safe(connect, "Connection failed"))
button("manual-connect-button").addEventListener("click", () => void safe(() => connect(true), "Connection failed"))
button("alert-button").addEventListener("click", () =>
  void safe(async () => {
    await bridge.call("device.alert")
    showToast("Alert played on Flipper")
  }, "Unable to play alert")
)
button("mount-button").addEventListener("click", () => void mountFiles())
button("clear-log-button").addEventListener("click", () => byId("activity-log").replaceChildren())
button("overview-screen-button").addEventListener("click", () =>
  document.querySelector<HTMLButtonElement>("[data-view='remote']")?.click()
)
button("device-details-button").addEventListener("click", () => {
  const device = requireConnection()
  const content = byId("device-details-content")
  content.replaceChildren()
  const sections: Array<[string, Array<[string, string]>]> = [
    ["Flipper Device", [["Name", device.name], ["Transport", device.transport]]],
    ["Firmware", []],
    ["Radio Stack", []],
    ["Storage", (device.storage ?? []).map((root) =>
      [root.label, `${formatBytes(root.total - root.free)} used / ${formatBytes(root.total)}`]
    )],
    ["Power", Object.entries(device.power ?? {})],
    ["Other", []]
  ]
  if (device.protobufVersion) {
    sections[1]![1].push(["Protobuf version", `${device.protobufVersion.major}.${device.protobufVersion.minor}`])
  }
  for (const [key, value] of Object.entries(device.hardware ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (key === "hardware_name" || key === "dev_name") continue
    const index = key.startsWith("firmware_") ? 1 : key.startsWith("radio_") ? 2 :
      key.startsWith("hardware_") ? 0 : 5
    sections[index]![1].push([key.replace(/_/g, " "), value])
  }
  for (const [title, values] of sections) {
    if (!values.length) continue
    const heading = document.createElement("h3")
    heading.textContent = title
    const list = document.createElement("dl")
    list.className = "info-list"
    for (const [label, value] of values) {
      const row = document.createElement("div")
      const term = document.createElement("dt")
      const description = document.createElement("dd")
      term.textContent = label.replace(/_/g, " ")
      description.textContent = value
      row.append(term, description)
      list.append(row)
    }
    content.append(heading, list)
  }
  byId<HTMLDialogElement>("device-details-dialog").showModal()
})

bridge.onEvent((event, detail) => {
  if (event === "connection-state") {
    connectionRevision++
    updateConnection(detail as ConnectionState)
  }
})

setupNavigation()
setupFirmware()
void overviewScreen.show().catch(() => undefined)
window.addEventListener("flipperdock-pairing", (event) => {
  const detail = (event as CustomEvent<{ message?: string }>).detail
  if (detail.message) showToast(detail.message)
})
const autoReconnectInput = byId<HTMLInputElement>("auto-reconnect")
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[AUTO_RECONNECT_KEY]) {
    autoReconnectSettingRevision++
    autoReconnectInput.checked = changes[AUTO_RECONNECT_KEY].newValue !== false
  }
})
autoReconnectInput.addEventListener("change", () => {
  void chrome.storage.local.set({ [AUTO_RECONNECT_KEY]: autoReconnectInput.checked }).catch((error: unknown) => {
    autoReconnectInput.checked = !autoReconnectInput.checked
    showToast(`Unable to save auto-reconnect setting: ${errorMessage(error)}`, "error")
  })
})
void (async () => {
  const settingRevision = autoReconnectSettingRevision
  const stored = await chrome.storage.local.get(AUTO_RECONNECT_KEY)
  if (settingRevision === autoReconnectSettingRevision) {
    autoReconnectInput.checked = stored[AUTO_RECONNECT_KEY] !== false
  }
  autoReconnectInput.disabled = false
  const revision = connectionRevision
  const state = await bridge.call<ConnectionState>("connection.startAutoReconnect")
  if (revision === connectionRevision) updateConnection(state)
})().catch((error: unknown) => showToast(`Unable to initialize auto-reconnect: ${errorMessage(error)}`, "error"))
window.addEventListener("error", (event) => showToast(event.message, "error"))
window.addEventListener("unhandledrejection", (event) =>
  showToast(errorMessage(event.reason), "error")
)

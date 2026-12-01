import updatingImageUrl from "./assets/flipper-screen-updating.png"
import { createRoot, type Root } from "react-dom/client"
import { cacheBytes, clearCache, listCachedFiles } from "./data/cache"
import {
  extractBundleForInspection,
  compatibleFirmwareVersions,
  firmwareChannelStatus,
  getFirmwareChannels,
  installFirmware,
  type FirmwareChannel
} from "./features/firmware"
import { errorMessage } from "./shared/errors"
import { AUTO_MOUNT_KEY, AUTO_RECONNECT_KEY, BACKGROUND_RECONNECT_KEY } from "./shared/settings"
import { preferredStorageRoot } from "./shared/storage-root"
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
import { AppsView } from "./ui/apps"
import { DeviceDetailSections, FileRows, InfraredLibraryButtons, InfraredSignalButtons } from "./ui/components/view-components"
import type { DeviceDetailSection, FileAction } from "./ui/components/view-components"

const bridge = new FlipperBridge()
let connection: ConnectionState = { status: "disconnected" }
let currentPath = "/ext"
let currentFiles: FlipperFile[] = []
let infraredSignals: InfraredSignal[] = []
let infraredName = "Remote"
let infraredLibraryEntries: string[] = []
let fileRowsRoot: Root | undefined
let infraredButtonsRoot: Root | undefined
let infraredLibraryRoot: Root | undefined
let detailsRoot: Root | undefined
const initializedViews = new Set<string>()
let consoleView: ConsoleView | undefined
let remoteView: RemoteView | undefined
let appsView: AppsView | undefined
let currentView = "dashboard"
let navigationRevision = 0
let connectionRevision = 0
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

function showLoadingToast(message: string): { update(message: string): void; close(): void } {
  const toast = document.createElement("div")
  toast.className = "toast toast--loading"
  toast.setAttribute("role", "status")
  const spinner = document.createElement("span")
  spinner.className = "spinner"
  spinner.setAttribute("aria-hidden", "true")
  const text = document.createElement("span")
  text.textContent = message
  toast.append(spinner, text)
  byId("toast-region").append(toast)
  return { update: (next) => { text.textContent = next }, close: () => toast.remove() }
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
  button("overview-screen-button").disabled = next.status !== "connected"
  if (next.status !== "connected") firmwareAwaitingReboot = false
  consoleView?.connectionChanged(next)
  remoteView?.connectionChanged(next)
  appsView?.connectionChanged(next)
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
    if (!firmwareBusy) hideFirmwareProgress()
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
  detailsRoot?.render(null)
  byId("device-summary").textContent =
    "Connect a Flipper Zero over USB or Bluetooth to begin."
  currentPath = "/ext"
  currentFiles = []
  renderFiles([])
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
  byId("device-summary").textContent = `is connected through ${device.transport === "bluetooth" ? "Bluetooth" : "USB"}.`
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
  const state = await bridge.connect(transport)
  log(`Connected to ${state.device?.name ?? "Flipper Zero"}`)
}

function setupNavigation(): void {
  window.addEventListener("flipperdock:navigate", async (event) => {
      const revision = ++navigationRevision
      const view = (event as CustomEvent<unknown>).detail
      if (typeof view !== "string" || !views.has(view)) return
      if (currentView === "dashboard" && view !== "dashboard") {
        await overviewScreen.hide()
      }
      if (currentView === "console" && view !== "console") {
        await consoleView?.hide()
      }
      if (currentView === "remote" && view !== "remote") {
        await remoteView?.hide()
      }
      if (currentView === "apps" && view !== "apps") {
        appsView?.hide()
      }
      if (revision !== navigationRevision) return
      currentView = view
      window.dispatchEvent(new CustomEvent("flipperdock:view-change", { detail: view }))
      if (!initializedViews.has(view)) {
        initializedViews.add(view)
        await initializeView(view)
      }
      if (revision !== navigationRevision) return
      if (view === "files") void refreshFiles()
      if (view === "console") void consoleView?.show()
      else if (view === "remote") void remoteView?.show()
      else {
        if (view === "apps") void appsView?.show()
        if (view === "dashboard" && !firmwareBusy) void overviewScreen.show().catch(() => undefined)
        byId("content").focus()
      }
  })
}

const views = new Set(["dashboard", "files", "console", "remote", "nfc", "pulse", "infrared", "apps"])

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
  fileRowsRoot ??= createRoot(byId<HTMLTableSectionElement>("files-list"))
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
  const body = document.getElementById("files-list") as HTMLTableSectionElement | null
  if (!body) return
  fileRowsRoot ??= createRoot(body)
  fileRowsRoot.render(
    <FileRows
      files={files}
      formatBytes={formatBytes}
      onAction={(file, action: FileAction) => void fileAction(file, action)}
      onOpen={(file) => {
        currentPath = file.path
        void refreshFiles()
      }}
    />
  )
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
  const root = preferredStorageRoot(device)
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
  infraredButtonsRoot ??= createRoot(byId("ir-buttons"))
  infraredLibraryRoot ??= createRoot(byId("ir-library-list"))
  byId<HTMLInputElement>("ir-file").addEventListener("change", async (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    infraredName = file.name.replace(/\.ir$/i, "")
    infraredSignals = parseInfraredFile(await file.text())
    byId("ir-title").textContent = infraredName
    renderInfraredButtons()
  })
  button("ir-save").addEventListener("click", async () => {
    requireConnection()
    await bridge.call("storage.mkdir", { path: "/ext/infrared" }).catch(() => undefined)
    await bridge.call("storage.write", {
      path: `/ext/infrared/${safeFileName(infraredName)}.ir`,
      data: Array.from(
        new TextEncoder().encode(serializeInfraredFile(infraredSignals, infraredName))
      )
    })
    showToast("Infrared remote saved to the Flipper")
  })
  button("ir-download-current").addEventListener("click", () => {
    saveDownload(
      new Blob([serializeInfraredFile(infraredSignals, infraredName)], { type: "text/plain" }),
      `${safeFileName(infraredName)}.ir`
    )
  })
  button("ir-library").addEventListener("click", () => void loadInfraredLibrary())
}

function renderInfraredButtons(): void {
  infraredButtonsRoot?.render(
    <InfraredSignalButtons signals={infraredSignals} onSelect={(signal) => void sendInfraredSignal(signal, infraredName, false)} />
  )
}

async function sendInfraredSignal(signal: InfraredSignal, remoteName: string, fromLibrary: boolean): Promise<void> {
  requireConnection()
  const path = fromLibrary
    ? `/ext/infrared/${safeFileName(remoteName)}-${safeFileName(signal.name)}.ir`
    : `/ext/infrared/${safeFileName(remoteName)}.ir`
  if (fromLibrary) await bridge.call("storage.mkdir", { path: "/ext/infrared" }).catch(() => undefined)
  await bridge.call("storage.write", {
    path,
    data: Array.from(new TextEncoder().encode(serializeInfraredFile(
      [signal],
      fromLibrary ? remoteName : `${remoteName}-${signal.name}`
    )))
  })
  await bridge.call("app.start", { name: "Infrared", args: "RPC" })
  await new Promise((resolve) => setTimeout(resolve, 250))
  await bridge.call("app.load", { path })
}

async function loadInfraredLibrary(): Promise<void> {
  await bridge.requireHostPermission("https://api.github.com/*")
  await bridge.requireHostPermission("https://raw.githubusercontent.com/*")
  const response = await fetch(
    "https://api.github.com/repos/flipperdevices/Flipper-IRDB/git/trees/main?recursive=1"
  )
  if (!response.ok) throw new Error(`IRDB returned ${response.status}`)
  const data = (await response.json()) as { tree: Array<{ path: string; type: string }> }
  infraredLibraryEntries = data.tree
    .filter((entry) => entry.type === "blob" && entry.path.endsWith(".ir"))
    .filter((entry) =>
      entry.path.toLowerCase().includes(
        byId<HTMLInputElement>("ir-search").value.toLowerCase()
      )
    )
    .slice(0, 250)
    .map((entry) => entry.path)
  infraredLibraryRoot?.render(
    <InfraredLibraryButtons entries={infraredLibraryEntries} onSelect={(path) => void openInfraredLibraryEntry(path)} />
  )
}

async function openInfraredLibraryEntry(path: string): Promise<void> {
  const raw = await fetch(
    `https://raw.githubusercontent.com/flipperdevices/Flipper-IRDB/main/${encodeURI(path)}`
  )
  if (!raw.ok) throw new Error(`Unable to open ${path}`)
  infraredSignals = parseInfraredFile(await raw.text())
  infraredName = path.split("/").pop()?.replace(/\.ir$/i, "") ?? "Remote"
  byId("ir-title").textContent = infraredName
  infraredButtonsRoot?.render(
    <InfraredSignalButtons signals={infraredSignals} onSelect={(signal) => void sendInfraredSignal(signal, infraredName, true)} />
  )
}

async function setupAppsView(): Promise<void> {
  appsView = new AppsView(bridge, byId("apps-react-root"), (message, error) => {
    showToast(message, error ? "error" : "info")
    log(message)
  }, () => document.querySelector<HTMLButtonElement>("[data-view='remote']")?.click(), showLoadingToast)
  appsView.connectionChanged(connection)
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
      setFirmwareProgress(0, 1, "Preparing update…")
      await overviewScreen.showPlaceholder(updatingImageUrl, "Updating firmware…").catch(() => undefined)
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
            setFirmwareProgress(completed, total, label)
            overviewScreen.setStatus(`Updating firmware… ${completed}/${total}`)
            byId("firmware-output").textContent =
              `${completed}/${total} ${label}\n` + byId("firmware-output").textContent
          }
        )
      })
      started = true
      setFirmwareProgress(1, 1, "Rebooting into update mode…", true)
      firmwareAwaitingReboot = connection.status === "connected" && connectionRevision === revision
      const autoReconnect = byId<HTMLInputElement>("auto-reconnect").checked
      showToast(autoReconnect
        ? "Firmware update started. FlipperDock will reconnect after reboot."
        : "Firmware update started. Reconnect manually after reboot.")
    } finally {
      firmwareBusy = false
      if (!started) hideFirmwareProgress()
      renderFirmware()
      if ((!started || connectionRevision !== revision) && currentView === "dashboard" && connection.status === "connected") {
        void overviewScreen.show().catch(() => undefined)
      }
    }
  }, "Unable to install firmware"))
  void autoCheckFirmware()
}

function setFirmwareProgress(completed: number, total: number, label: string, indeterminate = false): void {
  const percent = Math.round((completed / Math.max(total, 1)) * 100)
  const panel = byId("firmware-progress")
  panel.hidden = false
  panel.classList.toggle("firmware-progress--indeterminate", indeterminate)
  byId("firmware-progress-fill").style.width = `${percent}%`
  byId("firmware-progress-label").textContent = label
  byId("firmware-progress-percent").textContent = indeterminate ? "" : `${percent}%`
  panel.querySelector("[role='progressbar']")?.setAttribute("aria-valuenow", String(percent))
}

function hideFirmwareProgress(): void {
  byId("firmware-progress").hidden = true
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

button("connect-button").addEventListener("click", () => void safe(connect, "Connection failed"))
button("manual-connect-button").addEventListener("click", () => void safe(() => connect(true), "Connection failed"))
button("alert-button").addEventListener("click", () =>
  void safe(async () => {
    await bridge.call("device.alert")
    showToast("Alert played on Flipper")
  }, "Unable to play alert")
)
button("mount-button").addEventListener("click", () => void mountFiles())
button("activity-button").addEventListener("click", () => {
  byId<HTMLDialogElement>("activity-dialog").showModal()
})
button("clear-log-button").addEventListener("click", () => byId("activity-log").replaceChildren())
button("overview-screen-button").addEventListener("click", () => {
  if (connection.status === "connected") {
    document.querySelector<HTMLButtonElement>("[data-view='remote']")?.click()
  }
})
button("device-details-button").addEventListener("click", () => {
  const device = requireConnection()
  const content = byId("device-details-content")
  const sections: DeviceDetailSection[] = [
    { title: "Flipper Device", values: [["Name", device.name], ["Transport", device.transport]] },
    { title: "Firmware", values: [] },
    { title: "Radio Stack", values: [] },
    { title: "Storage", values: (device.storage ?? []).map((root) =>
      [root.label, `${formatBytes(root.total - root.free)} used / ${formatBytes(root.total)}`]
    ) },
    { title: "Power", values: Object.entries(device.power ?? {}) },
    { title: "Other", values: [] }
  ]
  if (device.protobufVersion) {
    sections[1]!.values.push(["Protobuf version", `${device.protobufVersion.major}.${device.protobufVersion.minor}`])
  }
  for (const [key, value] of Object.entries(device.hardware ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (key === "hardware_name" || key === "dev_name") continue
    const index = key.startsWith("firmware_") ? 1 : key.startsWith("radio_") ? 2 :
      key.startsWith("hardware_") ? 0 : 5
    sections[index]!.values.push([key, value])
  }
  detailsRoot ??= createRoot(content)
  detailsRoot.render(<DeviceDetailSections sections={sections} />)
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
const settingsInputs = [
  [AUTO_RECONNECT_KEY, autoReconnectInput],
  [BACKGROUND_RECONNECT_KEY, byId<HTMLInputElement>("background-reconnect")],
  [AUTO_MOUNT_KEY, byId<HTMLInputElement>("auto-mount")]
] as const
const settingRevisions = new Map<string, number>()
button("settings-button").addEventListener("click", () => {
  byId<HTMLDialogElement>("settings-dialog").showModal()
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return
  for (const [key, input] of settingsInputs) {
    if (!changes[key]) continue
    settingRevisions.set(key, (settingRevisions.get(key) ?? 0) + 1)
    input.checked = changes[key].newValue !== false
  }
})
for (const [key, input] of settingsInputs) {
  input.addEventListener("change", () => {
    const checked = input.checked
    const revision = settingRevisions.get(key) ?? 0
    void chrome.storage.local.set({ [key]: checked }).catch((error: unknown) => {
      if ((settingRevisions.get(key) ?? 0) === revision) input.checked = !checked
      showToast(`Unable to save setting: ${errorMessage(error)}`, "error")
    })
  })
}
void (async () => {
  const revisions = new Map(settingRevisions)
  const stored = await chrome.storage.local.get(settingsInputs.map(([key]) => key))
  for (const [key, input] of settingsInputs) {
    if ((revisions.get(key) ?? 0) === (settingRevisions.get(key) ?? 0)) input.checked = stored[key] !== false
    input.disabled = false
  }
  const revision = connectionRevision
  const state = await bridge.call<ConnectionState>("connection.startAutoReconnect")
  if (revision === connectionRevision) updateConnection(state)
})().catch((error: unknown) => showToast(`Unable to initialize auto-reconnect: ${errorMessage(error)}`, "error"))
window.addEventListener("error", (event) => showToast(event.message, "error"))
window.addEventListener("unhandledrejection", (event) =>
  showToast(errorMessage(event.reason), "error")
)

import updatingImageUrl from "./assets/flipper-screen-updating.png"
import { createRoot, type Root } from "react-dom/client"
import { cacheBytes, clearCache, listCachedFiles } from "./data/cache"
import {
  extractBundleForInspection,
  compatibleFirmwareVersions,
  firmwareChannelStatus,
  getFirmwareChannels,
  installFirmware,
  type FirmwareChannel,
  type FirmwareStatus
} from "./features/firmware"
import { errorMessage } from "./shared/errors"
import { message as i18nText } from "./shared/i18n"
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
import { FlipperBridge } from "./ui/bridge"
import { ArchiveScreen } from "./ui/archive/archive-screen"
import { InfraredScreen } from "./ui/infrared"
import { ConsoleView } from "./ui/console"
import { RemoteView } from "./ui/remote"
import { OverviewScreen } from "./ui/overview-screen"
import { AppsView } from "./ui/apps"
import { DeviceDetailSections, FileRows } from "./ui/components/view-components"
import type { DeviceDetailSection, FileAction } from "./ui/components/view-components"

const bridge = new FlipperBridge()
let connection: ConnectionState = { status: "disconnected" }
let currentPath = "/ext"
let currentFiles: FlipperFile[] = []
let fileRowsRoot: Root | undefined
let infraredRoot: Root | undefined
let archiveRoot: Root | undefined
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
  item.textContent = i18nText("activityEntry", [new Date().toLocaleTimeString(), message])
  byId("activity-log").prepend(item)
}

function requireConnection(): DeviceInfo {
  if (connection.status !== "connected" || !connection.device) {
    throw new Error(i18nText("connectFlipperFirst"))
  }
  return connection.device
}

async function safe<T>(action: () => Promise<T>, fallback: string): Promise<T | undefined> {
  try {
    return await action()
  } catch (error) {
    const message = errorMessage(error)
    showToast(message || fallback, "error")
    log(i18nText("activityError", message || fallback))
    return undefined
  }
}

function updateConnection(next: ConnectionState): void {
  const wasConnected = connection.status === "connected"
  connection = next
  renderInfrared()
  renderArchive()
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
      ? i18nText("connectedDeviceTransport", [next.device?.name ?? "Flipper Zero", next.transport === "bluetooth" ? "Bluetooth" : "USB"])
      : next.message ?? i18nText(next.status === "connecting" ? "connecting" : "disconnected")
  element.querySelector(".status-label")!.textContent = label
  element.setAttribute("aria-label", label)
  element.title = label
  button("connect-button").textContent =
    i18nText(next.status === "connected" ? "disconnect"
      : next.status === "connecting" && !next.reconnecting ? "cancel" : "connect")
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
    i18nText("ui_connect_a_flipper_zero_over_usb_or__37fb40a0")
  currentPath = "/ext"
  currentFiles = []
  renderFiles([])
  const screen = document.getElementById("remote-canvas") as HTMLCanvasElement | null
  screen?.getContext("2d")?.clearRect(0, 0, screen.width, screen.height)
}

function renderDevice(device: DeviceInfo): void {
  const firmware = device.firmware?.version
    ? `${device.firmware.version}${device.firmware.branch && device.firmware.branch !== device.firmware.version ? ` (${device.firmware.branch})` : ""}`
    : i18nText("deviceUnknown")
  const storage = device.storage?.find((root) => root.path === "/ext")
  document.querySelector("[data-info='firmware']")!.textContent = firmware
  document.querySelector("[data-info='build-date']")!.textContent =
    device.firmware?.buildDate ?? i18nText("deviceUnknown")
  document.querySelector("[data-info='hardware']")!.textContent =
    [device.hardware?.["hardware_ver"], device.hardware?.["hardware_target"] && `F${device.hardware["hardware_target"]}`, device.hardware?.["hardware_body"] && `B${device.hardware["hardware_body"]}`, device.hardware?.["hardware_connect"] && `C${device.hardware["hardware_connect"]}`].filter(Boolean).join("") || device.firmware?.target || i18nText("deviceUnknown")
  const radio = ["radio_stack_major", "radio_stack_minor", "radio_stack_sub"].map((key) => device.hardware?.[key])
  document.querySelector("[data-info='radio']")!.textContent =
    radio.every((value) => value !== undefined) ? radio.join(".") : i18nText("deviceUnknown")
  const battery = device.power?.["battery_level"] ?? device.power?.["charge_level"]
  document.querySelector("[data-info='battery']")!.textContent =
    battery === undefined ? i18nText("deviceUnknown") : /^\d+$/.test(battery) ? `${battery}%` : battery
  document.querySelector("[data-info='storage']")!.textContent = storage
    ? i18nText("deviceStorageUsed", [formatBytes(storage.total - storage.free), formatBytes(storage.total)])
    : i18nText("deviceUnavailable")
  byId("dashboard-title").textContent = device.name
  const color = device.hardware?.["hardware_color"]
  byId("overview-illustration").dataset.color =
    color === "1" ? "black" : color === "3" ? "transparent" : "white"
  byId("device-summary").textContent = i18nText("deviceConnectedThrough", device.transport === "bluetooth" ? "Bluetooth" : "USB")
  const roots = device.storage?.map((root) => root.path) ?? []
  button("mount-button").disabled = roots.length === 0
  if (!roots.some((root) => currentPath === root || currentPath.startsWith(`${root}/`))) {
    currentPath = roots.includes("/ext") ? "/ext" : roots.includes("/int") ? "/int" : "/"
  }
}

async function connect(manual = false): Promise<void> {
  if (!manual && (connection.status === "connected" ||
      (connection.status === "connecting" && !connection.reconnecting))) {
    await bridge.call("connection.disconnect")
    return
  }
  const transport = byId<HTMLSelectElement>("transport-select").value as TransportKind
  const state = await bridge.connect(transport, manual)
  log(i18nText("activityConnected", state.device?.name ?? "Flipper Zero"))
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

const views = new Set(["dashboard", "files", "console", "remote", "nfc", "pulse", "archive", "infrared", "apps"])

async function initializeView(view: string): Promise<void> {
  const initializers: Record<string, () => Promise<void>> = {
    files: setupFilesView,
    console: setupConsoleView,
    remote: setupRemoteView,
    nfc: setupNfcView,
    pulse: setupPulseView,
    archive: setupArchiveView,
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
    i18nText("filesListFailed")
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
    if (!confirm(i18nText("filesConfirmDelete", file.name))) return
    await bridge.call("storage.delete", { path: file.path, recursive: file.type === "directory" })
    await refreshFiles()
  } else if (action === "rename") {
    const name = prompt(i18nText("filesNewName"), file.name)?.trim()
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
    i18nText("filesReadFailed", path)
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
  showToast(i18nText(files.length === 1 ? "filesUploadedOne" : "filesUploadedMany", String(files.length)))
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
  showToast(i18nText(completed === 1 ? "filesSynchronizedOne" : "filesSynchronizedMany", String(completed)))
}

async function showCachedFiles(): Promise<void> {
  const cached = await listCachedFiles()
  const lines = cached.length
    ? cached.map((file) => `${file.path} (${formatBytes(file.size)}, ${file.hash.slice(0, 10)})`).join("\n")
    : i18nText("filesCacheEmpty")
  if (confirm(i18nText("filesConfirmClearCache", lines))) {
    await clearCache()
    showToast(i18nText("filesCacheCleared"))
  }
}

async function mountFiles(): Promise<void> {
  const device = requireConnection()
  const root = preferredStorageRoot(device)
  const result = await safe(
    () => bridge.call<{ displayName: string }>("provider.mount", { root }),
    i18nText("filesMountFailed")
  )
  if (result) showToast(i18nText("menuMounted", result.displayName))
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
  if (!app) throw new Error(i18nText("filesNoRemoteApp", extension))
  await bridge.call("app.start", { name: app, args: "RPC" })
  await new Promise((resolve) => setTimeout(resolve, 250))
  await bridge.call("app.load", { path: file.path })
  showToast(i18nText("filesLoadedInRemoteApp", [file.name, app]))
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
      ? i18nText(entries.length === 1 ? "nfcCapturesOne" : "nfcCapturesMany", String(entries.length))
      : i18nText("nfcNoCaptures")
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
    if (!entries.length) throw new Error(i18nText("nfcLoadLogFirst"))
    const keys = new Set<string>()
    for (const [index, entry] of entries.entries()) {
      byId("nfc-status").textContent = i18nText("nfcCracking", [String(index + 1), String(entries.length)])
      try {
        const key = await crackMfkey(entry.args)
        if (/^[0-9a-fA-F]{12}$/.test(key)) keys.add(key)
      } catch (error) {
        log(i18nText("activityMfkeyError", errorMessage(error)))
      }
    }
    byId("nfc-status").textContent = keys.size
      ? i18nText(keys.size === 1 ? "nfcRecoveredOne" : "nfcRecoveredMany", [String(keys.size), Array.from(keys).join("\n")])
      : i18nText("nfcNoneRecovered")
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
      showToast(i18nText("nfcDictionaryUpdated"))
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
    showToast(errors.length ? errors.join(" ") : i18nText("nfcDumpValid"), errors.length ? "error" : "info")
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
    showToast(i18nText("fileSaved", name))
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
    const count = String(capture.count)
    byId("pulse-meta").textContent = capture.frequency
      ? i18nText(capture.count === 1 ? "pulseSampleFrequencyOne" : "pulseSampleFrequencyMany", [count, String(capture.frequency)])
      : i18nText(capture.count === 1 ? "pulseSamplesOne" : "pulseSamplesMany", count)
  })
  button("pulse-fit").addEventListener("click", () => {
    if (capture) drawPulsePlot(byId<HTMLCanvasElement>("pulse-canvas"), capture)
  })
}

async function setupArchiveView(): Promise<void> {
  archiveRoot ??= createRoot(byId("archive-react-root"))
  renderArchive()
}

function renderArchive(): void {
  archiveRoot?.render(<ArchiveScreen bridge={bridge} connection={connection} download={saveDownload} />)
}

async function setupInfraredView(): Promise<void> {
  infraredRoot ??= createRoot(byId("infrared-react-root"))
  renderInfrared()
}

function renderInfrared(): void {
  infraredRoot?.render(<InfraredScreen bridge={bridge} connection={connection} download={saveDownload} />)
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
    option.textContent = i18nText("firmwareVersionDate", [version.version, new Date(version.timestamp * 1000).toLocaleDateString()])
    versionSelect.append(option)
  }
  if (versions.some((version) => version.version === previous)) versionSelect.value = previous
  const selected = versions.find((version) => version.version === versionSelect.value)
  const channelLabel = channelSelect.selectedOptions[0]?.textContent ?? i18nText("deviceUnknown")
  byId("firmware-selected").textContent = i18nText("firmwareSelected", [channelLabel, selected?.version ?? i18nText("deviceUnavailable")])
  const local = byId<HTMLInputElement>("firmware-file").files?.[0]
  button("firmware-install").disabled = firmwareBusy || firmwareAwaitingReboot || !device ||
    (!local && (firmwareState !== "ready" || !selected))
  button("firmware-refresh").disabled = firmwareBusy
  button("firmware-inspect").disabled = firmwareBusy
  channelSelect.disabled = firmwareBusy
  versionSelect.disabled = firmwareBusy
  byId<HTMLInputElement>("firmware-file").disabled = firmwareBusy
  const comparison = firmwareChannelStatus(device?.firmware, selected?.version, channelSelect.value)
  const statusMessages: Record<FirmwareStatus, string> = {
    unknown: "firmwareCannotCompare",
    updateAvailable: "firmwareUpdateAvailable",
    newer: "firmwareInstalledNewer",
    upToDate: "firmwareUpToDate"
  }
  button("firmware-install").textContent = i18nText(local ? "firmwareInstallFromFile" :
    comparison === "upToDate" ? "firmwareReinstall" : "ui_install_firmware_981ce8ed")
  byId("firmware-status").textContent = firmwareAwaitingReboot ? i18nText("firmwareWaitingReboot") :
    !device ? i18nText("firmwareConnectToInstall") :
    firmwareState === "loading" ? i18nText("firmwareChecking") :
      firmwareState === "error" ? i18nText("firmwareCheckFailed", firmwareError) :
    firmwareState === "idle" ? i18nText("firmwareCheckPrompt") :
      !target ? i18nText("firmwareTargetUnknown") :
        !selected ? i18nText("firmwareNoRelease") :
          i18nText(statusMessages[comparison])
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
      log(i18nText("firmwareCheckLogFailed", firmwareError))
    }
}

async function autoCheckFirmware(): Promise<void> {
  try {
    const granted = await chrome.permissions.contains({ origins: ["https://update.flipperzero.one/*"] })
    if (granted && firmwareState !== "loading") await loadFirmware(false)
  } catch (error) {
    showToast(i18nText("firmwarePermissionCheckFailed", errorMessage(error)), "error")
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
    if (!local) throw new Error(i18nText("firmwareChooseBundle"))
    const entries = await extractBundleForInspection(local)
    byId("firmware-output").textContent = entries.map((entry) => entry.path).join("\n")
  }, i18nText("firmwareInspectFailed")))
  button("firmware-install").addEventListener("click", () => void safe(async () => {
    const device = requireConnection()
    const revision = connectionRevision
    const local = file.files?.[0]
    const selected = firmwareChannels.find((entry) => entry.id === channel.value)
      ?.versions.find((entry) => entry.version === version.value)
    const remote = selected?.files.find((entry) =>
      entry.type === "update_tgz" && entry.target === device.firmware?.target
    )
    if (!local && !remote) throw new Error(i18nText("firmwareNoCompatibleFile"))
    if (!confirm(i18nText("firmwareConfirmInstall"))) return
    firmwareBusy = true
    renderFirmware()
    let started = false
    try {
      await overviewScreen.hide()
      if (connectionRevision !== revision || connection.status !== "connected") {
        throw new Error(i18nText("firmwareConnectionChanged"))
      }
      byId("firmware-output").textContent = `${i18nText("firmwareStaging")}\n`
      setFirmwareProgress(0, 1, i18nText("firmwarePreparing"))
      await overviewScreen.showPlaceholder(updatingImageUrl, i18nText("firmwareUpdating")).catch(() => undefined)
      await bridge.withFirmwareActivity(() => {
        if (connectionRevision !== revision || connection.status !== "connected") {
          throw new Error(i18nText("firmwareConnectionChanged"))
        }
        return installFirmware(
          bridge,
          local ?? remote!.url,
          device,
          local ? undefined : remote?.sha256,
          (completed, total, label) => {
            setFirmwareProgress(completed, total, label)
            overviewScreen.setStatus(i18nText("firmwareUpdatingProgress", [String(completed), String(total)]))
            byId("firmware-output").textContent =
              `${i18nText("firmwareOutputProgress", [String(completed), String(total), label])}\n` + byId("firmware-output").textContent
          }
        )
      })
      started = true
      setFirmwareProgress(1, 1, i18nText("firmwareRebooting"), true)
      firmwareAwaitingReboot = connection.status === "connected" && connectionRevision === revision
      const autoReconnect = byId<HTMLInputElement>("auto-reconnect").checked
      showToast(i18nText(autoReconnect ? "firmwareStartedReconnect" : "firmwareStartedManual"))
    } finally {
      firmwareBusy = false
      if (!started) hideFirmwareProgress()
      renderFirmware()
      if ((!started || connectionRevision !== revision) && currentView === "dashboard" && connection.status === "connected") {
        void overviewScreen.show().catch(() => undefined)
      }
    }
  }, i18nText("firmwareInstallFailed")))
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

button("connect-button").addEventListener("click", () => void safe(connect, i18nText("connectionFailed")))
button("manual-connect-button").addEventListener("click", () => void safe(() => connect(true), i18nText("connectionFailed")))
button("alert-button").addEventListener("click", () =>
  void safe(async () => {
    await bridge.call("device.alert")
    showToast(i18nText("alertPlayed"))
  }, i18nText("alertFailed"))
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
    { title: i18nText("detailsDevice"), values: [[i18nText("ui_name_af2afd8a"), device.name], [i18nText("detailsTransport"), i18nText(device.transport === "serial" ? "detailsSerial" : "detailsBluetooth")]] },
    { title: i18nText("ui_firmware_331d4e1f"), values: [] },
    { title: i18nText("detailsRadio"), values: [] },
    { title: i18nText("detailsStorage"), values: (device.storage ?? []).map((root) =>
      [root.label, i18nText("deviceStorageUsed", [formatBytes(root.total - root.free), formatBytes(root.total)])]
    ) },
    { title: i18nText("detailsPower"), values: Object.entries(device.power ?? {}) },
    { title: i18nText("detailsOther"), values: [] }
  ]
  if (device.protobufVersion) {
    sections[1]!.values.push([i18nText("detailsProtobufVersion"), `${device.protobufVersion.major}.${device.protobufVersion.minor}`])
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
      showToast(i18nText("settingsSaveFailed", errorMessage(error)), "error")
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
})().catch((error: unknown) => showToast(i18nText("autoReconnectInitFailed", errorMessage(error)), "error"))
window.addEventListener("error", (event) => showToast(event.message, "error"))
window.addEventListener("unhandledrejection", (event) =>
  showToast(errorMessage(event.reason), "error")
)

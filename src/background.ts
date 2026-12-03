import { errorMessage } from "./shared/errors"
import { message as i18nText } from "./shared/i18n"
import {
  AUTO_MOUNT_KEY, AUTO_RECONNECT_KEY, BACKGROUND_RECONNECT_KEY, LAST_TRANSPORT_KEY,
  RECONNECT_PAUSED_KEY, REMEMBERED_BLUETOOTH_KEY
} from "./shared/settings"
import { preferredStorageRoot } from "./shared/storage-root"
import {
  isFlipperEvent,
  isFlipperRequest,
  type FlipperRequest,
  type FlipperResponse,
  type ConnectionState,
  type TransportKind
} from "./shared/types"
import { FlipperProvider } from "./provider"
import { handleMenuClick, notifyMenu, openViewWindow, registerMenu, updateConnectionMenu } from "./menu"

const OFFSCREEN_URL = "dist/offscreen.html"
const RECONNECT_ALARM = "flipperdock.reconnect"
let offscreenPromise: Promise<void> | undefined

async function ensureOffscreen(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"]
  })
  if (offscreenPromise) {
    await offscreenPromise
    return
  }
  if (contexts.some((context) => context.documentUrl?.endsWith(OFFSCREEN_URL))) {
    return
  }
  if (!offscreenPromise) {
    offscreenPromise = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ["USER_MEDIA"],
      justification:
        "Keeps the Flipper serial or Bluetooth session alive while the app and ChromeOS Files provider perform operations."
    })
  }
  try {
    await offscreenPromise
  } finally {
    offscreenPromise = undefined
  }
}

async function invokeOffscreen(
  message: FlipperRequest
): Promise<FlipperResponse> {
  await ensureOffscreen()
  const response = await chrome.runtime.sendMessage({
    ...message,
    target: "offscreen"
  }) as FlipperResponse | undefined
  if (!response) {
    throw new Error(i18nText("backgroundOffscreenNoResponse"))
  }
  return response
}

let preferenceTransition: Promise<unknown> = Promise.resolve()
const uiPorts = new Set<chrome.runtime.Port>()
function queuePreference<T>(operation: () => Promise<T>): Promise<T> {
  const result = preferenceTransition.then(operation)
  preferenceTransition = result.catch(() => undefined)
  return result
}

async function configureReconnect(forceHost = false): Promise<FlipperResponse | undefined> {
  const stored = await chrome.storage.local.get([
    AUTO_RECONNECT_KEY, BACKGROUND_RECONNECT_KEY, RECONNECT_PAUSED_KEY,
    REMEMBERED_BLUETOOTH_KEY, LAST_TRANSPORT_KEY
  ])
  const background = stored[BACKGROUND_RECONNECT_KEY] !== false
  const enabled = stored[AUTO_RECONNECT_KEY] !== false && (background || uiPorts.size > 0)
  const paused = stored[RECONNECT_PAUSED_KEY] === true
  if (background && enabled && !paused) {
    if (!await chrome.alarms.get(RECONNECT_ALARM)) {
      await chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 })
    }
  } else {
    await chrome.alarms.clear(RECONNECT_ALARM)
  }
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })
  const exists = Boolean(offscreenPromise) || contexts.some((context) => context.documentUrl?.endsWith(OFFSCREEN_URL))
  if (!exists && !forceHost && !(enabled && background && !paused)) return undefined
  const ids: unknown = stored[REMEMBERED_BLUETOOTH_KEY]
  const response = await invokeOffscreen({
    channel: "flipper",
    target: "offscreen",
    id: crypto.randomUUID(),
    method: "connection.configureReconnect",
    params: {
      enabled,
      paused,
      background,
      preferred: stored[LAST_TRANSPORT_KEY] === "bluetooth" ? "bluetooth" : "serial",
      bluetoothIds: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []
    }
  })
  if (response.error) throw new Error(response.error)
  return response
}

function refreshReconnect(forceHost = false): void {
  void queuePreference(() => configureReconnect(forceHost)).catch((error: unknown) => {
    console.error("Unable to configure automatic reconnection", error)
  })
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || (!changes[AUTO_RECONNECT_KEY] && !changes[BACKGROUND_RECONNECT_KEY])) return
  void queuePreference(async () => {
    if (changes[AUTO_RECONNECT_KEY]?.newValue === true) {
      await chrome.storage.local.set({ [RECONNECT_PAUSED_KEY]: false })
    }
    await configureReconnect()
  }).catch((error: unknown) => console.error("Unable to update automatic reconnection", error))
})

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "flipper-ui") return
  uiPorts.add(port)
  refreshReconnect(true)
  port.onDisconnect.addListener(() => {
    uiPorts.delete(port)
    refreshReconnect()
  })
})

chrome.runtime.onStartup.addListener(() => refreshReconnect())
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) refreshReconnect()
})

const provider = new FlipperProvider(async (method, params = {}) => {
  const response = await invokeOffscreen({
    channel: "flipper",
    target: "offscreen",
    id: crypto.randomUUID(),
    method,
    params
  })
  if (response.error) throw new Error(response.error)
  return response.result
})

async function providerState(): Promise<ConnectionState> {
  const response = await invokeOffscreen({
    channel: "flipper", target: "offscreen", id: crypto.randomUUID(), method: "connection.state"
  })
  if (response.error) throw new Error(response.error)
  return response.result as ConnectionState
}

let providerTransition: Promise<unknown> = Promise.resolve()
function queueProvider<T>(operation: () => Promise<T>): Promise<T> {
  const result = providerTransition.then(operation)
  providerTransition = result.catch(() => undefined)
  return result
}

void queueProvider(() => provider.restore()).catch((error) => {
  console.error("Unable to restore Flipper Files mounts", error)
})

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL("dist/app.html") })
})

chrome.runtime.onInstalled.addListener((details) => {
  refreshReconnect()
  void registerMenu().then(() => refreshConnectionMenu()).catch((error: unknown) => {
    console.error("Unable to register extension menu", error)
    void notifyMenu(i18nText("backgroundMenuRegistrationFailed", errorMessage(error))).catch((notificationError: unknown) =>
      console.error("Unable to show FlipperDock notification", notificationError)
    )
  })
  if (details.reason === "install") {
    void chrome.tabs.create({ url: chrome.runtime.getURL("dist/app.html") })
  }
})

chrome.contextMenus.onClicked.addListener((info) => {
  handleMenuClick(info.menuItemId, async (method, params = {}) => {
    if (method.startsWith("provider.")) {
      return queueProvider(() => provider.commandForApp(method, params))
    }
    const response = await invokeOffscreen({
      channel: "flipper", target: "offscreen", id: crypto.randomUUID(), method, params
    })
    if (response.error) throw new Error(response.error)
    return response.result
  }, toggleConnectionFromMenu)
})

let connectionRevision = 0
let manualConnectionRevision = 0
let menuTransition: Promise<unknown> = Promise.resolve()
let menuConnectionPending = false

function queueMenu(operation: () => Promise<void>): Promise<void> {
  const result = menuTransition.then(operation)
  menuTransition = result.catch(() => undefined)
  return result
}

function setConnectionMenu(state: ConnectionState): void {
  void queueMenu(() => updateConnectionMenu(state)).catch((error: unknown) =>
    console.error("Unable to update connection menu", error)
  )
}

async function refreshConnectionMenu(): Promise<void> {
  const revision = connectionRevision
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })
  const state = contexts.some((context) => context.documentUrl?.endsWith(OFFSCREEN_URL))
    ? await providerState() : { status: "disconnected" } satisfies ConnectionState
  await queueMenu(async () => {
    if (revision === connectionRevision) await updateConnectionMenu(state)
  })
}

function manualRequest(method: string, params: Record<string, unknown> = {}): FlipperRequest {
  return { channel: "flipper", target: "background", id: crypto.randomUUID(), method, params }
}

async function changeManualConnection(message: FlipperRequest): Promise<FlipperResponse> {
  if (message.method === "connection.pauseAutoReconnect" || message.method === "connection.disconnect") {
    manualConnectionRevision++
    return queuePreference(async () => {
      await chrome.storage.local.set({ [RECONNECT_PAUSED_KEY]: true })
      const response = await invokeOffscreen(message)
      await configureReconnect()
      return response
    })
  }
  const revision = manualConnectionRevision
  const response = await invokeOffscreen(message)
  if (response.error) return response
  await queuePreference(async () => {
    if (revision !== manualConnectionRevision) throw new Error(i18nText("hostConnectionCancelled"))
    const kind = message.params?.transport as TransportKind
    const stored = await chrome.storage.local.get(REMEMBERED_BLUETOOTH_KEY)
    const existing: unknown = stored[REMEMBERED_BLUETOOTH_KEY]
    const ids = Array.isArray(existing) ? existing.filter((id): id is string => typeof id === "string") : []
    const selected = message.params?.selectedDevice
    if (kind === "bluetooth" && typeof selected === "string" && !ids.includes(selected)) ids.push(selected)
    if (revision !== manualConnectionRevision) throw new Error(i18nText("hostConnectionCancelled"))
    await chrome.storage.local.set({
      [RECONNECT_PAUSED_KEY]: false, [LAST_TRANSPORT_KEY]: kind, [REMEMBERED_BLUETOOTH_KEY]: ids
    })
    await configureReconnect()
  })
  return response
}

async function toggleConnectionFromMenu(): Promise<void> {
  if (menuConnectionPending) {
    const response = await changeManualConnection(manualRequest("connection.disconnect"))
    if (response.error) throw new Error(response.error)
    return
  }
  menuConnectionPending = true
  try {
    const initialRevision = manualConnectionRevision
    const state = await providerState()
    if (initialRevision !== manualConnectionRevision) return
    if (state.status === "connected" || (state.status === "connecting" && !state.reconnecting)) {
      const response = await changeManualConnection(manualRequest("connection.disconnect"))
      if (response.error) throw new Error(response.error)
      return
    }
    const pause = changeManualConnection(manualRequest("connection.pauseAutoReconnect"))
    const revision = manualConnectionRevision
    const paused = await pause
    if (paused.error) throw new Error(paused.error)
    if (revision !== manualConnectionRevision) return
    const stored = await chrome.storage.local.get([LAST_TRANSPORT_KEY, REMEMBERED_BLUETOOTH_KEY])
    const transport: TransportKind = stored[LAST_TRANSPORT_KEY] === "bluetooth" ? "bluetooth" : "serial"
    const remembered: unknown = stored[REMEMBERED_BLUETOOTH_KEY]
    const bluetoothIds = Array.isArray(remembered) ? remembered.filter((id): id is string => typeof id === "string") : []
    const response = await invokeOffscreen(manualRequest("connection.findAuthorizedDevice", { transport, bluetoothIds }))
    if (response.error) throw new Error(response.error)
    if (revision !== manualConnectionRevision) return
    if (response.result === null || response.result === undefined) {
      await openViewWindow("connect", transport)
      return
    }
    const selectedDevice = response.result
    if ((transport === "serial" && typeof selectedDevice !== "number") ||
        (transport === "bluetooth" && typeof selectedDevice !== "string")) {
      throw new Error(i18nText("offscreenInvalidReconnectConfig"))
    }
    const connected = await changeManualConnection(manualRequest("connection.connect", { transport, selectedDevice }))
    if (connected.error) throw new Error(connected.error)
  } finally {
    menuConnectionPending = false
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.channel === "flipper-heartbeat") {
    sendResponse({ ok: true })
    return false
  }
  if (isFlipperEvent(message)) {
    const state = message.detail as ConnectionState | undefined
    if (message.event === "connection-state") {
      connectionRevision++
      if (state) setConnectionMenu(state)
    }
    if (
      message.event === "connection-state" &&
      (state?.status === "disconnected" || state?.status === "error")
    ) {
      void queueProvider(() => provider.unmountAll()).catch((error) => {
        console.error("Unable to unmount Flipper Files mounts", error)
      })
    }
    if (message.event === "connection-state" && state?.status === "connected" && state.device) {
      const revision = connectionRevision
      if (state.transport) {
        const transport = state.transport
        void queuePreference(async () => {
          if (revision === connectionRevision) await chrome.storage.local.set({ [LAST_TRANSPORT_KEY]: transport })
        }).catch((error: unknown) => console.error("Unable to remember the connected transport", error))
      }
      void queueProvider(async () => {
        const [platform, stored] = await Promise.all([
          chrome.runtime.getPlatformInfo(),
          chrome.storage.local.get(AUTO_MOUNT_KEY)
        ])
        if (revision !== connectionRevision || platform.os !== "cros" || stored[AUTO_MOUNT_KEY] === false) return
        const current = await providerState()
        if (revision !== connectionRevision || current.status !== "connected" || !current.device) return
        await provider.commandForApp("provider.mount", { root: preferredStorageRoot(current.device) })
      }).catch((error: unknown) => {
        const message = i18nText("backgroundAutoMountFailed", errorMessage(error))
        console.error(message, error)
        void notifyMenu(message).catch((notificationError: unknown) => console.error("Unable to show mount notification", notificationError))
      })
    }
    return false
  }
  if (!isFlipperRequest(message) || message.target !== "background") return false
  if (message.method === "connection.startAutoReconnect") {
    void queuePreference(async () => {
      const response = await configureReconnect(true)
      return { ...response, id: message.id }
    }).then(sendResponse, (error: unknown) => sendResponse({
      channel: "flipper-response",
      id: message.id,
      error: errorMessage(error)
    } satisfies FlipperResponse))
    return true
  }
  if (message.method === "connection.pauseAutoReconnect" || message.method === "connection.disconnect" || message.method === "connection.connect") {
    void changeManualConnection(message).then(sendResponse, (error: unknown) => sendResponse({
      channel: "flipper-response", id: message.id, error: errorMessage(error)
    } satisfies FlipperResponse))
    return true
  }
  if (message.method.startsWith("provider.")) {
    void queueProvider(() => provider.commandForApp(message.method, message.params ?? {})).then(
      (result) =>
        sendResponse({
          channel: "flipper-response",
          id: message.id,
          result
        } satisfies FlipperResponse),
      (error) =>
        sendResponse({
          channel: "flipper-response",
          id: message.id,
          error: errorMessage(error)
        } satisfies FlipperResponse)
    )
    return true
  }
  void invokeOffscreen(message).then(sendResponse, (error) =>
    sendResponse({
      channel: "flipper-response",
      id: message.id,
      error: errorMessage(error)
    } satisfies FlipperResponse)
  )
  return true
})

void refreshConnectionMenu().catch((error: unknown) => console.error("Unable to restore connection menu", error))

export { invokeOffscreen }

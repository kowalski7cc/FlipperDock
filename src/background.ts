import { errorMessage } from "./shared/errors"
import { AUTO_RECONNECT_KEY } from "./shared/settings"
import {
  isFlipperEvent,
  isFlipperRequest,
  type FlipperRequest,
  type FlipperResponse
} from "./shared/types"
import { FlipperProvider } from "./provider"
import { handleMenuClick, notifyMenu, registerMenu } from "./menu"

const OFFSCREEN_URL = "dist/offscreen.html"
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
    throw new Error("The Flipper offscreen host did not respond. Reload the extension and reopen FlipperDock.")
  }
  return response
}

let preferenceTransition: Promise<unknown> = Promise.resolve()
function queuePreference<T>(operation: () => Promise<T>): Promise<T> {
  const result = preferenceTransition.then(operation)
  preferenceTransition = result.catch(() => undefined)
  return result
}

chrome.storage.onChanged.addListener((changes, area) => {
  const change = changes[AUTO_RECONNECT_KEY]
  if (area !== "local" || !change) return
  void queuePreference(async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })
    if (!offscreenPromise && !contexts.some((context) => context.documentUrl?.endsWith(OFFSCREEN_URL))) return
    const response = await invokeOffscreen({
      channel: "flipper",
      target: "offscreen",
      id: crypto.randomUUID(),
      method: "connection.setAutoReconnect",
      params: { enabled: change.newValue !== false }
    })
    if (response.error) throw new Error(response.error)
  }).catch((error: unknown) => console.error("Unable to update USB auto-reconnect", error))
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
  void registerMenu().catch((error: unknown) => {
    console.error("Unable to register extension menu", error)
    void notifyMenu(`Unable to register extension menu: ${errorMessage(error)}`).catch((notificationError: unknown) =>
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
  })
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (isFlipperEvent(message)) {
    const state = message.detail as { status?: string } | undefined
    if (
      message.event === "connection-state" &&
      (state?.status === "disconnected" || state?.status === "error")
    ) {
      void queueProvider(() => provider.unmountAll()).catch((error) => {
        console.error("Unable to unmount Flipper Files mounts", error)
      })
    }
    return false
  }
  if (!isFlipperRequest(message) || message.target !== "background") return false
  if (message.method === "connection.startAutoReconnect") {
    void queuePreference(async () => {
      const stored = await chrome.storage.local.get(AUTO_RECONNECT_KEY)
      return invokeOffscreen({
        ...message,
        params: { ...message.params, enabled: stored[AUTO_RECONNECT_KEY] !== false }
      })
    }).then(sendResponse, (error: unknown) => sendResponse({
      channel: "flipper-response",
      id: message.id,
      error: errorMessage(error)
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

export { invokeOffscreen }

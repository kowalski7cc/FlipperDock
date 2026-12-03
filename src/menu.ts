import { errorMessage } from "./shared/errors"
import { message } from "./shared/i18n"
import { preferredStorageRoot } from "./shared/storage-root"
import { PAIRING_TRANSPORT_KEY } from "./shared/settings"
import type { ConnectionState, TransportKind } from "./shared/types"

type View = "remote" | "console" | "connect"
type Invoke = (method: string, params?: Record<string, unknown>) => Promise<unknown>

const menuItems = {
  connection: "connect",
  remote: "menuOpenRemote",
  console: "menuOpenConsole",
  mount: "menuMountStorage"
} as const

export async function registerMenu(): Promise<void> {
  const platform = await chrome.runtime.getPlatformInfo()
  await new Promise<void>((resolve, reject) => {
    chrome.contextMenus.removeAll(() => {
      const error = chrome.runtime.lastError
      if (error) reject(new Error(error.message))
      else resolve()
    })
  })
  const entries = platform.os === "cros"
    ? Object.entries(menuItems)
    : Object.entries(menuItems).filter(([id]) => id !== "mount")
  for (const [id, titleKey] of entries) {
    await new Promise<void>((resolve, reject) => {
      chrome.contextMenus.create({ id, title: message(titleKey), contexts: ["action"] }, () => {
        const error = chrome.runtime.lastError
        if (error) reject(new Error(error.message))
        else resolve()
      })
    })
  }
}

export async function updateConnectionMenu(state: ConnectionState): Promise<void> {
  const key = state.status === "connected" ? "disconnect"
    : state.status === "connecting" && !state.reconnecting ? "cancel" : "connect"
  await new Promise<void>((resolve, reject) => {
    chrome.contextMenus.update("connection", { title: message(key) }, () => {
      const error = chrome.runtime.lastError
      if (error) reject(new Error(error.message))
      else resolve()
    })
  })
}

let windowTransition: Promise<unknown> = Promise.resolve()
const WINDOW_IDS_KEY = "flipperdock.popupWindows"

export function openViewWindow(view: View, transport?: TransportKind): Promise<void> {
  const operation = windowTransition.then(async () => {
    if (view === "connect" && transport) {
      await chrome.storage.session.set({ [PAIRING_TRANSPORT_KEY]: { transport, token: crypto.randomUUID() } })
    }
    const url = chrome.runtime.getURL(`dist/popup.html?view=${view}`)
    const [windows, stored, contexts] = await Promise.all([
      chrome.windows.getAll({ windowTypes: [view === "connect" ? "normal" : "popup"] }),
      chrome.storage.session.get(WINDOW_IDS_KEY),
      chrome.runtime.getContexts({ documentUrls: [url] })
    ])
    const ids = (stored[WINDOW_IDS_KEY] ?? {}) as Partial<Record<View, number>>
    const contextIds = new Set(contexts.map((context) => context.windowId))
    const existing = windows.find((window) => window.id !== undefined &&
      (window.id === ids[view] || contextIds.has(window.id)))
    if (existing?.id !== undefined) {
      if (ids[view] !== existing.id) {
        await chrome.storage.session.set({ [WINDOW_IDS_KEY]: { ...ids, [view]: existing.id } })
      }
      await chrome.windows.update(existing.id, {
        focused: true,
        ...(existing.state === "minimized" ? { state: "normal" } : {})
      })
      return
    }
    const created = await chrome.windows.create({
      url,
      type: view === "connect" ? "normal" : "popup",
      width: view === "connect" ? 560 : view === "remote" ? 800 : 850,
      height: view === "connect" ? 240 : view === "remote" ? 520 : 650
    })
    if (created?.id === undefined) throw new Error(message("menuWindowNotCreated"))
    await chrome.storage.session.set({ [WINDOW_IDS_KEY]: { ...ids, [view]: created.id } })
  })
  windowTransition = operation.catch(() => undefined)
  return operation
}

export async function mountFromMenu(invoke: Invoke): Promise<string> {
  const state = await invoke("connection.state") as ConnectionState
  if (state.status !== "connected" || !state.device) {
    throw new Error(message("menuConnectBeforeMount"))
  }
  const root = preferredStorageRoot(state.device)
  const result = await invoke("provider.mount", { root }) as { displayName: string }
  return message("menuMounted", result.displayName)
}

export async function notifyMenu(message: string): Promise<void> {
  await chrome.notifications.create({
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/128x128.png"),
    title: "FlipperDock",
    message
  })
}

export function handleMenuClick(id: string | number, invoke: Invoke, toggleConnection: () => Promise<void>): void {
  let action: Promise<void>
  if (id === "remote" || id === "console") {
    action = openViewWindow(id)
  } else if (id === "mount") {
    action = mountFromMenu(invoke).then(notifyMenu)
  } else if (id === "connection") {
    action = toggleConnection()
  } else {
    return
  }
  void action.catch((error: unknown) => {
    const text = message(id === "mount" ? "menuMountFailed" : id === "connection" ? "menuConnectionFailed" : "menuOpenWindowFailed", errorMessage(error))
    console.error(text, error)
    void notifyMenu(text).catch((notificationError: unknown) =>
      console.error("Unable to show FlipperDock notification", notificationError)
    )
  })
}

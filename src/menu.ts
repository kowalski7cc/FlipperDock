import { errorMessage } from "./shared/errors"
import { preferredStorageRoot } from "./shared/storage-root"
import type { ConnectionState } from "./shared/types"

type View = "remote" | "console"
type Invoke = (method: string, params?: Record<string, unknown>) => Promise<unknown>

const menuItems = {
  remote: "Open Remote Control in window",
  console: "Open Console in window",
  mount: "Mount Flipper storage in Files"
} as const

export async function registerMenu(): Promise<void> {
  const platform = await chrome.runtime.getPlatformInfo()
  await chrome.contextMenus.removeAll()
  const entries = platform.os === "cros"
    ? Object.entries(menuItems)
    : Object.entries(menuItems).filter(([id]) => id !== "mount")
  for (const [id, title] of entries) {
    await new Promise<void>((resolve, reject) => {
      chrome.contextMenus.create({ id, title, contexts: ["action"] }, () => {
        const error = chrome.runtime.lastError
        if (error) reject(new Error(error.message))
        else resolve()
      })
    })
  }
}

let windowTransition: Promise<unknown> = Promise.resolve()
const WINDOW_IDS_KEY = "flipperdock.popupWindows"

export function openViewWindow(view: View): Promise<void> {
  const operation = windowTransition.then(async () => {
    const url = chrome.runtime.getURL(`dist/popup.html?view=${view}`)
    const [windows, stored, contexts] = await Promise.all([
      chrome.windows.getAll({ windowTypes: ["popup"] }),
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
      type: "popup",
      width: view === "remote" ? 800 : 850,
      height: view === "remote" ? 720 : 650
    })
    if (created?.id === undefined) throw new Error("Chrome did not create the window")
    await chrome.storage.session.set({ [WINDOW_IDS_KEY]: { ...ids, [view]: created.id } })
  })
  windowTransition = operation.catch(() => undefined)
  return operation
}

export async function mountFromMenu(invoke: Invoke): Promise<string> {
  const state = await invoke("connection.state") as ConnectionState
  if (state.status !== "connected" || !state.device) {
    throw new Error("Connect a Flipper in FlipperDock before mounting storage")
  }
  const root = preferredStorageRoot(state.device)
  const result = await invoke("provider.mount", { root }) as { displayName: string }
  return `Mounted ${result.displayName} in ChromeOS Files`
}

export async function notifyMenu(message: string): Promise<void> {
  await chrome.notifications.create({
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/128x128.png"),
    title: "FlipperDock",
    message
  })
}

export function handleMenuClick(id: string | number, invoke: Invoke): void {
  let action: Promise<void>
  if (id === "remote" || id === "console") {
    action = openViewWindow(id)
  } else if (id === "mount") {
    action = mountFromMenu(invoke).then(notifyMenu)
  } else {
    return
  }
  void action.catch((error: unknown) => {
    const message = `Unable to ${id === "mount" ? "mount storage" : "open window"}: ${errorMessage(error)}`
    console.error(message, error)
    void notifyMenu(message).catch((notificationError: unknown) =>
      console.error("Unable to show FlipperDock notification", notificationError)
    )
  })
}

import { ConnectionHost } from "./core/connection-host"
import { errorMessage } from "./shared/errors"
import { message as i18nText } from "./shared/i18n"
import { findAuthorizedDevice } from "./shared/authorized-device"
import {
  isFlipperRequest,
  type FlipperResponse
} from "./shared/types"

const host = new ConnectionHost()
const cliOwners = new Set<string>()
const screenOwners = new Set<string>()
let heartbeatTimer: ReturnType<typeof setInterval> | undefined
let heartbeatPending = false

function setHeartbeat(enabled: boolean): void {
  if (!enabled && heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = undefined
  }
  if (!enabled || heartbeatTimer) return
  heartbeatTimer = setInterval(() => {
    void chrome.runtime.sendMessage({ channel: "flipper-heartbeat" })
      .catch((error: unknown) => console.error("Background worker heartbeat failed", error))
    if (heartbeatPending) return
    heartbeatPending = true
    void host.heartbeat().catch((error: unknown) => console.error("Device heartbeat failed", error))
      .finally(() => { heartbeatPending = false })
  }, 20_000)
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name.startsWith("flipper-firmware:")) {
    const owner = port.name.slice("flipper-firmware:".length)
    if (!owner) {
      port.postMessage({ error: i18nText("offscreenMissingFirmwareOwner") })
      return
    }
    let disconnected = false
    port.onDisconnect.addListener(() => {
      disconnected = true
      host.endActivity(owner)
    })
    void host.beginFirmwareActivity(owner).then(() => {
      if (disconnected) host.endActivity(owner)
      else port.postMessage({ ready: true })
    }).catch((error: unknown) => {
      if (!disconnected) port.postMessage({ error: errorMessage(error) })
    })
    return
  }
  if (port.name.startsWith("flipper-screen:")) {
    const owner = port.name.slice("flipper-screen:".length)
    if (!owner || screenOwners.has(owner)) return
    screenOwners.add(owner)
    port.onDisconnect.addListener(() => {
      screenOwners.delete(owner)
      void host.stopScreen(owner).catch((error: unknown) => {
        console.error("Unable to stop screen stream after the remote closed", error)
      })
    })
    port.postMessage({ ready: true })
    return
  }
  if (port.name.startsWith("flipper-activity:")) {
    const owner = port.name.slice("flipper-activity:".length)
    try {
      if (!owner) throw new Error(i18nText("offscreenMissingActivityOwner"))
      host.beginActivity(owner)
      port.onDisconnect.addListener(() => host.endActivity(owner))
      port.postMessage({ ready: true })
    } catch (error) {
      port.postMessage({ error: errorMessage(error) })
    }
    return
  }
  if (!port.name.startsWith("flipper-cli:")) return
  const owner = port.name.slice("flipper-cli:".length)
  if (!owner || cliOwners.has(owner)) return
  cliOwners.add(owner)
  port.onDisconnect.addListener(() => {
    cliOwners.delete(owner)
    void host.leaveCli(owner).catch((error) => {
      console.error("Unable to restore RPC after the console closed", error)
    })
  })
  port.postMessage({ ready: true })
})

host.onEvent((event) => {
  void chrome.runtime.sendMessage(event)
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isFlipperRequest(message) || message.target !== "offscreen") return false
  if (message.method === "connection.findAuthorizedDevice") {
    const { transport, bluetoothIds } = message.params ?? {}
    if ((transport !== "serial" && transport !== "bluetooth") ||
        !Array.isArray(bluetoothIds) || !bluetoothIds.every((id) => typeof id === "string")) {
      sendResponse({ channel: "flipper-response", id: message.id, error: i18nText("offscreenInvalidReconnectConfig") } satisfies FlipperResponse)
      return false
    }
    void findAuthorizedDevice(transport, bluetoothIds).then(
      (result) => sendResponse({ channel: "flipper-response", id: message.id, result: result ?? null } satisfies FlipperResponse),
      (error: unknown) => sendResponse({ channel: "flipper-response", id: message.id, error: errorMessage(error) } satisfies FlipperResponse)
    )
    return true
  }
  if (message.method === "connection.configureReconnect") {
    const { enabled, paused, preferred, bluetoothIds, background } = message.params ?? {}
    if (typeof enabled !== "boolean" || typeof paused !== "boolean" ||
        (preferred !== "serial" && preferred !== "bluetooth") ||
        !Array.isArray(bluetoothIds) || !bluetoothIds.every((id) => typeof id === "string") ||
        typeof background !== "boolean") {
      sendResponse({ channel: "flipper-response", id: message.id, error: i18nText("offscreenInvalidReconnectConfig") } satisfies FlipperResponse)
      return false
    }
    host.configureReconnect(enabled, paused, preferred, bluetoothIds)
    setHeartbeat(background && enabled && !paused)
    sendResponse({ channel: "flipper-response", id: message.id, result: host.getState() } satisfies FlipperResponse)
    return false
  }
  if (message.method === "connection.startAutoReconnect" ||
      message.method === "connection.setAutoReconnect") {
    const enabled = message.params?.enabled
    if (typeof enabled !== "boolean") {
      sendResponse({
        channel: "flipper-response",
        id: message.id,
        error: i18nText("offscreenInvalidReconnectSetting")
      } satisfies FlipperResponse)
      return false
    }
    if (message.method === "connection.startAutoReconnect") host.startAutoReconnect(enabled)
    else host.setAutoReconnect(enabled)
    sendResponse({ channel: "flipper-response", id: message.id, result: host.getState() } satisfies FlipperResponse)
    return false
  }
  if (
    message.method === "console.enter" &&
    (typeof message.params?.owner !== "string" || !cliOwners.has(message.params.owner))
  ) {
    sendResponse({
      channel: "flipper-response",
      id: message.id,
      error: i18nText("offscreenConsoleGone")
    } satisfies FlipperResponse)
    return false
  }
  if (
    message.method === "screen.start" &&
    (typeof message.params?.owner !== "string" || !screenOwners.has(message.params.owner))
  ) {
    sendResponse({
      channel: "flipper-response",
      id: message.id,
      error: i18nText("offscreenRemoteGone")
    } satisfies FlipperResponse)
    return false
  }
  void host.command(message.method, message.params ?? {}).then(
    (result) => {
      const response: FlipperResponse = {
        channel: "flipper-response",
        id: message.id,
        result
      }
      sendResponse(response)
    },
    (error) => {
      const response: FlipperResponse = {
        channel: "flipper-response",
        id: message.id,
        error: errorMessage(error)
      }
      sendResponse(response)
    }
  )
  return true
})

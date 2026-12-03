import { FlipperBridge } from "./ui/bridge"
import { ConsoleView } from "./ui/console"
import { observePopupConnection, setupPopupConnection } from "./ui/popup-connection"
import { RemoteView } from "./ui/remote"
import { message as localizedMessage } from "./shared/i18n"
import { LAST_TRANSPORT_KEY, PAIRING_TRANSPORT_KEY } from "./shared/settings"

const container = document.getElementById("popup-view")
const message = document.getElementById("popup-message")
if (!container || !message) {
  throw new Error("Missing popup elements")
}
const messageElement = message

const kind = new URLSearchParams(location.search).get("view")
if (kind !== "remote" && kind !== "console" && kind !== "connect") throw new Error("Invalid popup view")
document.body.dataset.view = kind
document.title = localizedMessage(kind === "remote" ? "remoteControlTitle" : kind === "console" ? "deviceConsoleTitle" : "connect")

const bridge = new FlipperBridge()
const view = kind === "remote" ? new RemoteView(bridge, container, true) : kind === "console" ? new ConsoleView(bridge, container, true) : undefined
if (view) void view.show()
async function initialize(): Promise<void> {
  if (kind !== "connect") {
    if (!view) throw new Error("Missing popup view")
    await observePopupConnection(bridge, (state) => {
      messageElement.hidden = true
      view.connectionChanged(state)
    }, (error) => {
      messageElement.textContent = localizedMessage("connectionStatusFailed", error instanceof Error ? error.message : String(error))
      messageElement.hidden = false
    })
  } else {
    const status = document.getElementById("popup-connection")
    const label = status?.querySelector<HTMLElement>(".status-label")
    const transport = document.querySelector<HTMLSelectElement>("#popup-transport")
    const connect = document.querySelector<HTMLButtonElement>("#popup-connect")
    const manual = document.querySelector<HTMLButtonElement>("#popup-manual-connect")
    if (!status || !label || !transport || !connect || !manual) throw new Error("Missing connection elements")
    const elements = { status, label, message: messageElement, transport, connect, manual }
    let revision = 0
    const setTransport = (value: unknown): void => {
      if (value && typeof value === "object" && "transport" in value &&
          (value.transport === "serial" || value.transport === "bluetooth")) {
        elements.transport.value = value.transport
      }
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "session" || !changes[PAIRING_TRANSPORT_KEY]) return
      revision++
      setTransport(changes[PAIRING_TRANSPORT_KEY].newValue)
    })
    const [session, stored] = await Promise.all([
      chrome.storage.session.get(PAIRING_TRANSPORT_KEY),
      chrome.storage.local.get(LAST_TRANSPORT_KEY)
    ])
    if (revision === 0) {
      elements.transport.value = stored[LAST_TRANSPORT_KEY] === "bluetooth" ? "bluetooth" : "serial"
      setTransport(session[PAIRING_TRANSPORT_KEY])
    }
    await setupPopupConnection(bridge, elements, () => {}, true)
  }
}
void initialize().catch((error: unknown) => {
  console.error("Unable to initialize connection window", error)
  messageElement.textContent = localizedMessage("connectionStatusFailed", error instanceof Error ? error.message : String(error))
  messageElement.hidden = false
})

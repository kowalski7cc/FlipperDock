import { FlipperBridge } from "./ui/bridge"
import { ConsoleView } from "./ui/console"
import { setupPopupConnection } from "./ui/popup-connection"
import { RemoteView } from "./ui/remote"
import { message as localizedMessage } from "./shared/i18n"

const container = document.getElementById("popup-view")
const status = document.getElementById("popup-connection")
const label = status?.querySelector<HTMLElement>(".status-label")
const message = document.getElementById("popup-message")
const transport = document.querySelector<HTMLSelectElement>("#popup-transport")
const connectButton = document.querySelector<HTMLButtonElement>("#popup-connect")
const manualButton = document.querySelector<HTMLButtonElement>("#popup-manual-connect")
if (!container || !status || !label || !message || !transport || !connectButton || !manualButton) {
  throw new Error("Missing popup elements")
}

const kind = new URLSearchParams(location.search).get("view")
if (kind !== "remote" && kind !== "console") throw new Error("Invalid popup view")
document.body.dataset.view = kind
document.title = localizedMessage(kind === "remote" ? "remoteControlTitle" : "deviceConsoleTitle")

const bridge = new FlipperBridge()
const view = kind === "remote" ? new RemoteView(bridge, container, true) : new ConsoleView(bridge, container, true)
void view.show()
void setupPopupConnection(bridge, {
  status, label, message, transport, connect: connectButton, manual: manualButton
}, (state) => view.connectionChanged(state))

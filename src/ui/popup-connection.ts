import { errorMessage } from "../shared/errors"
import type { ConnectionState, TransportKind } from "../shared/types"
import type { FlipperBridge } from "./bridge"

interface ToolbarElements {
  status: HTMLElement
  label: HTMLElement
  message: HTMLElement
  transport: HTMLSelectElement
  connect: HTMLButtonElement
  manual: HTMLButtonElement
}

export function setupPopupConnection(
  bridge: Pick<FlipperBridge, "call" | "connect" | "onEvent">,
  elements: ToolbarElements,
  onConnection: (state: ConnectionState) => void
): Promise<void> {
  let revision = 0
  let connection: ConnectionState = { status: "disconnected" }
  let ready = false
  let busy = false

  function renderControls(): void {
    elements.connect.disabled = !ready || busy
    elements.connect.textContent = connection.status === "connected" ? "Disconnect"
      : connection.status === "connecting" ? "Cancel" : "Connect"
    elements.manual.hidden = connection.status !== "connecting" || !connection.reconnecting
    elements.manual.disabled = busy
    elements.transport.disabled = !ready || busy
  }

  function showMessage(text: string): void {
    elements.message.textContent = text
    elements.message.hidden = !text
  }

  function updateConnection(state: ConnectionState): void {
    connection = state
    ready = true
    const label = state.status === "connected"
      ? `${state.device?.name ?? "Flipper Zero"} · ${state.transport === "bluetooth" ? "Bluetooth" : "USB"}`
      : state.message ?? (state.status === "connecting" ? "Connecting…" : "Disconnected")
    elements.label.textContent = label
    elements.status.dataset.state = state.status
    elements.status.setAttribute("aria-label", label)
    elements.status.title = label
    renderControls()
    onConnection(state)
  }

  function connect(manual: boolean): void {
    if (busy) return
    busy = true
    renderControls()
    showMessage("")
    const currentRevision = revision
    const action = !manual && (connection.status === "connected" || connection.status === "connecting")
      ? bridge.call<ConnectionState>("connection.disconnect")
      : bridge.connect(elements.transport.value as TransportKind)
    if ((manual || connection.status === "disconnected" || connection.status === "error") &&
        elements.transport.value === "bluetooth") {
      showMessage("Select your Flipper and confirm the pairing code shown by ChromeOS and the Flipper.")
    }
    void action.then((state) => {
      if (currentRevision === revision) updateConnection(state)
    }).catch((error: unknown) => {
      showMessage(errorMessage(error))
    }).finally(() => {
      busy = false
      renderControls()
    })
  }

  elements.connect.addEventListener("click", () => connect(false))
  elements.manual.addEventListener("click", () => connect(true))
  window.addEventListener("flipperdock-pairing", (event) => {
    const detail = (event as CustomEvent<{ message?: string }>).detail
    if (detail.message) showMessage(detail.message)
  })
  bridge.onEvent((event, detail) => {
    if (event !== "connection-state") return
    revision++
    updateConnection(detail as ConnectionState)
  })
  const initialRevision = revision
  return bridge.call<ConnectionState>("connection.state").then((state) => {
    if (revision === initialRevision) updateConnection(state)
  }).catch((error: unknown) => {
    if (revision !== initialRevision) return
    elements.label.textContent = "Connection status unavailable"
    elements.status.dataset.state = "error"
    elements.status.setAttribute("aria-label", "Connection status unavailable")
    elements.status.title = "Connection status unavailable"
    showMessage(`Unable to get connection status: ${errorMessage(error)}`)
  })
}

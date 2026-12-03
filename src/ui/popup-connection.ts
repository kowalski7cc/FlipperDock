import { errorMessage } from "../shared/errors"
import { message } from "../shared/i18n"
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

export function observePopupConnection(
  bridge: Pick<FlipperBridge, "call" | "onEvent">,
  onConnection: (state: ConnectionState) => void,
  onError: (error: unknown) => void
): Promise<void> {
  let revision = 0
  bridge.onEvent((event, detail) => {
    if (event !== "connection-state") return
    revision++
    onConnection(detail as ConnectionState)
  })
  const initialRevision = revision
  return bridge.call<ConnectionState>("connection.state").then((state) => {
    if (revision === initialRevision) onConnection(state)
  }).catch((error: unknown) => {
    if (revision === initialRevision) onError(error)
  })
}

export function setupPopupConnection(
  bridge: Pick<FlipperBridge, "call" | "connect" | "onEvent">,
  elements: ToolbarElements,
  onConnection: (state: ConnectionState) => void,
  requirePairing = false
): Promise<void> {
  let revision = 0
  let connection: ConnectionState = { status: "disconnected" }
  let ready = false
  let busy = false

  function renderControls(): void {
    elements.connect.disabled = !ready || busy
    elements.connect.textContent = message(connection.status === "connected" ? "disconnect"
      : connection.status === "connecting" && !connection.reconnecting ? "cancel" : "connect")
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
      ? message("connectedDeviceTransport", [state.device?.name ?? "Flipper Zero", state.transport === "bluetooth" ? "Bluetooth" : "USB"])
      : state.message ?? message(state.status === "connecting" ? "connecting" : "disconnected")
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
    const action = !manual && (connection.status === "connected" ||
      (connection.status === "connecting" && !connection.reconnecting))
      ? bridge.call<ConnectionState>("connection.disconnect")
      : bridge.connect(elements.transport.value as TransportKind, manual || requirePairing)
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
  return observePopupConnection(bridge, (state) => {
    revision++
    updateConnection(state)
  }, (error) => {
    const unavailable = message("connectionStatusUnavailable")
    elements.label.textContent = unavailable
    elements.status.dataset.state = "error"
    elements.status.setAttribute("aria-label", unavailable)
    elements.status.title = unavailable
    showMessage(message("connectionStatusFailed", errorMessage(error)))
  })
}

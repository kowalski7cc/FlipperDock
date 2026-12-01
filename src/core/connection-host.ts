import { errorMessage, FlipperError } from "../shared/errors"
import type {
  ConnectionState,
  FlipperEvent,
  TransportKind
} from "../shared/types"
import { BluetoothTransport } from "./bluetooth-transport"
import { CliSession } from "./cli-session"
import { DeviceApi } from "./device-api"
import { RpcClient } from "./rpc-client"
import { SerialTransport } from "./serial-transport"
import type { FlipperTransport } from "./transport"

interface ReconnectCandidate {
  kind: TransportKind
  selectedDevice?: string | number
}

async function availableCandidates(
  bluetoothIds: string[],
  preferred: TransportKind
): Promise<ReconnectCandidate[]> {
  if (typeof navigator === "undefined") throw new Error("Browser device APIs are unavailable")
  const serial: ReconnectCandidate[] = []
  const bluetooth: ReconnectCandidate[] = []
  if ("serial" in navigator) {
    try {
      const ports = (await navigator.serial.getPorts()).filter((port) => {
        const info = port.getInfo()
        return info.usbVendorId === 0x0483 && info.usbProductId === 0x5740
      })
      serial.push(...ports.map((_port, index) => ({ kind: "serial" as const, selectedDevice: index })))
    } catch (error) {
      console.error("Unable to enumerate authorized USB devices", error)
    }
  }
  if ("bluetooth" in navigator && bluetoothIds.length) {
    try {
      const devices = await navigator.bluetooth.getDevices()
      bluetooth.push(...devices.filter((device) => bluetoothIds.includes(device.id))
        .map((device) => ({ kind: "bluetooth" as const, selectedDevice: device.id })))
    } catch (error) {
      console.error("Unable to enumerate authorized Bluetooth devices", error)
    }
  }
  return preferred === "bluetooth" ? [...bluetooth, ...serial] : [...serial, ...bluetooth]
}

export class ConnectionHost {
  private transport?: FlipperTransport
  private rpc?: RpcClient
  private api?: DeviceApi
  private cli?: CliSession
  private cliOwner?: string
  private mode: "rpc" | "transition" | "cli" = "rpc"
  private lifecycle: Promise<void> = Promise.resolve()
  private operations = 0
  private readonly activities = new Set<string>()
  private firmwareOwner?: string
  private waitingForCli = false
  private readonly idleListeners = new Set<() => void>()
  private screenStreaming = false
  private readonly screenOwners = new Set<string>()
  private state: ConnectionState = { status: "disconnected" }
  private readonly eventListeners = new Set<(event: FlipperEvent) => void>()
  private autoReconnectStarted = false
  private autoReconnectEnabled = false
  private autoReconnectPaused = false
  private reconnectRevision = 0
  private manualRevision = 0
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private reconnectDelay = 1_000
  private rememberedBluetooth: string[] = []
  private preferredTransport: TransportKind = "serial"

  constructor(
    private readonly createTransport: (
      kind: TransportKind,
      selectedDevice?: string | number
    ) => FlipperTransport = (kind, selectedDevice) =>
      kind === "bluetooth"
        ? new BluetoothTransport(String(selectedDevice ?? ""))
        : new SerialTransport(typeof selectedDevice === "number" ? selectedDevice : undefined),
    private readonly candidates: typeof availableCandidates = availableCandidates
  ) {}

  getApi(): DeviceApi {
    if (!this.api) throw new FlipperError("Connect to a Flipper first", "NOT_CONNECTED")
    return this.api
  }

  getState(): ConnectionState {
    return this.state
  }

  onEvent(listener: (event: FlipperEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  async connect(
    kind: TransportKind,
    selectedDevice?: string | number
  ): Promise<ConnectionState> {
    this.pauseAutoReconnect()
    const revision = this.manualRevision
    return this.withLifecycle(async () => {
      const state = await this.connectNow(kind, selectedDevice, () => revision === this.manualRevision)
      this.autoReconnectPaused = false
      this.preferredTransport = kind
      return state
    })
  }

  private async connectNow(
    kind: TransportKind,
    selectedDevice?: string | number,
    isCurrent?: () => boolean,
    automatic = false
  ): Promise<ConnectionState> {
    if (isCurrent && !isCurrent()) throw new Error("Connection cancelled")
    if (!automatic || this.transport || this.rpc || this.cli) await this.disconnectNow()
    if (isCurrent && !isCurrent()) throw new Error("Connection cancelled")
    this.mode = "transition"
    if (!automatic) this.setState({ status: "connecting", transport: kind })
    try {
      const transport = this.createTransport(kind, selectedDevice)
      this.transport = transport
      await transport.open()
      if (isCurrent && !isCurrent()) throw new Error("Connection cancelled")
      this.rpc = new RpcClient(transport)
      this.api = new DeviceApi(this.rpc)
      this.bindRpcEvents(this.rpc, kind)
      await this.rpc.start()
      if (isCurrent && !isCurrent()) throw new Error("Connection cancelled")
      const device = await this.api.getInfo(kind)
      await this.api.setDatetime()
      if (isCurrent && !isCurrent()) throw new Error("Connection cancelled")
      this.mode = "rpc"
      this.preferredTransport = kind
      this.reconnectDelay = 1_000
      this.setState({
        status: "connected",
        transport: kind,
        device
      })
      return this.state
    } catch (error) {
      if (this.rpc) await this.rpc.close().catch((closeError: unknown) => {
        console.error("Unable to close failed RPC connection", closeError)
      })
      else await this.transport?.close().catch((closeError: unknown) => {
        console.error("Unable to close failed transport", closeError)
      })
      this.transport = undefined
      this.rpc = undefined
      this.api = undefined
      this.mode = "rpc"
      if (!automatic && (!isCurrent || isCurrent())) {
        this.setState({ status: "error", transport: kind, message: errorMessage(error) })
      }
      throw error
    }
  }

  async disconnect(): Promise<void> {
    this.pauseAutoReconnect()
    return this.withLifecycle(() => this.disconnectNow())
  }

  startAutoReconnect(enabled: boolean): void {
    if (this.autoReconnectStarted) return
    this.autoReconnectStarted = true
    this.autoReconnectEnabled = enabled
    this.scheduleReconnect(0)
  }

  setAutoReconnect(enabled: boolean): void {
    const changed = this.autoReconnectEnabled !== enabled
    this.autoReconnectEnabled = enabled
    if (!enabled) {
      this.cancelReconnect()
      if (this.state.status === "connecting" && this.state.reconnecting) {
        this.setState({ status: "disconnected" })
      }
    } else if (changed) {
      this.autoReconnectPaused = false
      this.scheduleReconnect(0)
    }
  }

  configureReconnect(enabled: boolean, paused: boolean, preferred: TransportKind, bluetoothIds: string[]): void {
    this.autoReconnectStarted = true
    this.autoReconnectEnabled = enabled
    this.autoReconnectPaused = paused
    this.preferredTransport = preferred
    this.rememberedBluetooth = bluetoothIds
    if (!enabled || paused) {
      this.cancelReconnect()
      if (this.state.status === "connecting" && this.state.reconnecting) {
        this.setState({ status: "disconnected" })
      }
    } else {
      this.scheduleReconnect(0)
    }
  }

  pauseAutoReconnect(): void {
    this.manualRevision++
    this.autoReconnectPaused = true
    this.cancelReconnect()
    if (this.state.status === "connecting" && this.state.reconnecting) {
      this.setState({ status: "disconnected" })
    }
  }

  private cancelReconnect(): void {
    this.reconnectRevision++
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
  }

  private scheduleReconnect(delay: number): void {
    if (!this.autoReconnectStarted || !this.autoReconnectEnabled || this.autoReconnectPaused ||
        this.reconnectTimer || this.state.status === "connected" ||
        (this.state.status === "connecting" && !this.state.reconnecting)) return
    const revision = this.reconnectRevision
    if (this.state.status !== "connecting" || !this.state.reconnecting) {
      this.setState({ status: "connecting", transport: this.preferredTransport, reconnecting: true, message: "Waiting for an authorized Flipper…" })
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      const isCurrent = () => revision === this.reconnectRevision &&
        this.autoReconnectEnabled && !this.autoReconnectPaused
      void this.withLifecycle(async () => {
        if (!isCurrent() || this.state.status === "connected") return
        try {
          const candidates = await this.candidates(this.rememberedBluetooth, this.preferredTransport)
          if (!isCurrent()) return
          let retryError: unknown
          for (const candidate of candidates) {
            try {
              await this.connectNow(candidate.kind, candidate.selectedDevice, isCurrent, true)
              break
            } catch (error) {
              if (!isCurrent()) return
              retryError = error
              console.warn(`Unable to reconnect ${candidate.kind} device`, error)
            }
          }
          if (isCurrent() && this.getState().status !== "connected") {
            const message = retryError
              ? `Waiting for an authorized Flipper… ${errorMessage(retryError)}`
              : "Waiting for an authorized Flipper…"
            if (this.state.message !== message) {
              this.setState({ status: "connecting", transport: this.preferredTransport, reconnecting: true, message })
            }
          }
        } catch (error) {
          if (isCurrent()) {
            const message = `Waiting for an authorized Flipper… ${errorMessage(error)}`
            if (this.state.message !== message) {
              this.setState({ status: "connecting", transport: this.preferredTransport, reconnecting: true, message })
            }
          }
        }
        if (isCurrent() && this.getState().status !== "connected") {
          this.scheduleReconnect(this.reconnectDelay)
          this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30_000)
        }
      }).catch((error: unknown) => console.error("Automatic reconnect failed", error))
    }, delay)
  }

  beginActivity(owner: string): void {
    if (this.mode !== "rpc" || this.state.status !== "connected") {
      throw new FlipperError("Device is unavailable while the console is active", "CLI_ACTIVE")
    }
    this.activities.add(owner)
  }

  endActivity(owner: string): void {
    this.activities.delete(owner)
    if (this.firmwareOwner === owner) this.firmwareOwner = undefined
    this.notifyIdle()
  }

  beginFirmwareActivity(owner: string): Promise<void> {
    return this.withLifecycle(async () => {
      if (this.screenStreaming || this.screenOwners.size) {
        throw new FlipperError("Close other live screens before installing firmware", "SCREEN_BUSY")
      }
      if (this.firmwareOwner) throw new FlipperError("A firmware update is already active", "UPDATE_BUSY")
      this.beginActivity(owner)
      this.firmwareOwner = owner
    })
  }

  private async disconnectNow(): Promise<void> {
    this.mode = "transition"
    this.waitingForCli = true
    await this.waitForOperations()
    this.waitingForCli = false
    let cliError: unknown
    try {
      await this.cli?.close()
    } catch (error) {
      cliError = error
    }
    this.cli = undefined
    this.cliOwner = undefined
    if (this.rpc) await this.rpc.close().catch(() => undefined)
    else await this.transport?.close().catch(() => undefined)
    this.rpc = undefined
    this.api = undefined
    this.transport = undefined
    this.screenStreaming = false
    this.screenOwners.clear()
    this.mode = "rpc"
    this.setState({ status: "disconnected" })
    if (cliError) throw cliError
  }

  async request(
    content: string,
    payload: Record<string, unknown> = {}
  ): Promise<unknown> {
    if (!this.rpc) throw new FlipperError("Connect to a Flipper first", "NOT_CONNECTED")
    return this.rpc.request(content, payload)
  }

  async enterCli(owner: string): Promise<void> {
    return this.withLifecycle(async () => {
      if (this.cliOwner === owner && this.mode === "cli") return
      if (this.mode !== "rpc") {
        throw new FlipperError("The console is already in use by another tab", "CLI_BUSY")
      }
      if (this.state.status !== "connected" || !this.transport || !this.rpc) {
        throw new FlipperError("Connect to a Flipper first", "NOT_CONNECTED")
      }
      if (this.state.transport !== "serial") {
        throw new FlipperError(
          "The Flipper Bluetooth service supports RPC, not the interactive CLI. Connect over USB.",
          "CLI_SERIAL_ONLY"
        )
      }
      this.mode = "transition"
      this.waitingForCli = true
      await this.waitForOperations()
      this.waitingForCli = false
      if (!this.transport || !this.rpc || this.state.status !== "connected") {
        this.mode = "rpc"
        throw new FlipperError("Flipper disconnected while waiting for RPC", "DISCONNECTED")
      }
      if (this.screenStreaming) {
        this.mode = "rpc"
        throw new FlipperError("Stop the screen stream before opening the console", "CLI_BUSY")
      }
      const transport = this.transport
      const rpc = this.rpc
      try {
        await rpc.close()
        this.rpc = undefined
        this.api = undefined
        const cli = new CliSession(
          transport,
          (text) => this.emit("cli-output", { owner, text }),
          () => {
            if (this.cli !== cli) return
            this.cli = undefined
            this.cliOwner = undefined
            this.transport = undefined
            this.mode = "rpc"
            this.setState({ status: "disconnected", transport: "serial", message: "Flipper disconnected" })
            void this.withLifecycle(async () => {
              try {
                await cli.close(false)
                await transport.close()
              } catch (error) {
                console.error("Unable to close disconnected CLI transport", error)
              }
              this.scheduleReconnect(1_000)
            })
          }
        )
        this.cli = cli
        this.cliOwner = owner
        await transport.open()
        await cli.start()
        if (this.cli !== cli || !transport.connected) {
          throw new FlipperError("Flipper disconnected while opening the console", "DISCONNECTED")
        }
        this.mode = "cli"
      } catch (error) {
        await this.cli?.close(false)
        this.cli = undefined
        this.cliOwner = undefined
        try {
          await transport.close()
          await this.restoreRpc(transport)
        } catch (restoreError) {
          await this.rpc?.close()
          this.rpc = undefined
          this.api = undefined
          this.transport = undefined
          this.mode = "rpc"
          this.setState({ status: "error", transport: "serial", message: errorMessage(restoreError) })
          throw new FlipperError(`Unable to open CLI: ${errorMessage(error)}; RPC recovery failed: ${errorMessage(restoreError)}`)
        }
        throw error
      }
    })
  }

  async leaveCli(owner: string): Promise<void> {
    return this.withLifecycle(async () => {
      if (this.cliOwner !== owner || !this.cli || !this.transport) return
      this.mode = "transition"
      const transport = this.transport
      try {
        await this.cli.close()
        this.cli = undefined
        this.cliOwner = undefined
        await transport.close()
        await this.restoreRpc(transport)
      } catch (error) {
        this.cli = undefined
        this.cliOwner = undefined
        if (this.rpc) await this.rpc.close()
        else await transport.close()
        this.transport = undefined
        this.rpc = undefined
        this.api = undefined
        this.mode = "rpc"
        this.setState({ status: "error", transport: "serial", message: errorMessage(error) })
        throw error
      }
    })
  }

  private async restoreRpc(transport: FlipperTransport): Promise<void> {
    await transport.open()
    const rpc = new RpcClient(transport)
    this.rpc = rpc
    this.api = new DeviceApi(rpc)
    this.bindRpcEvents(rpc, "serial")
    await rpc.start()
    this.mode = "rpc"
  }

  private withLifecycle<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.lifecycle.then(operation)
    this.lifecycle = result.then(() => undefined, () => undefined)
    return result
  }

  private waitForOperations(): Promise<void> {
    if (!this.operations && !this.activities.size) return Promise.resolve()
    return new Promise((resolve) => this.idleListeners.add(resolve))
  }

  private notifyIdle(): void {
    if (this.operations || this.activities.size) return
    for (const listener of this.idleListeners) listener()
    this.idleListeners.clear()
  }

  private bindRpcEvents(rpc: RpcClient, kind: TransportKind): void {
    rpc.onEvent((event, detail) => {
      if (this.rpc !== rpc) return
      if (event === "screen-frame") {
        const frame = detail as { data?: unknown; orientation?: unknown }
        if (!(frame?.data instanceof Uint8Array) || frame.data.length !== 1024) {
          this.emit("screen-error", "Invalid Flipper screen frame")
          return
        }
        this.emit(event, { data: Array.from(frame.data), orientation: frame.orientation })
      } else {
        this.emit(event, { detail, transport: kind })
      }
      if (event === "disconnect" && this.rpc === rpc) {
        if (this.mode === "transition" && this.state.status !== "connected") return
        this.rpc = undefined
        this.api = undefined
        this.transport = undefined
        this.screenStreaming = false
        this.screenOwners.clear()
        this.setState({ status: "disconnected", transport: kind, message: "Flipper disconnected" })
        void this.withLifecycle(async () => {
          try {
            await rpc.close()
          } catch (error) {
            console.error("Unable to close disconnected RPC transport", error)
          }
          this.scheduleReconnect(1_000)
        })
      }
    })
  }

  async heartbeat(): Promise<void> {
    await this.withLifecycle(async () => {
      if (this.state.status !== "connected" || this.mode !== "rpc" || !this.rpc ||
          this.operations || this.activities.size || this.waitingForCli) return
      const rpc = this.rpc
      this.operations++
      let held = true
      try {
        await rpc.request("systemPingRequest", {}, 4_000)
      } catch (error) {
        console.error("Flipper heartbeat failed", error)
        if (this.rpc === rpc) {
          this.operations--
          held = false
          this.notifyIdle()
          await this.disconnectNow()
          this.scheduleReconnect(1_000)
          return
        }
      } finally {
        if (held) {
          this.operations--
          this.notifyIdle()
        }
      }
    })
  }

  async command(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === "connection.connect") {
      return this.connect(
        params.transport as TransportKind,
        params.selectedDevice as string | number | undefined
      )
    }
    if (method === "connection.disconnect") {
      await this.disconnect()
      return this.state
    }
    if (method === "connection.pauseAutoReconnect") {
      this.pauseAutoReconnect()
      return this.state
    }
    if (method === "connection.state") return this.state
    if (method === "screen.start") return this.startScreen(String(params.owner ?? "legacy"))
    if (method === "screen.stop") return this.stopScreen(String(params.owner ?? "legacy"))
    if (method === "console.enter") return this.enterCli(String(params.owner))
    if (method === "console.leave") return this.leaveCli(String(params.owner))
    if (method === "console.write") {
      if (this.mode !== "cli" || !this.cli || this.cliOwner !== params.owner) {
        throw new FlipperError("CLI session is not active in this tab", "CLI_CLOSED")
      }
      if (typeof params.data !== "string") throw new FlipperError("Invalid CLI input", "INVALID_INPUT")
      return this.cli.write(params.data)
    }
    if (this.mode !== "rpc" && !(this.waitingForCli && this.activities.size)) {
      throw new FlipperError("Close the console to use Flipper RPC features", "CLI_ACTIVE")
    }
    this.operations++
    try {
      return await this.rpcCommand(method, params)
    } finally {
      this.operations--
      this.notifyIdle()
    }
  }

  private async rpcCommand(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === "rpc.request") {
      return this.request(
        String(params.content),
        (params.payload as Record<string, unknown> | undefined) ?? {}
      )
    }
    const api = this.getApi()
    switch (method) {
      case "device.info":
        return this.state.device
      case "device.alert":
        await api.playAlert()
        return true
      case "storage.list":
        return api.list(String(params.path))
      case "storage.stat":
        return api.stat(String(params.path))
      case "storage.read":
        return Array.from(await api.read(String(params.path)))
      case "storage.write":
        await api.write(String(params.path), Uint8Array.from(params.data as number[]))
        return true
      case "storage.mkdir":
        await api.mkdir(String(params.path))
        return true
      case "storage.delete":
        await api.remove(String(params.path), params.recursive !== false)
        return true
      case "storage.rename":
        await api.rename(String(params.oldPath), String(params.newPath))
        return true
      case "app.start":
        await api.appStart(String(params.name), String(params.args ?? ""))
        return true
      case "app.load":
        await api.appLoad(String(params.path))
        return true
      case "app.button":
        await api.appButton(Number(params.button))
        return true
      case "app.press":
      case "app.pressRelease":
        await api.appPress(
          typeof params.index === "number" ? { index: params.index } : { args: String(params.args) },
          method === "app.pressRelease"
        )
        return true
      case "app.release":
        await api.appRelease()
        return true
      case "app.exit":
        await api.appExit()
        return true
      case "screen.input":
        await api.sendInput(Number(params.key), Number(params.type ?? 1))
        return true
      case "display.show":
        await api.startVirtualDisplay(Uint8Array.from(params.data as number[]))
        return true
      case "display.stop":
        await api.stopVirtualDisplay()
        return true
      case "screen.unlock":
        await api.unlockDesktop()
        return true
      case "system.update":
        return api.update(String(params.manifest))
      case "system.reboot":
        await api.reboot(params.mode as "OS" | "DFU" | "UPDATE")
        return true
      default:
        throw new FlipperError(`Unknown Flipper command: ${method}`, "UNKNOWN_COMMAND")
    }
  }

  async startScreen(owner: string): Promise<void> {
    return this.withLifecycle(async () => {
      if (this.firmwareOwner) {
        throw new FlipperError("Screen streaming is unavailable during a firmware update", "UPDATE_BUSY")
      }
      if (this.mode !== "rpc") {
        throw new FlipperError("Close the console to use the remote", "CLI_ACTIVE")
      }
      if (this.screenOwners.has(owner)) return
      if (this.screenStreaming && !this.screenOwners.size) {
        await this.getApi().stopScreenStream()
        this.screenStreaming = false
      }
      if (!this.screenStreaming) {
        await this.getApi().startScreenStream()
        this.screenStreaming = true
      }
      this.screenOwners.add(owner)
    })
  }

  async stopScreen(owner: string): Promise<void> {
    return this.withLifecycle(async () => {
      if (!this.screenOwners.delete(owner)) return
      if (this.screenOwners.size || !this.screenStreaming) return
      await this.getApi().stopScreenStream()
      this.screenStreaming = false
    })
  }

  private setState(state: ConnectionState): void {
    this.state = state
    this.emit("connection-state", state)
  }

  private emit(event: string, detail: unknown): void {
    const message: FlipperEvent = {
      channel: "flipper-event",
      event,
      detail
    }
    for (const listener of this.eventListeners) listener(message)
  }
}

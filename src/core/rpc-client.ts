import { FlipperError, RpcError } from "../shared/errors"
import { message as i18nText } from "../shared/i18n"
import type { TransferProgress } from "../shared/types"
import { encodeMain, MainDecoder } from "./protobuf-codec"
import type { FlipperTransport } from "./transport"

interface PendingCommand {
  commandId: number
  chunks: Record<string, any>[]
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

export class RpcClient {
  private commandId = 1
  private readonly decoder = new MainDecoder()
  private readonly pending = new Map<number, PendingCommand>()
  private readonly unsubscribe: Array<() => void> = []
  private readonly eventListeners = new Set<(event: string, detail: unknown) => void>()
  private rpcStarted = false
  private sessionPrefix = new Uint8Array(0)
  private sessionReady?: Promise<void>
  private resolveSessionReady?: () => void
  private rejectSessionReady?: (reason: unknown) => void
  private operationTail: Promise<void> = Promise.resolve()
  private closed = false

  constructor(private readonly transport: FlipperTransport) {
    this.unsubscribe.push(transport.onData((data) => this.receive(data)))
    this.unsubscribe.push(
      transport.onDisconnect((reason) => {
        const error = new FlipperError(i18nText("rpcConnectionLost"), "DISCONNECTED", reason)
        for (const command of this.pending.values()) {
          clearTimeout(command.timer)
          command.reject(error)
        }
        this.pending.clear()
        this.rpcStarted = false
        this.rejectSessionReady?.(error)
        this.resolveSessionReady = undefined
        this.rejectSessionReady = undefined
        this.emit("disconnect", { reason: String(reason ?? "") })
      })
    )
  }

  async start(timeout = 4_000): Promise<void> {
    this.closed = false
    this.decoder.reset()
    this.sessionPrefix = new Uint8Array(0)
    this.rpcStarted = this.transport.kind === "bluetooth"
    if (this.transport.kind === "serial") {
      this.sessionReady = new Promise<void>((resolve, reject) => {
        this.resolveSessionReady = resolve
        this.rejectSessionReady = reject
      })
      const ready = this.sessionReady
      const timer = setTimeout(() => {
        this.rejectSessionReady?.(
          new FlipperError(
            i18nText("rpcHandshakeTimeout"),
            "RPC_HANDSHAKE_TIMEOUT"
          )
        )
      }, timeout)
      await this.transport.write(new TextEncoder().encode("start_rpc_session\r"))
      await ready.finally(() => clearTimeout(timer))
    }
    await this.request("systemPingRequest", {}, timeout)
    this.rpcStarted = true
    this.emit("connected", { transport: this.transport.kind })
  }

  async stop(): Promise<void> {
    if (this.rpcStarted) {
      try {
        await this.request("empty", {}, 1_500, "stopSession")
      } catch {
        // Reopening the transport is used as the authoritative reset.
      }
    }
    this.rpcStarted = false
  }

  async close(): Promise<void> {
    this.closed = true
    this.pending.forEach((command) => {
      clearTimeout(command.timer)
      command.reject(new FlipperError(i18nText("rpcClientClosed"), "CLOSED"))
    })
    this.pending.clear()
    this.rejectSessionReady?.(
      new FlipperError(i18nText("rpcClientClosed"), "CLOSED")
    )
    this.resolveSessionReady = undefined
    this.rejectSessionReady = undefined
    this.unsubscribe.forEach((unsubscribe) => unsubscribe())
    this.unsubscribe.length = 0
    await this.transport.close()
  }

  request(
    content: string,
    payload: Record<string, unknown> = {},
    timeout = 8_000,
    contentOverride?: string
  ): Promise<any> {
    return this.exclusive(async () => {
      if (this.closed) {
        throw new FlipperError(i18nText("rpcClientIsClosed"), "CLOSED")
      }
      const commandId = this.nextCommandId()
      const promise = this.wait(commandId, timeout)
      const message: Record<string, unknown> = {
        commandId,
        hasNext: false,
        [contentOverride ?? content]: payload
      }
      void this.transport.write(encodeMain(message)).catch(promise.reject)
      return promise.value
    })
  }

  async writeChunks(
    path: string,
    bytes: Uint8Array,
    progress?: (progress: TransferProgress) => void
  ): Promise<void> {
    await this.exclusive(async () => {
      if (this.closed) {
        throw new FlipperError(i18nText("rpcClientIsClosed"), "CLOSED")
      }
      const commandId = this.nextCommandId()
      const wait = this.wait(commandId, Math.max(30_000, bytes.length * 20))
      const chunkSize = 512
      for (let offset = 0; offset <= bytes.length; offset += chunkSize) {
        const chunk = bytes.slice(offset, offset + chunkSize)
        await this.transport.write(
          encodeMain({
            commandId,
            hasNext: offset + chunkSize <= bytes.length,
            storageWriteRequest: {
              path,
              file: { data: chunk }
            }
          })
        )
        progress?.({
          id: `upload:${path}`,
          operation: "upload",
          name: path,
          completed: Math.min(offset + chunk.length, bytes.length),
          total: bytes.length
        })
        await new Promise((resolve) => setTimeout(resolve, 7))
      }
      await wait.value
    })
  }

  onEvent(listener: (event: string, detail: unknown) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  private wait(
    commandId: number,
    timeout: number
  ): { value: Promise<any>; reject: (reason: unknown) => void } {
    let resolvePromise!: (value: unknown) => void
    let rejectPromise!: (reason: unknown) => void
    const value = new Promise((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })
    const timer = setTimeout(() => {
      this.pending.delete(commandId)
      rejectPromise(
        new FlipperError(i18nText("rpcCommandTimeout", String(commandId)), "RPC_TIMEOUT")
      )
    }, timeout)
    this.pending.set(commandId, {
      commandId,
      chunks: [],
      resolve: resolvePromise,
      reject: rejectPromise,
      timer
    })
    return { value, reject: (reason) => this.reject(commandId, reason) }
  }

  private receive(data: Uint8Array): void {
    if (!this.rpcStarted) {
      const joined = new Uint8Array(this.sessionPrefix.length + data.length)
      joined.set(this.sessionPrefix)
      joined.set(data, this.sessionPrefix.length)
      this.sessionPrefix = joined
      const prefix = new TextEncoder().encode("start_rpc_session\r\n")
      const index = this.findSequence(joined, prefix)
      if (index >= 0) {
        const remainder = joined.slice(index + prefix.length)
        this.sessionPrefix = new Uint8Array(0)
        this.rpcStarted = true
        this.resolveSessionReady?.()
        this.resolveSessionReady = undefined
        this.rejectSessionReady = undefined
        if (remainder.length) this.decoder.push(remainder, (m) => this.handle(m))
        return
      }
      this.sessionPrefix = joined.slice(Math.max(0, joined.length - prefix.length + 1))
      return
    }
    this.decoder.push(data, (message) => this.handle(message))
  }

  private handle(message: Record<string, any>): void {
    if (message.content === "guiScreenFrame") {
      this.emit("screen-frame", message.guiScreenFrame)
      return
    }
    const commandId = Number(message.commandId ?? 0)
    if (!commandId) {
      this.emit("unsolicited", message)
      return
    }
    const pending = this.pending.get(commandId)
    if (!pending) return
    const status = String(message.commandStatus ?? "OK")
    if (status !== "OK") {
      this.reject(commandId, new RpcError(status))
      return
    }
    pending.chunks.push(message)
    if (!message.hasNext) {
      clearTimeout(pending.timer)
      this.pending.delete(commandId)
      pending.resolve(this.formatResponse(pending.chunks))
    }
  }

  private formatResponse(chunks: Record<string, any>[]): any {
    if (!chunks.length) return undefined
    const values = chunks
      .map((chunk) => {
        const content = chunk.content
        return typeof content === "string" && Object.hasOwn(chunk, content)
          ? chunk[content]
          : undefined
      })
      .filter((value) => value !== undefined)
    return values.length === 1 ? values[0] : values
  }

  private reject(commandId: number, reason: unknown): void {
    const pending = this.pending.get(commandId)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(commandId)
    pending.reject(reason)
  }

  private nextCommandId(): number {
    const id = this.commandId
    this.commandId = this.commandId === 0xffff_ffff ? 1 : this.commandId + 1
    return id
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.operationTail
    let release!: () => void
    this.operationTail = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await operation()
    } finally {
      release()
    }
  }

  private findSequence(haystack: Uint8Array, needle: Uint8Array): number {
    outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) continue outer
      }
      return i
    }
    return -1
  }

  private emit(event: string, detail: unknown): void {
    for (const listener of this.eventListeners) listener(event, detail)
  }
}

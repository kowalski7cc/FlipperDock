import { FlipperError } from "../shared/errors"
import { message } from "../shared/i18n"
import type { FlipperTransport } from "./transport"

export class CliSession {
  private readonly decoder = new TextDecoder()
  private readonly encoder = new TextEncoder()
  private readonly unsubscribe: Array<() => void>
  private writes: Promise<void> = Promise.resolve()
  private closed = false

  constructor(
    private readonly transport: FlipperTransport,
    output: (text: string) => void,
    disconnected: (reason: unknown) => void
  ) {
    this.unsubscribe = [
      transport.onData((data) => {
        const text = this.decoder.decode(data, { stream: true })
        if (text) output(text)
      }),
      transport.onDisconnect(disconnected)
    ]
  }

  start(): Promise<void> {
    return this.write("\r\n\x01\r\n")
  }

  write(text: string): Promise<void> {
    if (this.closed) {
      return Promise.reject(new FlipperError(message("cliSessionClosed"), "CLI_CLOSED"))
    }
    const write = this.writes.then(() => this.transport.write(this.encoder.encode(text)))
    this.writes = write.catch(() => undefined)
    return write
  }

  async close(interrupt = true): Promise<void> {
    if (this.closed) return
    try {
      if (interrupt) await this.write("\x03")
      else await this.writes
    } finally {
      this.closed = true
      this.unsubscribe.forEach((unsubscribe) => unsubscribe())
    }
  }
}

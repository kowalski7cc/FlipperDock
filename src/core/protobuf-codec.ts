import { Reader } from "protobufjs/minimal"
import { PB } from "../generated/protobuf.js"

export interface EncodedMain {
  data: Uint8Array
}

const Main = PB.Main

export function encodeMain(message: Record<string, unknown>): Uint8Array {
  const value = Main.fromObject(message)
  return Main.encodeDelimited(value).finish()
}

export function decodeMain(data: Uint8Array): Record<string, any> {
  const value = Main.toObject(Main.decodeDelimited(data), {
    bytes: Uint8Array,
    enums: String,
    longs: Number,
    defaults: true,
    oneofs: true
  })
  return value as Record<string, any>
}

export class MainDecoder {
  private buffer = new Uint8Array(0)

  push(
    data: Uint8Array,
    consumer: (message: Record<string, any>) => void
  ): void {
    const joined = new Uint8Array(this.buffer.length + data.length)
    joined.set(this.buffer)
    joined.set(data, this.buffer.length)
    this.buffer = joined

    const reader = Reader.create(this.buffer)
    let lastComplete = 0
    while (reader.pos < reader.len) {
      const start = reader.pos
      try {
        const encoded = Main.decodeDelimited(reader)
        consumer(
          Main.toObject(encoded, {
            bytes: Uint8Array,
            enums: String,
            longs: Number,
            defaults: true,
            oneofs: true
          }) as Record<string, any>
        )
        lastComplete = reader.pos
      } catch (error) {
        if (error instanceof RangeError || String(error).includes("index out of range")) {
          reader.pos = start
          break
        }
        throw error
      }
    }
    this.buffer = this.buffer.slice(lastComplete)
  }

  reset(): void {
    this.buffer = new Uint8Array(0)
  }
}

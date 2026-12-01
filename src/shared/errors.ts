export class FlipperError extends Error {
  constructor(
    message: string,
    public readonly code = "FLIPPER_ERROR",
    public override readonly cause?: unknown
  ) {
    super(message)
    this.name = "FlipperError"
  }
}

export class RpcError extends FlipperError {
  constructor(
    public readonly commandStatus: string,
    message?: string
  ) {
    super(message ?? commandStatus, commandStatus)
    this.name = "RpcError"
  }
}

export class TransportError extends FlipperError {
  constructor(message: string, cause?: unknown) {
    super(message, "TRANSPORT_ERROR", cause)
    this.name = "TransportError"
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

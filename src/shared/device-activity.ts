import { FlipperError } from "./errors"
import { message } from "./i18n"

export async function withDeviceActivity<T>(
  ensureHost: () => Promise<unknown>,
  action: () => Promise<T>,
  kind: "activity" | "firmware" = "activity"
): Promise<T> {
  await ensureHost()
  const owner = crypto.randomUUID()
  const port = chrome.runtime.connect({ name: `flipper-${kind}:${owner}` })
  try {
    const disconnected = new Promise<never>((_resolve, reject) => {
      port.onDisconnect.addListener(() => reject(new FlipperError(message("deviceActivityConnectionClosed"))))
    })
    const ready = new Promise<void>((resolve, reject) => {
      port.onMessage.addListener((message: unknown) => {
        if (!message || typeof message !== "object") return
        if ("error" in message) reject(new FlipperError(String(message.error)))
        else if ("ready" in message) resolve()
      })
    })
    await Promise.race([ready, disconnected])
    return await Promise.race([action(), disconnected])
  } finally {
    port.disconnect()
  }
}

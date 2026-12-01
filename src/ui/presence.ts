export function trackUiPresence(): () => void {
  let stopped = false
  let port: chrome.runtime.Port | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  const connect = (): void => {
    if (stopped) return
    port = chrome.runtime.connect({ name: "flipper-ui" })
    port.onDisconnect.addListener(() => {
      if (!stopped) retry = setTimeout(connect, 1_000)
    })
  }
  connect()
  return () => {
    stopped = true
    if (retry) clearTimeout(retry)
    port?.disconnect()
  }
}

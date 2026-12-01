import createMfkey from "./mfkey-runtime.mjs"

globalThis.self.onmessage = async (event) => {
  if (event.data.operation !== "start") return
  const args = event.data.data
  if (!Array.isArray(args) || args.length !== 7 ||
      !args.every((value) => typeof value === "string" && /^(?:0x)?[0-9a-f]{1,8}$/i.test(value))) {
    globalThis.self.postMessage({ operation: "error", data: "MFKEY_INVALID_DATA" })
    return
  }

  try {
    const output = []
    const errors = []
    const runtime = await createMfkey({
      print: (line) => output.push(line),
      printErr: (line) => errors.push(line)
    })
    const status = runtime.callMain([...args])
    const key = output.join("\n").match(/Found Key: \[([0-9a-f]{12})\]/i)?.[1]
    if (status !== 0 || !key) {
      globalThis.self.postMessage({ operation: "error", data: errors.join("\n") || "MFKEY_NO_KEY" })
      return
    }
    globalThis.self.postMessage({ operation: "output", data: key })
  } catch (error) {
    globalThis.self.postMessage({ operation: "error", data: error instanceof Error ? error.message : String(error) })
  }
}

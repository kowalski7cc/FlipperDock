import { readFile } from "node:fs/promises"
import { pathToFileURL, URL } from "node:url"
import process from "node:process"

const responses = []
globalThis.self = { postMessage: (value) => responses.push(value) }
globalThis.fetch = async (value) => {
  const url = new URL(value)
  if (url.protocol !== "file:") throw new Error(`Unexpected network request: ${url}`)
  return new globalThis.Response(await readFile(url), { headers: { "content-type": "application/wasm" } })
}

await import(pathToFileURL(process.argv[2]).href)
await globalThis.self.onmessage({
  data: {
    operation: "start",
    data: ["2a234f80", "240bd022", "ad2e1687", "57e6f7e4", "18a4bd3e", "accc1a23", "6f10e401"]
  }
})
await globalThis.self.onmessage({ data: { operation: "start", data: ["invalid"] } })
globalThis.console.log(JSON.stringify(responses))

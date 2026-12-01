import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import test from "node:test"

test("bundled MFKey recovers the published test key without network access", () => {
  const fixture = fileURLToPath(new URL("./fixtures/mfkey-worker.mjs", import.meta.url))
  const worker = fileURLToPath(new URL("../src/workers/mfkey.js", import.meta.url))
  const result = spawnSync(process.execPath, [fixture, worker], {
    encoding: "utf8",
    timeout: 15_000
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [
    { operation: "output", data: "a0a1a2a3a4a5" },
    { operation: "error", data: "MFKEY_INVALID_DATA" }
  ])
})

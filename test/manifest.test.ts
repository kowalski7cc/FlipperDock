import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"

test("MV3 manifest exposes the required provider and offscreen runtime", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../manifest.json", import.meta.url), "utf8")
  ) as Record<string, any>
  assert.equal(manifest.manifest_version, 3)
  assert.ok(manifest.permissions.includes("fileSystemProvider"))
  assert.ok(manifest.permissions.includes("offscreen"))
  assert.ok(manifest.permissions.includes("contextMenus"))
  for (const origin of [
    "https://api.github.com/*",
    "https://catalog.flipperzero.one/*",
    "https://update.flipperzero.one/*",
    "https://infrared.flipperzero.one/*",
    "https://cdn.flipper.net/*"
  ]) {
    assert.ok(manifest.host_permissions.includes(origin))
    assert.ok(!manifest.optional_host_permissions.includes(origin))
  }
  assert.ok(manifest.optional_host_permissions.includes("https://raw.githubusercontent.com/*"))
  assert.ok(!manifest.host_permissions.includes("https://raw.githubusercontent.com/*"))
  assert.equal(manifest.background.service_worker, "dist/background.js")
  assert.equal(manifest.background.type, "module")
  assert.equal(manifest.file_system_provider_capabilities.configurable, true)
  assert.ok(
    !manifest.content_security_policy.extension_pages
      .split(/\s+/)
      .includes("'unsafe-eval'")
  )
})

test("protobuf bindings are static and MV3 CSP-safe", async () => {
  const codec = await readFile(
    new URL("../src/core/protobuf-codec.ts", import.meta.url),
    "utf8"
  )
  const generated = await readFile(
    new URL("../src/generated/protobuf.js", import.meta.url),
    "utf8"
  )
  assert.doesNotMatch(codec, /Root\.fromJSON/)
  assert.doesNotMatch(generated, /new Function|eval\(/)
})

test("firmware channels are initially collapsed and stable is the first choice", async () => {
  const shell = await readFile(new URL("../src/ui/components/app-shell.tsx", import.meta.url), "utf8")
  assert.doesNotMatch(shell, /data-view="update"/)
  assert.match(shell, /id="firmware-section"/)
  const advanced = shell.match(/<details className="firmware-advanced">([\s\S]*?)<\/details>/)?.[1]
  assert.ok(advanced)
  const channel = advanced.match(/<select id="firmware-channel">([\s\S]*?)<\/select>/)?.[1]
  assert.ok(channel)
  assert.deepEqual(Array.from(channel.matchAll(/<option value="([^"]+)"/g), (match) => match[1]),
    ["release", "release-candidate", "development"])
})

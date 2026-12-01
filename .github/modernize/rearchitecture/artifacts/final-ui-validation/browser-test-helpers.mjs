import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
export const { chromium } = require("playwright")
export const AxeBuilder = require("@axe-core/playwright").default
export const repo = process.cwd()
export const evidenceDir = path.resolve(repo, ".github/modernize/rearchitecture/artifacts/final-ui-validation")
export const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "flipperdock-final-package-"))
export const extensionDir = path.join(tempDir, "unpacked")
fs.mkdirSync(extensionDir, { recursive: true })
execFileSync("unzip", ["-q", "-o", path.join(repo, "flipperdock.zip"), "-d", extensionDir])

export async function openApp({ name, viewport = { width: 1440, height: 1000 }, videoDir } = {}) {
  const context = await chromium.launchPersistentContext(path.join(tempDir, `profile-${name}`), {
    headless: false,
    executablePath: chromium.executablePath(),
    viewport,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      "--no-sandbox"
    ],
    ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 1440, height: 1000 } } } : {})
  })
  await new Promise(resolve => setTimeout(resolve, 500))
  const worker = context.serviceWorkers().find(item => item.url().endsWith("/dist/background.js"))
  if (!worker) {
    await context.close()
    throw new Error("The packaged MV3 background service worker did not start")
  }
  const extensionId = new URL(worker.url()).host
  let page = context.pages().find(item => item.url() === `chrome-extension://${extensionId}/dist/app.html`)
  if (!page) page = await context.newPage()
  const response = await page.goto(`chrome-extension://${extensionId}/dist/app.html`, {
    waitUntil: "domcontentloaded",
    timeout: 20_000
  })
  await page.waitForSelector("#app")
  return { context, page, extensionId, response }
}

import fs from "node:fs"
import path from "node:path"
import { openApp } from "./final-ui-validation/browser-test-helpers.mjs"

const out = path.resolve(".github/modernize/rearchitecture/artifacts/followup-ui-evidence")
fs.mkdirSync(out, { recursive: true })
for (const [mode, reducedMotion] of [["default", "no-preference"], ["reduced", "reduce"]]) {
  const run = await openApp({ name: `followup-motion-${mode}`, videoDir: out })
  await run.page.emulateMedia({ colorScheme: "light", reducedMotion })
  await run.page.mouse.move(0, 0)
  await run.page.waitForTimeout(500)
  await run.page.locator(".overview-device").hover()
  await run.page.waitForTimeout(1000)
  const video = run.page.video()
  await run.context.close()
  const destination = path.join(out, `dolphin-${mode}.webm`)
  fs.renameSync(await video.path(), destination)
  console.log(`${mode}: ${destination}`)
}

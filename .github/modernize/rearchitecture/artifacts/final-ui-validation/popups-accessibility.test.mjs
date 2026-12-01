import assert from "node:assert/strict"
import { test } from "node:test"
import { AxeBuilder, openApp } from "./browser-test-helpers.mjs"

const routes = [
  ["Overview", "dashboard"],
  ["Files", "files"],
  ["Console", "console"],
  ["Remote", "remote"],
  ["NFC tools", "nfc"],
  ["Pulse plotter", "pulse"],
  ["Infrared", "infrared"],
  ["Apps", "apps"]
]
const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]

test("packaged popups and views meet automated accessibility rules", async () => {
  const run = await openApp({ name: "accessibility" })
  const scans = []
  try {
    for (const scheme of ["light", "dark"]) {
      await run.page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" })
      for (const [label, key] of routes) {
        await run.page.getByRole("button", { name: label, exact: true }).click()
        await run.page.waitForFunction(
          key => document.querySelector(`[data-view="${key}"]`)?.getAttribute("aria-current") === "page" &&
            document.querySelector(`#view-${key}`)?.hidden === false,
          key,
          { timeout: 10_000 }
        )
        await run.page.waitForTimeout(300)
        const result = await new AxeBuilder({ page: run.page }).withTags(tags).analyze()
        scans.push({ label, scheme, violations: result.violations.length, incomplete: result.incomplete.length })
      }

      for (const view of ["remote", "console"]) {
        const popup = await run.context.newPage()
        try {
          await popup.setViewportSize({ width: 400, height: 760 })
          await popup.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" })
          await popup.goto(`chrome-extension://${run.extensionId}/dist/popup.html?view=${view}`, {
            waitUntil: "domcontentloaded"
          })
          await popup.waitForSelector("#popup-title")
          await popup.waitForTimeout(300)
          const result = await new AxeBuilder({ page: popup }).withTags(tags).analyze()
          const heading = await popup.locator("#popup-title").textContent()
          assert.equal((await popup.locator("h1:visible").count()), 1)
          assert.equal(await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
          scans.push({ label: `popup-${view}`, scheme, heading: heading.trim(), violations: result.violations.length, incomplete: result.incomplete.length })
        } finally {
          await popup.close()
        }
      }
    }
    assert.equal(scans.length, 20)
    assert.equal(scans.reduce((sum, item) => sum + item.violations, 0), 0)
    console.log(JSON.stringify({
      tags,
      scans,
      totals: {
        scans: scans.length,
        violations: scans.reduce((sum, item) => sum + item.violations, 0),
        incomplete: scans.reduce((sum, item) => sum + item.incomplete, 0)
      }
    }, null, 2))
  } finally {
    await run.context.close()
  }
})

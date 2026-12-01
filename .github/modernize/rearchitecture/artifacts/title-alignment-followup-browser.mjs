import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { chromium, openApp } from "./final-ui-validation/browser-test-helpers.mjs"

const root = path.resolve(".github/modernize/rearchitecture/artifacts")
const previous = path.join(root, "title-dedupe-evidence")
const output = path.join(root, "title-alignment-followup-evidence")
fs.mkdirSync(output, { recursive: true })
const files = [
  "app-dashboard-light.png", "app-files-light.png", "app-console-light.png", "app-remote-light.png",
  "app-nfc-light.png", "app-pulse-light.png", "app-infrared-light.png", "app-apps-light.png",
  "app-dashboard-dark.png", "app-nfc-dark.png", "popup-console-light.png", "popup-console-dark.png",
  "popup-remote-light.png", "popup-remote-dark.png"
]
const routes = [
  ["Overview", "dashboard", "Flipper Zero"], ["Files", "files", "Flipper files"],
  ["Console", "console", "Device console"], ["Remote", "remote", "Remote control"],
  ["NFC tools", "nfc", "NFC utilities"], ["Pulse plotter", "pulse", "Pulse plotter"],
  ["Infrared", "infrared", "Infrared remotes"], ["Apps", "apps", "Apps"]
]
const run = await openApp({ name: "title-alignment-followup", viewport: { width: 1280, height: 900 } })
const report = { views: [], popups: [], screenshotReview: [], artwork: {} }
async function collect(page, scope) {
  return page.evaluate(selector => {
    const root = document.querySelector(selector)
    const visible = el => !el.closest("[hidden],[aria-hidden=true],.sr-only") && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden"
    const titles = [...root.querySelectorAll("h1,.page-title")].filter(visible)
    const title = titles[0]
    const rect = title.getBoundingClientRect()
    const css = getComputedStyle(title)
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let matches = 0
    for (let n; (n = walker.nextNode());) if (n.textContent.trim() === title.textContent.trim() && visible(n.parentElement)) matches++
    return {
      count: titles.length, matches, text: title.textContent.trim(),
      x: rect.x, y: rect.y, fontSize: css.fontSize, weight: css.fontWeight,
      lineHeight: css.lineHeight, color: css.color, margin: css.margin,
      sections: [...root.querySelectorAll("h2,h3")].filter(visible).map(el => el.textContent.trim())
    }
  }, scope)
}
try {
  for (const scheme of ["light", "dark"]) {
    await run.page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" })
    for (const [label, key, title] of routes) {
      await run.page.getByRole("button", { name: label, exact: true }).click()
      await run.page.waitForFunction(k => document.querySelector(`[data-view="${k}"]`)?.getAttribute("aria-current") === "page", key)
      await run.page.evaluate(() => { document.scrollingElement.scrollTo(0, 0); document.querySelector("#content").scrollTo?.(0, 0) })
      await run.page.waitForTimeout(200)
      const actual = await collect(run.page, `#view-${key}`)
      assert.equal(actual.count, 1, key)
      assert.equal(actual.matches, 1, key)
      assert.equal(actual.text, title)
      assert.equal(actual.x, 284, key)
      assert.equal(actual.y, 104, key)
      assert.equal(actual.fontSize, "19px")
      assert.equal(actual.weight, "650")
      assert.equal(actual.lineHeight, "23.75px")
      report.views.push({ key, scheme, ...actual })
      if (key === "dashboard") {
        assert(actual.sections.includes("Device Info") && actual.sections.includes("Firmware Update") && actual.sections.includes("Activity"))
        report.artwork[scheme] = await run.page.evaluate(() => ({
          device: getComputedStyle(document.querySelector(".overview-illustration")).backgroundImage,
          screen: getComputedStyle(document.querySelector(".overview-illustration"), "::after").backgroundImage,
          removedBlobCount: document.querySelectorAll(".dolphin-ornament").length
        }))
        assert.match(report.artwork[scheme].screen, /flipper-screen-default/)
        assert.equal(report.artwork[scheme].removedBlobCount, 0)
      }
      if (key === "nfc") assert(actual.sections.includes("Crack MFKey32 nonces") && actual.sections.includes("Edit NFC dump"))
      if (key === "infrared") assert(actual.sections.includes("Library") && actual.sections.includes("Remote buttons"))
      const name = `app-${key}-${scheme}.png`
      if (files.includes(name)) await run.page.screenshot({ path: path.join(output, name) })
    }
  }
  for (const view of ["console", "remote"]) {
    const created = run.context.waitForEvent("page")
    await run.page.evaluate(v => chrome.windows.create({ url: chrome.runtime.getURL(`dist/popup.html?view=${v}`), type: "popup", width: 850, height: 700 }), view)
    const page = await created
    await page.waitForSelector("#popup-title")
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" })
      await page.waitForTimeout(200)
      const actual = await collect(page, ".popup-content")
      assert.equal(actual.count, 1)
      assert.equal(actual.matches, 1)
      assert.equal(actual.text, view === "console" ? "Device console" : "Remote control")
      assert.equal(actual.x, 16)
      assert.equal(actual.y, 88)
      assert.equal(actual.fontSize, "19px")
      assert.equal(actual.weight, "650")
      assert.equal(actual.lineHeight, "23.75px")
      report.popups.push({ view, scheme, ...actual })
      await page.screenshot({ path: path.join(output, `popup-${view}-${scheme}.png`) })
    }
    await page.close()
  }
  // Open every previous and current PNG in Chromium; make labeled contact sheets for visual inspection.
  const browser = await chromium.launch({ headless: true })
  try {
    for (const [kind, dir] of [["previous", previous], ["current", output]]) {
      for (let part = 0; part < 2; part++) {
        const subset = files.slice(part * 7, part * 7 + 7)
        const page = await browser.newPage({ viewport: { width: 1500, height: 2400 } })
        const figures = subset.map(name => {
          const bytes = fs.readFileSync(path.join(dir, name))
          report.screenshotReview.push({ kind, name, bytes: bytes.length })
          return `<figure><figcaption>${name}</figcaption><img src="data:image/png;base64,${bytes.toString("base64")}"></figure>`
        }).join("")
        await page.setContent(`<style>body{margin:0;background:#ccc;display:grid;grid-template-columns:repeat(2,1fr);gap:8px}figure{margin:0}figcaption{font:18px sans-serif;background:#fff}img{width:100%;height:auto;display:block}</style>${figures}`)
        assert.equal(await page.locator("img").count(), 7)
        assert.equal(await page.locator("img").evaluateAll(images => images.filter(image => image.complete && image.naturalWidth > 0).length), 7)
        await page.screenshot({ path: path.join(output, `${kind}-contact-${part + 1}.png`), fullPage: true })
        await page.close()
      }
    }
  } finally { await browser.close() }
  fs.writeFileSync(path.join(output, "report.json"), JSON.stringify(report, null, 2))
  console.log(`PASS ${report.views.length} page checks, ${report.popups.length} popup checks, ${report.screenshotReview.length} screenshots loaded in Chromium`)
} finally {
  await run.context.close()
}

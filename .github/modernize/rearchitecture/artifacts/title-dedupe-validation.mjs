import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { AxeBuilder, openApp } from "./final-ui-validation/browser-test-helpers.mjs"
const out = path.resolve(".github/modernize/rearchitecture/artifacts/title-dedupe-evidence")
const routes = [["Overview","dashboard","Flipper Zero"],["Files","files","Flipper files"],["Console","console","Device console"],["Remote","remote","Remote control"],["NFC tools","nfc","NFC utilities"],["Pulse plotter","pulse","Pulse plotter"],["Infrared","infrared","Infrared remotes"],["Apps","apps","Apps"]]
const run = await openApp({ name: "title-dedupe", viewport: { width: 1280, height: 900 } })
const page = run.page
const report = { views: [], popups: [], axe: [] }
const tags = ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]
// Enumerate every visible text node (in-viewport-independent) with its element's computed style.
function collector(scope) {
  return (scope) => {
    const rootEl = document.querySelector(scope) ?? document.body
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT)
    const texts = []
    for (let n; (n = walker.nextNode());) {
      const t = n.textContent.trim(); if (!t) continue
      const el = n.parentElement
      if (!el || el.closest("[hidden],.sr-only,script,style,[aria-hidden=true]") || !el.getClientRects().length) continue
      const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none") continue
      texts.push({ text: t.slice(0, 80), tag: el.tagName.toLowerCase(), cls: el.className?.toString?.().slice(0,40), size: cs.fontSize, color: cs.color })
    }
    const titles = [...rootEl.querySelectorAll("h1,.page-title,.eyebrow")].filter(e => e.getClientRects().length && !e.closest("[hidden]")).map(e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { text: e.textContent.trim(), tag: e.tagName.toLowerCase(), size: cs.fontSize, weight: cs.fontWeight, color: cs.color, left: Math.round(r.left), top: Math.round(r.top), margin: cs.margin } })
    return { texts, titles, svgInOverview: [...rootEl.querySelectorAll(".dolphin-ornament")].length }
  }
}
async function check(p, scope, label, expected, bucket) {
  const r = await p.evaluate(collector(), scope)
  assert.equal(r.titles.length, 1, `${label}: ${JSON.stringify(r.titles)}`)
  assert.equal(r.titles[0].text, expected)
  assert.equal(r.titles[0].size, "19px")
  assert.equal(r.svgInOverview, 0)
  bucket.push({ label, title: r.titles[0], visibleTextSample: r.texts.map(t => t.text).slice(0, 60) })
  return r
}
async function scan(p, name, scheme) { const r = await new AxeBuilder({ page: p }).withTags(tags).analyze(); report.axe.push({ name, scheme, violations: r.violations.map(v => v.id), incomplete: r.incomplete.map(v=>v.id) }); assert.equal(r.violations.length, 0, `${name} ${scheme}: ${r.violations.map(v=>v.id)}`) }
try {
  for (const scheme of ["light","dark"]) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" })
    for (const [label, key, title] of routes) {
      await page.getByRole("button", { name: label, exact: true }).click()
      await page.waitForFunction(k => document.querySelector(`[data-view="${k}"]`)?.getAttribute("aria-current") === "page", key)
      await page.waitForTimeout(300)
      const r = await check(page, `#view-${key}`, `${key}/${scheme}`, title, report.views)
      // no other visible text equals/duplicates the title or names an old eyebrow
      const dup = r.texts.filter(t => ["Your device","Storage","Keys and dumps","Sub-GHz capture analysis","Remote library and blaster","Flipper Application Catalog"].includes(t.text) || (t.text === title && t.tag !== "h1"))
      assert.deepEqual(dup, [], `duplicate text in ${key}: ${JSON.stringify(dup)}`)
      await scan(page, key, scheme)
      await page.evaluate(() => { document.scrollingElement.scrollTo(0,0); document.querySelector("#content").scrollTo?.(0,0) }); if (scheme === "light") await page.screenshot({ path: path.join(out, `app-${key}-${scheme}.png`) })
      if (scheme === "dark" && ["dashboard","nfc"].includes(key)) await page.screenshot({ path: path.join(out, `app-${key}-${scheme}.png`) })
    }
  }
  for (const view of ["console","remote"]) {
    const created = run.context.waitForEvent("page")
    await page.evaluate(v => chrome.windows.create({ url: chrome.runtime.getURL(`dist/popup.html?view=${v}`), type: "popup", width: 850, height: 700 }), view)
    const p = await created
    await p.waitForSelector("#popup-title")
    await p.waitForTimeout(800)
    for (const scheme of ["light","dark"]) {
      await p.emulateMedia({ colorScheme: scheme })
      const r = await p.evaluate(collector(), ".popup-content")
      assert.equal(r.titles.length, 1)
      assert.equal(r.titles[0].text, view === "remote" ? "Remote control" : "Device console")
      assert.equal(r.titles[0].size, "19px")
      const dupTexts = r.texts.filter(t => t.text === r.titles[0].text)
      assert.equal(dupTexts.length, 1)
      report.popups.push({ view, scheme, title: r.titles[0], visibleText: r.texts.map(t=>t.text) })
      await scan(p, `popup-${view}`, scheme)
      await p.screenshot({ path: path.join(out, `popup-${view}-${scheme}.png`) })
    }
    await p.close()
  }
} finally {
  fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2))
  await run.context.close()
}
console.log("OK views", report.views.length, "popups", report.popups.length, "axe violations", report.axe.reduce((a,b)=>a+b.violations.length,0))

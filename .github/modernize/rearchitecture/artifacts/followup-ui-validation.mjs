import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { AxeBuilder, openApp } from "./final-ui-validation/browser-test-helpers.mjs"

const out = path.resolve(".github/modernize/rearchitecture/artifacts/followup-ui-evidence")
fs.mkdirSync(out, { recursive: true })
const routes = [
  ["Overview", "dashboard"], ["Files", "files"], ["Console", "console"],
  ["Remote", "remote"], ["NFC tools", "nfc"], ["Pulse plotter", "pulse"],
  ["Infrared", "infrared"], ["Apps", "apps"]
]
// No context-wide viewport override: Chrome's created popup determines its real viewport.
const run = await openApp({ name: "followup", viewport: null })
const page = run.page
const report = { headings: [], accessibility: [], measurements: [], remote: [], preferences: [] }
const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]
async function scan(page, name, scheme) {
  const result = await new AxeBuilder({ page }).withTags(tags).analyze()
  report.accessibility.push({ name, scheme, violations: result.violations.map(item => item.id), incomplete: result.incomplete.map(item => item.id) })
}
async function measure(page, kind) {
  for (const [width, height] of [[850, 650], [650, 500], [1000, 800], [850, 650]]) {
    await page.setViewportSize({ width, height })
    const samples = []
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(500)
      samples.push(await page.evaluate(() => {
        const terminal = document.querySelector("#terminal")
        const screen = terminal.querySelector(".xterm-screen")
        return { terminal: [terminal.clientWidth, terminal.clientHeight], screen: [screen.clientWidth, screen.clientHeight], document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight] }
      }))
    }
    assert.ok(samples.every(sample => JSON.stringify(sample) === JSON.stringify(samples[0])), `${kind} changes at ${width}x${height}: ${JSON.stringify(samples)}`)
    assert.ok(samples[0].screen[1] <= samples[0].terminal[1] - 36, `${kind} screen exceeds available inner height: ${JSON.stringify(samples[0])}`)
    report.measurements.push({ kind, viewport: [width, height], intervalMs: 500, samples })
  }
}
async function popup(view) {
  const created = run.context.waitForEvent("page")
  await page.evaluate(view => chrome.windows.create({
    url: chrome.runtime.getURL(`dist/popup.html?view=${view}`),
    type: "popup", width: view === "remote" ? 800 : 850, height: view === "remote" ? 720 : 650
  }), view)
  const popupPage = await created
  await popupPage.waitForSelector("#popup-title")
  return popupPage
}
try {
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" })
    for (const [label, key] of routes) {
      await page.getByRole("button", { name: label, exact: true }).click()
      await page.waitForFunction(key => document.querySelector(`[data-view="${key}"]`)?.getAttribute("aria-current") === "page", key)
      await page.waitForTimeout(300)
      const headings = await page.locator("#content h1:visible").evaluateAll(items => items.map(item => ({ text: item.textContent.trim(), color: getComputedStyle(item).color, size: getComputedStyle(item).fontSize })))
      assert.equal(headings.length, 1)
      assert.equal(headings[0].size, "19px")
      report.headings.push({ scheme, key, headings })
      await scan(page, key, scheme)
    }
  }
  await page.getByRole("button", { name: "Console", exact: true }).click()
  await page.waitForSelector("#terminal .xterm")
  await measure(page, "main")
  const consolePage = await popup("console")
  await consolePage.waitForSelector("#terminal .xterm")
  for (const scheme of ["light", "dark"]) {
    await consolePage.emulateMedia({ colorScheme: scheme })
    const headings = await consolePage.locator("h1:visible").evaluateAll(items => items.map(item => ({ text: item.textContent.trim(), color: getComputedStyle(item).color, size: getComputedStyle(item).fontSize })))
    assert.equal(headings.length, 1)
    assert.equal(headings[0].size, "19px")
    report.headings.push({ scheme, key: "popup-console", headings })
    await scan(consolePage, "popup-console", scheme)
  }
  await measure(consolePage, "popup")
  report.cursor = []
  await consolePage.locator(".xterm-helper-textarea").focus()
  for (const reducedMotion of ["no-preference", "reduce", "no-preference"]) {
    await consolePage.emulateMedia({ reducedMotion })
    await consolePage.waitForTimeout(300)
    const cursor = await consolePage.evaluate(() => ({
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      className: document.querySelector(".xterm-cursor")?.className ?? null,
      animation: document.querySelector(".xterm-cursor") ? getComputedStyle(document.querySelector(".xterm-cursor")).animationName : null
    }))
    assert.ok(cursor.className, "xterm cursor should be rendered")
    assert.equal(cursor.className.includes("xterm-cursor-blink"), reducedMotion === "no-preference")
    report.cursor.push(cursor)
  }
  await consolePage.screenshot({ path: path.join(out, "console.png") })
  await consolePage.close()

  const remotePage = await popup("remote")
  for (const scheme of ["light", "dark"]) {
    await remotePage.emulateMedia({ colorScheme: scheme })
    const remote = await remotePage.evaluate(() => {
      const stage = document.querySelector(".remote-stage")
      const main = document.querySelector(".popup-content")
      const heading = document.querySelector("h1")
      const r = stage.getBoundingClientRect()
      return {
        scheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        viewport: [innerWidth, innerHeight], outer: [outerWidth, outerHeight],
        stage: [r.left, r.right, r.bottom], padding: getComputedStyle(main).padding,
        border: getComputedStyle(stage).borderWidth, shadow: getComputedStyle(stage).boxShadow,
        background: getComputedStyle(main).backgroundImage,
        heading: { text: heading.textContent.trim(), size: getComputedStyle(heading).fontSize, color: getComputedStyle(heading).color },
        titleCount: [...document.querySelectorAll("h1")].filter(item => item.getClientRects().length).length
      }
    })
    assert.equal(remote.titleCount, 1)
    assert.equal(remote.heading.size, "19px")
    assert.equal(remote.stage[0], 0)
    assert.equal(remote.stage[1], remote.viewport[0])
    assert.equal(remote.border, "0px")
    assert.equal(remote.shadow, "none")
    report.remote.push(remote)
    report.headings.push({ scheme, key: "popup-remote", headings: [remote.heading] })
    await scan(remotePage, "popup-remote", scheme)
    await remotePage.screenshot({ path: path.join(out, `remote-${scheme}.png`) })
  }
  await remotePage.locator(".remote-stage").focus()
  const focus = await remotePage.evaluate(() => ({ active: document.activeElement.className, outline: getComputedStyle(document.querySelector(".remote-screen")).outlineStyle }))
  assert.equal(focus.outline, "solid")
  report.remoteFocus = focus
  await remotePage.close()

  await page.setViewportSize({ width: 1200, height: 900 })
  await page.getByRole("button", { name: "Overview", exact: true }).click()
  for (const [colorScheme, reducedMotion] of [["light", "no-preference"], ["dark", "reduce"]]) {
    await page.emulateMedia({ colorScheme, reducedMotion })
    await page.locator(".overview-device").hover()
    const values = await page.evaluate(() => {
      const spinner = document.createElement("span")
      spinner.className = "spinner"
      document.body.append(spinner)
      const values = {
        dark: matchMedia("(prefers-color-scheme: dark)").matches,
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
        body: getComputedStyle(document.body).backgroundColor,
        scheme: getComputedStyle(document.documentElement).colorScheme,
        meta: document.querySelector('meta[name="color-scheme"]').content,
        dolphinAnimation: getComputedStyle(document.querySelector(".dolphin-ornament")).animationName,
        spinnerAnimation: getComputedStyle(spinner).animationName,
        hoverTransition: getComputedStyle(document.querySelector("#overview-screen-button"), "::before").transitionDuration
      }
      spinner.remove()
      return values
    })
    assert.equal(values.dolphinAnimation, reducedMotion === "reduce" ? "none" : "dolphin-greeting")
    assert.equal(values.spinnerAnimation, reducedMotion === "reduce" ? "none" : "spin")
    assert.equal(values.scheme, "light dark")
    assert.equal(values.meta, "light dark")
    report.preferences.push(values)
    await page.screenshot({ path: path.join(out, `overview-${colorScheme}.png`) })
  }
  assert.notEqual(report.preferences[0].body, report.preferences[1].body)
  assert.ok(report.accessibility.every(item => item.violations.length === 0), JSON.stringify(report.accessibility))
  console.log(JSON.stringify(report, null, 2))
} finally {
  await run.context.close()
}

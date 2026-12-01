import assert from "node:assert/strict"
import { test } from "node:test"
import { openApp } from "./browser-test-helpers.mjs"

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

test("all packaged app views navigate at desktop and narrow widths", async () => {
  const run = await openApp({ name: "navigation" })
  try {
    const desktop = []
    for (const [label, key] of routes) {
      await run.page.getByRole("button", { name: label, exact: true }).click()
      await run.page.waitForFunction(
        key => document.querySelector(`[data-view="${key}"]`)?.getAttribute("aria-current") === "page" &&
          document.querySelector(`#view-${key}`)?.hidden === false,
        key,
        { timeout: 10_000 }
      )
      const state = await run.page.evaluate(key => ({
        activeViews: [...document.querySelectorAll("#content > .view:not([hidden])")].map(item => item.id),
        activeNav: [...document.querySelectorAll(".nav-item[aria-current='page']")].map(item => item.dataset.view),
        headings: [...document.querySelectorAll("#content h1")].filter(item => item.getClientRects().length).map(item => item.textContent.trim()),
        viewportWidth: innerWidth,
        documentWidth: document.documentElement.scrollWidth
      }), key)
      assert.deepEqual(state.activeViews, [`view-${key}`])
      assert.deepEqual(state.activeNav, [key])
      assert.equal(state.headings.length, 1)
      assert.ok(state.documentWidth <= state.viewportWidth)
      desktop.push({ label, ...state })
    }

    await run.page.setViewportSize({ width: 390, height: 844 })
    const narrow = []
    for (const [label, key] of routes) {
      await run.page.getByRole("button", { name: label, exact: true }).click()
      await run.page.waitForFunction(
        key => document.querySelector(`[data-view="${key}"]`)?.getAttribute("aria-current") === "page",
        key,
        { timeout: 10_000 }
      )
      const state = await run.page.evaluate(key => ({
        visible: !document.querySelector(`#view-${key}`).hidden,
        viewportWidth: innerWidth,
        documentWidth: document.documentElement.scrollWidth
      }), key)
      assert.equal(state.visible, true)
      assert.ok(state.documentWidth <= state.viewportWidth)
      narrow.push({ label, ...state })
    }

    await run.page.reload({ waitUntil: "domcontentloaded" })
    await run.page.waitForSelector("#app")
    await run.page.keyboard.press("Tab")
    const skipLink = await run.page.evaluate(() => ({
      className: document.activeElement.className,
      outline: getComputedStyle(document.activeElement).outlineStyle,
      transform: getComputedStyle(document.activeElement).transform
    }))
    assert.equal(skipLink.className, "skip-link")
    assert.equal(skipLink.outline, "solid")
    await run.page.locator('[data-view="files"]').focus()
    await run.page.keyboard.press("Enter")
    await run.page.waitForFunction(() => document.querySelector('[data-view="files"]')?.getAttribute("aria-current") === "page")
    assert.equal(await run.page.locator("#view-files").isVisible(), true)
    console.log(JSON.stringify({ desktop, narrow, keyboard: { skipLink, activated: "Files" } }, null, 2))
  } finally {
    await run.context.close()
  }
})

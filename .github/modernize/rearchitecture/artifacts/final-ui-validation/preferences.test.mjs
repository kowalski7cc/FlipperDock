import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { chromium, evidenceDir, openApp } from "./browser-test-helpers.mjs"

test("packaged app honors system color scheme and reduced motion", async () => {
  const screenshots = path.join(evidenceDir, "screenshots")
  const recordings = path.join(evidenceDir, "recordings")
  fs.mkdirSync(screenshots, { recursive: true })
  fs.mkdirSync(recordings, { recursive: true })

  const run = await openApp({ name: "preferences" })
  try {
    assert.equal(run.response.status(), 200)
    await run.page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" })
    const light = await run.page.evaluate(() => ({
      dark: matchMedia("(prefers-color-scheme: dark)").matches,
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      background: getComputedStyle(document.body).backgroundColor,
      text: getComputedStyle(document.body).color,
      scheme: getComputedStyle(document.documentElement).colorScheme,
      meta: document.querySelector('meta[name="color-scheme"]')?.content
    }))
    assert.deepEqual([light.dark, light.reduced], [false, false])
    assert.equal(light.background, "rgb(243, 246, 247)")
    assert.equal(light.scheme, "light dark")
    assert.equal(light.meta, "light dark")
    await run.page.screenshot({ path: path.join(screenshots, "flipperdock-light.png"), fullPage: true })

    await run.page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" })
    const dark = await run.page.evaluate(() => ({
      dark: matchMedia("(prefers-color-scheme: dark)").matches,
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      background: getComputedStyle(document.body).backgroundColor,
      text: getComputedStyle(document.body).color,
      scheme: getComputedStyle(document.documentElement).colorScheme
    }))
    assert.deepEqual([dark.dark, dark.reduced], [true, false])
    assert.equal(dark.background, "rgb(17, 23, 25)")
    assert.notEqual(dark.background, light.background)
    await run.page.screenshot({ path: path.join(screenshots, "flipperdock-dark.png"), fullPage: true })
    console.log(JSON.stringify({ light, dark }, null, 2))
  } finally {
    await run.context.close()
  }

  const motionResults = []
  for (const [mode, reducedMotion] of [["default", "no-preference"], ["reduced", "reduce"]]) {
    const videoDir = path.join(recordings, `capture-${mode}`)
    fs.mkdirSync(videoDir, { recursive: true })
    const recording = await openApp({ name: `record-${mode}`, videoDir })
    try {
      await recording.page.emulateMedia({ colorScheme: "light", reducedMotion })
      const before = await recording.page.evaluate(() => {
        const target = document.querySelector("#overview-screen-button")
        const spinner = document.createElement("span")
        spinner.className = "spinner"
        document.body.append(spinner)
        const values = {
          reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
          hoverTransition: getComputedStyle(target, "::before").transitionDuration,
          spinnerAnimation: getComputedStyle(spinner).animationName,
          spinnerDuration: getComputedStyle(spinner).animationDuration,
          navTransition: getComputedStyle(document.querySelector(".nav-item")).transitionDuration
        }
        spinner.remove()
        // Visual-only fixture for the overview hover CSS; this does not connect a device.
        document.querySelector("#overview-illustration").dataset.connected = "true"
        return values
      })
      assert.equal(before.reduced, mode === "reduced")
      assert.equal(before.hoverTransition, mode === "reduced" ? "0s" : "0.3s")
      assert.equal(before.spinnerAnimation, mode === "reduced" ? "none" : "spin")
      assert.equal(before.spinnerDuration, mode === "reduced" ? "0s" : "0.8s")
      assert.match(before.navTransition, /0\.14s/)
      await recording.page.locator("#overview-screen-button").hover()
      await recording.page.waitForTimeout(550)
      const opacity = await recording.page.evaluate(() =>
        getComputedStyle(document.querySelector("#overview-screen-button"), "::before").opacity
      )
      assert.equal(opacity, "1")
      const video = recording.page.video()
      await recording.context.close()
      const videoPath = await video.path()
      const destination = path.join(recordings, `overview-hover-${mode}.webm`)
      fs.renameSync(videoPath, destination)
      motionResults.push({ mode, before, hoveredOpacity: opacity, video: destination })
    } finally {
      if (!recording.context.pages().every(page => page.isClosed())) await recording.context.close()
    }
  }
  assert.equal(motionResults.length, 2)
  console.log(JSON.stringify({ motionResults, chromium: await (async () => {
    const browser = await chromium.launch({ headless: true, executablePath: chromium.executablePath() })
    const version = browser.version()
    await browser.close()
    return version
  })() }, null, 2))
})

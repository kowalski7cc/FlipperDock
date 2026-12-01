import { chromium } from "playwright"
import assert from "node:assert/strict"

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ viewport: { width: 850, height: 650 } })
await context.addInitScript(() => {
  const listeners = { addListener() {} }
  window.chrome = {
    runtime: {
      onMessage: listeners,
      sendMessage: async (request) => ({ result: request.method === "connection.state" ? { status: "disconnected" } : {} })
    },
    storage: { onChanged: listeners, local: { get: async () => ({}), set: async () => {} } },
    permissions: { contains: async () => false, request: async () => false }
  }
})
const page = await context.newPage()
page.on("pageerror", error => console.log("PAGEERROR", error.stack))
for (const [kind, path] of [["popup", "/popup.html?view=console"], ["main", "/app.html"]]) {
  await page.goto(`http://127.0.0.1:4173${path}`)
  if (kind === "main") {
    await page.waitForTimeout(1000)
    await page.locator('[data-view="console"].nav-item').click()
  }
  await page.waitForSelector("#terminal .xterm")
  for (const [width, height] of [[850, 650], [650, 500], [1000, 800], [850, 650]]) {
    await page.setViewportSize({ width, height })
    const samples = []
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(500)
      samples.push(await page.evaluate(() => {
        const element = document.querySelector("#terminal")
        const screen = element.querySelector(".xterm-screen")
        return {
          viewport: [innerWidth, innerHeight],
          terminal: [element.clientWidth, element.clientHeight],
          screen: [screen.clientWidth, screen.clientHeight],
          document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight]
        }
      }))
    }
    assert.ok(samples.every(sample => JSON.stringify(sample) === JSON.stringify(samples[0])), `${kind} layout did not stabilize`)
    assert.ok(samples[0].screen[1] <= samples[0].terminal[1] - 36, `${kind} xterm content exceeds its padded box`)
    console.log(JSON.stringify({ kind, width, height, samples }))
  }
}
await context.close()
await browser.close()

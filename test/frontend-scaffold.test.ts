import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { AppShell, PopupShell } from "../src/ui/components/app-shell"
import { withEnglishMessages } from "./i18n-mock"

test("Vite build preserves the extension entry names and Chrome minimum", async () => {
  const config = await readFile(new URL("../vite.config.mts", import.meta.url), "utf8")
  const manifest = JSON.parse(
    await readFile(new URL("../manifest.json", import.meta.url), "utf8")
  ) as { background: { service_worker: string; type: string } }

  assert.match(config, /target:\s*"chrome116"/)
  for (const entry of ["app", "popup", "offscreen", "background", "mfkey"]) {
    assert.match(config, new RegExp(`${entry}:`))
  }
  assert.match(config, /entryFileNames:\s*"\[name\]\.js"/)
  assert.equal(manifest.background.service_worker, "dist/background.js")
  assert.equal(manifest.background.type, "module")
})

test("React page shells expose the compact popup titles and system preferences", async () => {
  const [app, popup, styles, apps, viewComponents] = await Promise.all([
    readFile(new URL("../src/ui/components/app-shell.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/ui/components/app-shell.tsx", import.meta.url), "utf8"),
    readFile(new URL("../styles/app.css", import.meta.url), "utf8"),
    readFile(new URL("../src/ui/components/apps-screen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/ui/components/view-components.tsx", import.meta.url), "utf8")
  ])
  const [appEntry, popupEntry, nfcTool] = await Promise.all([
    readFile(new URL("../src/app.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/popup.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/tools/nfc.ts", import.meta.url), "utf8")
  ])

  const markup = withEnglishMessages(() => renderToStaticMarkup(createElement(AppShell)))
  assert.match(markup, /<nav class="sidebar[^"]*" aria-label="Primary">/)
  assert.match(markup, /href="#content">Skip to main content/)
  assert.match(popup, /id="popup-title" className="sr-only"/)
  assert.match(appEntry, /createRoot\(root\)/)
  assert.match(popupEntry, /createRoot\(root\)/)
  assert.match(markup, /<h1 class="page-title">Remote control<\/h1>/)
  assert.match(markup, /<h1 class="page-title">Device console<\/h1>/)
  assert.match(app, /<h1 id="popup-title" className="sr-only">\{title\}<\/h1>/)
  assert.match(app, /flipperdock:navigate/)
  assert.match(app, /id="apps-react-root"/)
  assert.match(apps, /export function AppsScreen/)
  assert.match(apps, /aria-pressed=\{mode === "catalog"\}/)
  assert.match(viewComponents, /export function FileRows/)
  assert.doesNotMatch(appEntry, /dangerouslySetInnerHTML/)
  assert.doesNotMatch(popupEntry, /dangerouslySetInnerHTML/)
  assert.match(styles, /color-scheme:\s*light dark/)
  assert.match(styles, /prefers-color-scheme:\s*dark/)
  assert.match(styles, /prefers-reduced-motion:\s*reduce/)
  assert.match(nfcTool, /new Worker\([\s\S]*type:\s*"module"/)
})

test("remote and console popups omit the connection navbar while pairing retains it", () => {
  for (const view of ["remote", "console"] as const) {
    const markup = withEnglishMessages(() => renderToStaticMarkup(createElement(PopupShell, { view })))
    assert.doesNotMatch(markup, /popup-toolbar|popup-connect|popup-transport/)
    assert.match(markup, /id="popup-view"/)
  }
  const pairing = withEnglishMessages(() => renderToStaticMarkup(createElement(PopupShell, { view: "connect" })))
  assert.match(pairing, /popup-toolbar/)
  assert.match(pairing, /id="popup-connect"/)
  assert.match(pairing, /id="popup-transport"/)
})

test("console fit measures a bounded flex box with padding on xterm", async () => {
  const [styles, consoleView] = await Promise.all([
    readFile(new URL("../styles/app.css", import.meta.url), "utf8"),
    readFile(new URL("../src/ui/console.ts", import.meta.url), "utf8")
  ])
  const terminalRule = styles.match(/\.console-terminal\s*\{([^}]*)\}/)?.[1] ?? ""
  assert.match(styles, /pre\.terminal\s*\{/)
  assert.doesNotMatch(styles, /(?:^|\n)\.terminal\s*\{/)
  assert.doesNotMatch(terminalRule, /padding/)
  assert.match(styles, /\.console-terminal \.xterm\s*\{[^}]*height:\s*100%;[^}]*padding:\s*18px/)
  assert.match(styles, /\.popup\[data-view="console"\] \.console-panel\s*\{[^}]*min-height:\s*0;[^}]*display:\s*flex/)
  assert.match(styles, /\.popup\[data-view="console"\] \.console-terminal:not\(:fullscreen\)\s*\{[^}]*flex:\s*1 1 0/)
  assert.match(consoleView, /attachCustomKeyEventHandler\(\(event\) => !\(event\.key === "Tab" && event\.shiftKey\)\)/)
  assert.match(await readFile(new URL("../src/ui/components/app-shell.tsx", import.meta.url), "utf8"), /id="terminal" className="console-terminal" role="group" aria-label=/)
  assert.match(consoleView, /cursorBlink:\s*!this\.reducedMotion\.matches/)
  assert.match(consoleView, /this\.terminal\.options\.cursorBlink\s*=\s*!event\.matches/)
})

test("pages render one page title without eyebrow duplicates or the overview blob", async () => {
  const read = (file: string): Promise<string> => readFile(new URL(file, import.meta.url), "utf8")
  const [shell, apps, styles] = await Promise.all([read("../src/ui/components/app-shell.tsx"), read("../src/ui/components/apps-screen.tsx"), read("../styles/app.css")])
  assert.doesNotMatch(shell + apps + styles, /eyebrow|dolphin-ornament|Keys and dumps/)
  assert.match(shell, /id="dashboard-title" className="page-title overview-title"/)
  assert.match(styles, /\.overview-title\s*\{[^}]*text-align:\s*center;/)
  const markup = withEnglishMessages(() => renderToStaticMarkup(createElement(AppShell)))
  assert.match(markup, /<h1 class="page-title">NFC utilities<\/h1>/)
  assert.match(styles, /\.apps-heading\s*\{[^}]*align-items:\s*flex-start;/)
})

test("overview screen navigation is available only while connected", async () => {
  const [shell, controller] = await Promise.all([
    readFile(new URL("../src/ui/components/app-shell.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/app-controller.tsx", import.meta.url), "utf8")
  ])
  assert.match(shell, /<button id="overview-screen-button"[^>]*\sdisabled>/)
  assert.match(controller, /button\("overview-screen-button"\)\.disabled = next\.status !== "connected"/)
  assert.match(controller, /button\("overview-screen-button"\)\.addEventListener\("click", \(\) => \{\s*if \(connection\.status === "connected"\)/)
})

test("activity remains available outside the overview with its clear control", async () => {
  const [shell, controller, styles] = await Promise.all([
    readFile(new URL("../src/ui/components/app-shell.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/app-controller.tsx", import.meta.url), "utf8"),
    readFile(new URL("../styles/app.css", import.meta.url), "utf8")
  ])
  const overview = shell.match(/function OverviewView[\s\S]*?(?=function FilesView)/)?.[0] ?? ""
  const activityDialog = shell.match(/<dialog id="activity-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? ""
  assert.doesNotMatch(overview, /id="activity-log"/)
  assert.equal((shell.match(/id="activity-log"/g) ?? []).length, 1)
  assert.match(activityDialog, /id="activity-log"/)
  assert.match(activityDialog, /id="clear-log-button"/)
  assert.match(shell, /id="activity-button"[\s\S]*?id="settings-button"/)
  assert.match(controller, /button\("activity-button"\)[\s\S]*?byId<HTMLDialogElement>\("activity-dialog"\)\.showModal\(\)/)
  assert.match(controller, /button\("clear-log-button"\)[\s\S]*?byId\("activity-log"\)\.replaceChildren\(\)/)
  assert.match(styles, /@media \(max-width: 900px\)[\s\S]*?\.sidebar \{[^}]*flex-direction: row/)
})

test("archive grid opens key details in a modal", async () => {
  const archive = await readFile(new URL("../src/ui/archive/archive-screen.tsx", import.meta.url), "utf8")
  assert.doesNotMatch(archive, /Select a key|KeyPickerDialog|pickerOpen/)
  assert.match(archive, /<Section[^>]*onSelect=\{setSelectedId\}/)
  assert.match(archive, /<dialog[\s\S]*aria-label=\{selected \? i18nText\("archiveDetailsFor", selected\.name\)/)
  assert.match(archive, /if \(selected && !dialog\.open\) dialog\.showModal\(\)/)
  assert.match(archive, /<KeyDetail key=\{selected\.id\}[\s\S]*?onClose=\{\(\) => setSelectedId\(undefined\)\}/)
})

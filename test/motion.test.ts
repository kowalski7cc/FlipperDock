import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { FileRows } from "../src/ui/components/view-components"
import { InfraredButtons } from "../src/ui/components/infrared-buttons"
import { AppsScreen } from "../src/ui/components/apps-screen"
import type { FlipperFile } from "../src/shared/types"
import { withEnglishMessages } from "./i18n-mock"

function motionIndexes(markup: string): number[] {
  return Array.from(markup.matchAll(/--motion-index:(\d+)/g), (match) => Number(match[1]))
}

test("file list entrances stay bounded without removing file actions", () => {
  const files: FlipperFile[] = Array.from({ length: 20 }, (_, index) => ({
    type: "file", name: `file-${index}`, path: `/ext/file-${index}`, size: index
  }))
  const html = withEnglishMessages(() => renderToStaticMarkup(createElement(FileRows, {
    files, formatBytes: String, onAction: () => undefined, onOpen: () => undefined
  })))
  const indexes = motionIndexes(html)
  assert.equal(indexes.length, files.length)
  assert.equal(indexes[0], 0)
  assert.ok(Math.max(...indexes) <= 6)
  assert.match(html, /aria-label="Download file-19"/)
  assert.match(html, /aria-label="Delete file-19"/)
})

test("file action labels use translated messages with the file name", () => {
  const file: FlipperFile = { type: "file", name: "sample.txt", path: "/ext/sample.txt", size: 1 }
  const html = withEnglishMessages(() => renderToStaticMarkup(createElement(FileRows, {
    files: [file], formatBytes: String, onAction: () => undefined, onOpen: () => undefined
  })), { fileDownload: "$NAME$ herunterladen", fileTypeFile: "Datei" })
  assert.match(html, /aria-label="sample\.txt herunterladen"/)
  assert.match(html, />Datei<\/td>/)
})

test("infrared send and edit lists keep bounded entrances and disabled behavior", () => {
  const signals = Array.from({ length: 10 }, (_, index) => ({
    name: `Signal ${index}`, type: "parsed", protocol: "NEC", address: "00", command: "00"
  }))
  for (const editing of [false, true]) {
    const html = withEnglishMessages(() => renderToStaticMarkup(createElement(InfraredButtons, {
      signals, editing, disabled: true, busy: true, onChange: () => undefined, onSend: () => undefined
    })))
    const indexes = motionIndexes(html)
    assert.equal(indexes.length, signals.length)
    assert.equal(indexes[0], 0)
    assert.ok(Math.max(...indexes) <= 6)
    assert.match(html, editing ? /disabled="" aria-label="Delete Signal 9"/ : /disabled="">Signal 9<\/button>/)
  }
})

test("catalog cards and categories keep bounded entrances and selection state", () => {
  const categories = Array.from({ length: 10 }, (_, index) => ({ id: `cat-${index}`, name: `Category ${index}` }))
  const apps = Array.from({ length: 10 }, (_, index) => ({
    id: `app-${index}`, alias: `app-${index}`, categoryId: "cat-0", name: `App ${index}`,
    description: "", versionId: "v1", version: "1", screenshots: []
  }))
  const html = withEnglishMessages(() => renderToStaticMarkup(createElement(AppsScreen, {
    mode: "catalog", connected: false, permission: true, categories, apps, installed: [], query: "",
    category: "cat-0", sort: "new-updates", more: false, busy: false, catalogLoading: false,
    installedLoading: false, status: "", onModeChange: () => undefined, onQueryChange: () => undefined,
    onSortChange: () => undefined, onRefresh: () => undefined, onLoadMore: () => undefined,
    onUpdateAll: () => undefined, onCategoryChange: () => undefined, onInstall: () => undefined,
    onOpen: () => undefined, onUninstall: () => undefined, categoryName: () => "Category", hasUpdate: () => false
  })))
  const indexes = motionIndexes(html)
  assert.equal(indexes.length, categories.length + 1 + apps.length)
  assert.ok(Math.max(...indexes) <= 6)
  assert.match(html, /aria-pressed="true"[^>]*>Category 0<\/button>/)
  assert.match(html, /App 9/)
})

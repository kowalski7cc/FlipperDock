import { useEffect, useRef, useState } from "react"
import { INFRARED_ORIGIN, infraredCatalogFile, infraredCatalogList, saveInfrared, sendInfrared, type InfraredCatalogItem } from "../features/infrared"
import { errorMessage } from "../shared/errors"
import type { ConnectionState } from "../shared/types"
import { parseInfraredDocument, serializeInfraredDocument, type InfraredDocument, type InfraredSignal } from "../tools/infrared"
import type { FlipperBridge } from "./bridge"

type Level = { kind: "categories" | "brands" | "infrareds"; title: string; parent?: number }
const root: Level = { kind: "categories", title: "Categories" }

export function InfraredScreen({ bridge, connection, download }: {
  bridge: FlipperBridge
  connection: ConnectionState
  download: (blob: Blob, name: string) => void
}): React.JSX.Element {
  const [document, setDocument] = useState<InfraredDocument>()
  const [name, setName] = useState("")
  const [dirty, setDirty] = useState(false)
  const [editing, setEditing] = useState(false)
  const [levels, setLevels] = useState<Level[]>([])
  const [items, setItems] = useState<InfraredCatalogItem[]>([])
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(false)
  const [catalogError, setCatalogError] = useState("")
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  const busyRef = useRef(false)
  const connected = connection.status === "connected" && !!connection.device
  const invalid = !document?.signals.length || document.signals.some((signal) => !signal.name.trim() || /[\r\n]/.test(signal.name)) ||
    new Set(document.signals.map((signal) => signal.name.trim())).size !== document.signals.length

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault()
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [dirty])

  async function loadLevel(next: Level[]): Promise<void> {
    const request = ++revision.current
    setLevels(next)
    setItems([])
    setQuery("")
    setCatalogError("")
    setLoading(true)
    try {
      await bridge.requireHostPermission(INFRARED_ORIGIN)
      const current = next[next.length - 1]
      if (!current) throw new Error("Missing infrared catalog level")
      const result = await infraredCatalogList(current.kind, current.parent)
      if (request === revision.current) setItems(result)
    } catch (reason) {
      if (request === revision.current) setCatalogError(errorMessage(reason))
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }

  function canReplace(): boolean {
    return !dirty || window.confirm("Discard unsaved changes to this remote?")
  }

  function open(text: string, remoteName: string): void {
    const parsed = parseInfraredDocument(text)
    setDocument(parsed)
    setName(remoteName.replace(/\.ir$/i, ""))
    setDirty(false)
    setEditing(false)
    setError("")
    setStatus("")
  }

  async function selectItem(item: InfraredCatalogItem): Promise<void> {
    const current = levels[levels.length - 1]
    if (!current) return
    if (current.kind !== "infrareds") {
      await loadLevel([...levels, { kind: current.kind === "categories" ? "brands" : "infrareds", parent: item.id, title: item.name }])
      return
    }
    if (!canReplace()) return
    const request = ++revision.current
    setLoading(true)
    setCatalogError("")
    try {
      const text = await infraredCatalogFile(item.id)
      if (request === revision.current) open(text, item.name)
    } catch (reason) {
      if (request === revision.current) setCatalogError(errorMessage(reason))
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }

  async function run(action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError("")
    setStatus("")
    try { await action() } catch (reason) { setError(errorMessage(reason)) }
    finally { busyRef.current = false; setBusy(false) }
  }

  async function withInfraredActivity<T>(action: () => Promise<T>): Promise<T> {
    return navigator.locks.request("flipperdock-infrared", { ifAvailable: true }, (lock) => {
      if (!lock) throw new Error("Another infrared operation is already in progress")
      return bridge.withDeviceActivity(action)
    })
  }

  function updateSignals(signals: InfraredSignal[]): void {
    if (!document) return
    setDocument({ ...document, signals })
    setDirty(true)
    setStatus("")
  }

  function moveSignal(index: number, offset: number): void {
    if (!document) return
    const next = [...document.signals]
    const selected = next[index]
    const other = next[index + offset]
    if (!selected || !other) return
    next[index] = other
    next[index + offset] = selected
    updateSignals(next)
  }

  const safeName = name.replace(/[^A-Za-z0-9_.-]/g, "_") || "Remote"
  const filtered = items.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="infrared">
      <header className="infrared-heading">
        <div><h1 className="page-title">Infrared remotes</h1><p>Browse a remote or open your own .ir file.</p></div>
        <label className="button infrared-open">Open .ir<input type="file" accept=".ir" className="sr-only" disabled={loading || busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ""
          if (!file || !canReplace()) return
          void run(async () => open(await file.text(), file.name))
        }} /></label>
      </header>
      <div className="infrared-layout">
        <section className="card infrared-catalog" aria-labelledby="infrared-catalog-title">
          <div className="section-heading"><h2 id="infrared-catalog-title">Remote library</h2>
            {levels.length > 0 && <button className="button button--small" type="button" onClick={() => void loadLevel(levels.length > 1 ? levels.slice(0, -1) : [root])} disabled={loading || busy}>Back</button>}
          </div>
          {!levels.length ? <><p>Find a remote in the official Flipper infrared catalog.</p><button className="button button--primary" type="button" disabled={busy} onClick={() => void loadLevel([root])}>Browse library</button></> :
            <>
              <p className="infrared-breadcrumb">{levels.map((level) => level.title.replaceAll("_", " ")).join(" / ")}</p>
              <label className="stack-label">Search this list<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter names" /></label>
              {loading ? <p role="status">Loading…</p> : catalogError ? <div role="alert"><p>{catalogError}</p><button className="button" type="button" onClick={() => void loadLevel(levels)}>Retry</button></div> :
                <div className="infrared-list">{filtered.length ? filtered.map((item) => <button className="infrared-list-item" key={item.id} type="button" disabled={busy} onClick={() => void selectItem(item)}>{item.name.replaceAll("_", " ")} <span aria-hidden="true">›</span></button>) : <p>No matching entries.</p>}</div>}
            </>}
        </section>
        <section className="card infrared-remote" aria-labelledby="infrared-remote-title">
          {!document ? <><h2 id="infrared-remote-title">Your remote</h2><p>Choose a library remote or open an .ir file to see its buttons.</p></> :
            <>
              <div className="infrared-remote-heading"><div><h2 id="infrared-remote-title">{name}</h2><p>{document.signals.length} buttons{dirty ? " · Unsaved changes" : ""}</p></div>
                <button className="button" type="button" onClick={() => setEditing(!editing)} disabled={busy || loading}>{editing ? "Done editing" : "Edit buttons"}</button></div>
              <p className="infrared-hint">{editing ? "Rename, remove, or move buttons. Changes remain local until saved." : connected ? "Select a button to send it from your Flipper." : "Connect a Flipper to send signals or save this remote."}</p>
              {error && <p role="alert" className="infrared-error">{error}</p>}
              {status && <p role="status">{status}</p>}
              <div className="infrared-buttons">
                {document.signals.map((signal, index) => editing ?
                  <div className="infrared-edit-row" key={index}>
                    <label className="sr-only" htmlFor={`ir-name-${index}`}>Button {index + 1} name</label>
                    <input id={`ir-name-${index}`} value={signal.name} disabled={loading || busy} onChange={(event) => updateSignals(document.signals.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
                    <button className="button button--small" type="button" aria-label={`Move ${signal.name} up`} disabled={loading || busy || index === 0} onClick={() => moveSignal(index, -1)}>↑</button>
                    <button className="button button--small" type="button" aria-label={`Move ${signal.name} down`} disabled={loading || busy || index === document.signals.length - 1} onClick={() => moveSignal(index, 1)}>↓</button>
                    <button className="button button--small" type="button" disabled={loading || busy} onClick={() => updateSignals(document.signals.filter((_, i) => i !== index))} aria-label={`Delete ${signal.name}`}>Delete</button>
                  </div> :
                  <button className="infrared-send" type="button" key={index} disabled={!connected || busy || loading || invalid} onClick={() => void run(async () => {
                    if (!connection.device) throw new Error("Connect a Flipper first")
                    await withInfraredActivity(() => sendInfrared(bridge, connection.device!, serializeInfraredDocument(document), index, signal.name))
                    setStatus(`Sent ${signal.name}.`)
                  })}>{signal.name}</button>)}
              </div>
              {invalid && <p className="infrared-error">A remote needs at least one button with a unique, non-empty name.</p>}
              <div className="infrared-actions">
                <button className="button button--primary" type="button" disabled={!connected || busy || loading || invalid} onClick={() => void run(async () => {
                  const saved = await withInfraredActivity(() => saveInfrared(bridge, safeName, serializeInfraredDocument(document), (path) => window.confirm(`Replace ${path}?`)))
                  if (saved) { setDirty(false); setStatus("Saved to Flipper.") }
                })}>Save to Flipper</button>
                <button className="button" type="button" disabled={busy || loading || invalid} onClick={() => {
                  download(new Blob([serializeInfraredDocument(document)], { type: "text/plain" }), `${safeName}.ir`)
                  setDirty(false)
                  setStatus("Download started.")
                }}>Download .ir</button>
              </div>
            </>}
          {!document && error && <p role="alert" className="infrared-error">{error}</p>}
        </section>
      </div>
    </div>
  )
}

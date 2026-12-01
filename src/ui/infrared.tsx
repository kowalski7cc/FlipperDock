import { message as i18nText } from "../shared/i18n"
import { useEffect, useRef, useState } from "react"
import dolphinWait from "../assets/dolphin-wait.png"
import { INFRARED_ORIGIN, infraredCatalogFile, infraredCatalogList, saveInfrared, sendInfrared, type InfraredCatalogItem } from "../features/infrared"
import { errorMessage } from "../shared/errors"
import type { ConnectionState } from "../shared/types"
import { parseInfraredDocument, serializeInfraredDocument, type InfraredDocument, type InfraredSignal } from "../tools/infrared"
import type { FlipperBridge } from "./bridge"
import { InfraredButtons, signalsInvalid } from "./components/infrared-buttons"

type Level = { kind: "categories" | "brands" | "infrareds"; title: string; parent?: number }
const root = (): Level => ({ kind: "categories", title: i18nText("infraredCategories") })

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
  const invalid = !document || signalsInvalid(document.signals)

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
      if (!current) throw new Error(i18nText("infraredMissingCatalogLevel"))
      const result = await infraredCatalogList(current.kind, current.parent)
      if (request === revision.current) setItems(result)
    } catch (reason) {
      if (request === revision.current) setCatalogError(errorMessage(reason))
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }

  function canReplace(): boolean {
    return !dirty || window.confirm(i18nText("infraredDiscardChanges"))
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
      if (!lock) throw new Error(i18nText("infraredBusy"))
      return bridge.withDeviceActivity(action)
    })
  }

  function updateSignals(signals: InfraredSignal[]): void {
    if (!document) return
    setDocument({ ...document, signals })
    setDirty(true)
    setStatus("")
  }

  const safeName = name.replace(/[^A-Za-z0-9_.-]/g, "_") || "Remote"
  const filtered = items.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="infrared">
      <header className="infrared-heading">
        <div><h1 className="page-title">{i18nText("ui_infrared_remotes_ee381db4")}</h1><p>{i18nText("ui_browse_a_remote_or_open_your_own_ir_3f4afe03")}</p></div>
        <label className="button infrared-open">{i18nText("ui_open_ir_e763361d")}<input type="file" accept=".ir" className="sr-only" disabled={loading || busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ""
          if (!file || !canReplace()) return
          void run(async () => open(await file.text(), file.name))
        }} /></label>
      </header>
      <div className="infrared-layout">
        <section className="card infrared-catalog" aria-labelledby="infrared-catalog-title">
          <div className="section-heading"><h2 id="infrared-catalog-title">{i18nText("ui_remote_library_71f7bf7a")}</h2>
            {levels.length > 0 && <button className="button button--small" type="button" onClick={() => void loadLevel(levels.length > 1 ? levels.slice(0, -1) : [root()])} disabled={loading || busy}>{i18nText("ui_back_6dbd7335")}</button>}
          </div>
          {!levels.length ? <><p>{i18nText("ui_find_a_remote_in_the_official_flipp_a0bc1289")}</p><button className="button button--primary" type="button" disabled={busy} onClick={() => void loadLevel([root()])}>{i18nText("ui_browse_library_d25f8338")}</button></> :
            <>
              <p className="infrared-breadcrumb">{levels.map((level) => level.title.replaceAll("_", " ")).join(" / ")}</p>
              <label className="stack-label">{i18nText("ui_search_this_list_52769857")}<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={i18nText("ui_filter_names_ee513584")} /></label>
              {loading ? <p role="status">{i18nText("ui_loading_cd7ee97e")}</p> : catalogError ? <div role="alert"><p>{catalogError}</p><button className="button" type="button" onClick={() => void loadLevel(levels)}>{i18nText("ui_retry_cf7a40d5")}</button></div> :
                <div className="infrared-list">{filtered.length ? filtered.map((item, index) => <button className="infrared-list-item motion-list-item" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={item.id} type="button" disabled={busy} onClick={() => void selectItem(item)}>{item.name.replaceAll("_", " ")} <span aria-hidden="true">›</span></button>) : <p>{i18nText("ui_no_matching_entries_acd8bf56")}</p>}</div>}
            </>}
        </section>
        <section className="card infrared-remote" aria-labelledby="infrared-remote-title">
          {!document ? <><h2 id="infrared-remote-title">{i18nText("ui_your_remote_75947cb9")}</h2><img className="dolphin-illustration" src={dolphinWait} alt="" width={59} height={54} /><p>{i18nText("ui_choose_a_library_remote_or_open_an__2a07fc32")}</p></> :
            <>
              <div className="infrared-remote-heading"><div><h2 id="infrared-remote-title">{name}</h2><p>{i18nText(dirty
                ? (document.signals.length === 1 ? "infraredButtonsDirtyOne" : "infraredButtonsDirtyMany")
                : (document.signals.length === 1 ? "archiveRemoteButtonsOne" : "archiveRemoteButtonsMany"), String(document.signals.length))}</p></div>
                <button className="button" type="button" onClick={() => setEditing(!editing)} disabled={busy || loading}>{i18nText(editing ? "infraredDoneEditing" : "ui_edit_buttons_f64f9624")}</button></div>
              <p className="infrared-hint">{i18nText(editing ? "infraredEditingHint" : connected ? "infraredSendHint" : "infraredConnectHint")}</p>
              {error && <p role="alert" className="infrared-error">{error}</p>}
              {status && <p role="status">{status}</p>}
              <InfraredButtons
                signals={document.signals}
                editing={editing}
                busy={loading || busy}
                disabled={!connected || busy || loading || invalid}
                onChange={updateSignals}
                onSend={(signal, index) => void run(async () => {
                  if (!connection.device) throw new Error(i18nText("infraredConnectFirst"))
                  await withInfraredActivity(() => sendInfrared(bridge, connection.device!, serializeInfraredDocument(document), index, signal.name))
                  setStatus(i18nText("infraredSent", signal.name))
                })}
              />
              {invalid && <p className="infrared-error">{i18nText("ui_a_remote_needs_at_least_one_button__535a8bc3")}</p>}
              <div className="infrared-actions">
                <button className="button button--primary" type="button" disabled={!connected || busy || loading || invalid} onClick={() => void run(async () => {
                  const saved = await withInfraredActivity(() => saveInfrared(bridge, safeName, serializeInfraredDocument(document), (path) => window.confirm(i18nText("infraredReplace", path))))
                  if (saved) { setDirty(false); setStatus(i18nText("infraredSaved")) }
                })}>{i18nText("ui_save_to_flipper_33b9fd8a")}</button>
                <button className="button" type="button" disabled={busy || loading || invalid} onClick={() => {
                  download(new Blob([serializeInfraredDocument(document)], { type: "text/plain" }), `${safeName}.ir`)
                  setDirty(false)
                  setStatus(i18nText("infraredDownloadStarted"))
                }}>{i18nText("ui_download_ir_ed014002")}</button>
              </div>
            </>}
          {!document && error && <p role="alert" className="infrared-error">{error}</p>}
        </section>
      </div>
    </div>
  )
}

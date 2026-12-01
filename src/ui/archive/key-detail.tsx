import { useEffect, useMemo, useRef, useState } from "react"
import { parseKey } from "../../features/keys/fff"
import { EmulateError, openRemote, startEmulation, type EmulationHandle, type RemoteSession } from "../../features/keys/emulate"
import { parseIrui, type IruiRemote } from "../../features/keys/irui"
import { keyTypeInfo, STORAGE_ROOT } from "../../features/keys/key-types"
import { shareKeyFile } from "../../features/keys/share"
import { keyStore, renameKey, restore, setFavorite, setNote, softDelete, updateContent, type KeyRecord } from "../../features/keys/store"
import { errorMessage } from "../../shared/errors"
import type { ConnectionState } from "../../shared/types"
import type { FlipperBridge } from "../bridge"
import { Icons, TYPE_META } from "./icons"
import { InfraredRemote } from "./infrared-remote"
import { PlainRemote } from "./plain-remote"
import { NfcDumpEditor } from "./nfc-dump-editor"
import { acquireDevice } from "./use-archive"

type EmulationState = "idle" | "starting" | "active" | "stopping"
const REMOTE_IDLE_MS = 45_000

export function KeyDetail({ record, bridge, connection, download, onClose, onSelect }: {
  record: KeyRecord
  bridge: FlipperBridge
  connection: ConnectionState
  download: (blob: Blob, name: string) => void
  onClose: () => void
  onSelect: (id: string) => void
}): React.JSX.Element {
  const meta = TYPE_META[record.type]
  const info = keyTypeInfo(record.type)
  const TypeIcon = Icons[record.type]
  const connected = connection.status === "connected"
  const parsed = useMemo(() => parseKey(record.type, record.content), [record.type, record.content])
  const layout = useMemo<IruiRemote | undefined>(() => {
    if (!record.extras.irui) return undefined
    try {
      const remote = parseIrui(record.extras.irui)
      return remote.pages.some((page) => page.buttons.length) ? remote : undefined
    } catch {
      return undefined
    }
  }, [record.extras.irui])

  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState(record.name)
  const [nameError, setNameError] = useState("")
  const [note, setNoteDraft] = useState(record.note)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [copied, setCopied] = useState("")
  const [error, setError] = useState<EmulateError | undefined>()
  const [shareNotice, setShareNotice] = useState<{ message: string; error: boolean }>()

  const [emulation, setEmulation] = useState<EmulationState>("idle")
  const [elapsed, setElapsed] = useState(0)
  const handle = useRef<EmulationHandle | undefined>(undefined)
  const releaseDevice = useRef<(() => void) | undefined>(undefined)

  const [remoteState, setRemoteState] = useState<"closed" | "opening" | "open">("closed")
  const remote = useRef<RemoteSession | undefined>(undefined)
  const remoteRelease = useRef<(() => void) | undefined>(undefined)
  const remoteOpening = useRef<Promise<RemoteSession> | undefined>(undefined)
  const idleTimer = useRef<number | undefined>(undefined)

  const onDevice = !record.modified
  const unmounted = useRef(false)

  useEffect(() => {
    unmounted.current = false
    return () => {
      unmounted.current = true
      window.clearTimeout(idleTimer.current)
      void handle.current?.stop().catch(() => undefined).finally(() => releaseDevice.current?.())
      void remote.current?.close().catch(() => undefined).finally(() => remoteRelease.current?.())
    }
  }, [])

  useEffect(() => {
    if (emulation !== "active") return
    const started = Date.now()
    setElapsed(0)
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 500)
    return () => window.clearInterval(timer)
  }, [emulation])

  useEffect(() => {
    if (!connected && emulation === "active") {
      handle.current = undefined
      releaseDevice.current?.()
      setEmulation("idle")
    }
    if (!connected && remote.current) {
      remote.current = undefined
      remoteRelease.current?.()
      setRemoteState("closed")
    }
  }, [connected, emulation])

  async function toggleEmulation(): Promise<void> {
    if (emulation === "starting" || emulation === "stopping") return
    setError(undefined)
    if (emulation === "active") {
      setEmulation("stopping")
      try {
        await handle.current?.stop()
      } catch (reason) {
        setError(reason instanceof EmulateError ? reason : new EmulateError("failed", errorMessage(reason)))
      } finally {
        handle.current = undefined
        releaseDevice.current?.()
        releaseDevice.current = undefined
        if (!unmounted.current) setEmulation("idle")
      }
      return
    }
    setEmulation("starting")
    try {
      releaseDevice.current = await acquireDevice(bridge)
      handle.current = await startEmulation(bridge, record, onDevice)
      if (unmounted.current) return
      setEmulation("active")
    } catch (reason) {
      releaseDevice.current?.()
      releaseDevice.current = undefined
      setError(reason instanceof EmulateError ? reason : new EmulateError("failed", errorMessage(reason)))
      if (!unmounted.current) setEmulation("idle")
    }
  }

  async function closeRemote(): Promise<void> {
    window.clearTimeout(idleTimer.current)
    const session = remote.current
    remote.current = undefined
    remoteOpening.current = undefined
    setRemoteState("closed")
    try {
      await session?.close()
    } catch (reason) {
      setError(new EmulateError("failed", errorMessage(reason)))
    } finally {
      remoteRelease.current?.()
      remoteRelease.current = undefined
    }
  }

  async function ensureRemote(): Promise<RemoteSession> {
    if (remote.current) return remote.current
    if (!remoteOpening.current) {
      setRemoteState("opening")
      remoteOpening.current = (async () => {
        remoteRelease.current = await acquireDevice(bridge)
        try {
          const session = await openRemote(bridge, connection.device, record, onDevice)
          remote.current = session
          if (!unmounted.current) setRemoteState("open")
          return session
        } catch (reason) {
          remoteRelease.current?.()
          remoteRelease.current = undefined
          remoteOpening.current = undefined
          if (!unmounted.current) setRemoteState("closed")
          throw reason
        }
      })()
    }
    return remoteOpening.current
  }

  async function pressRemote(name: string, at?: number): Promise<void> {
    setError(undefined)
    try {
      const session = await ensureRemote()
      const index = at ?? parsed.signals.indexOf(name)
      if (index < 0) throw new EmulateError("failed", `${name} isn't defined in this remote`)
      await session.press(index, name)
      window.clearTimeout(idleTimer.current)
      idleTimer.current = window.setTimeout(() => void closeRemote(), REMOTE_IDLE_MS)
    } catch (reason) {
      setError(reason instanceof EmulateError ? reason : new EmulateError("failed", errorMessage(reason)))
      throw reason
    }
  }

  async function saveRemote(content: string): Promise<void> {
    await closeRemote()
    await updateContent(keyStore, record.id, content)
  }

  async function commitName(): Promise<void> {
    if (nameDraft.trim() === record.name) {
      setEditingName(false)
      return
    }
    try {
      const id = await renameKey(keyStore, record.id, nameDraft)
      setEditingName(false)
      onSelect(id)
    } catch (reason) {
      setNameError(errorMessage(reason))
    }
  }

  async function copy(label: string, value: string): Promise<void> {
    await navigator.clipboard?.writeText(value).catch(() => undefined)
    setCopied(label)
    window.setTimeout(() => setCopied((current) => (current === label ? "" : current)), 1200)
  }

  async function share(): Promise<void> {
    setShareNotice(undefined)
    try {
      const file = new File([record.content], `${record.name}.${info.extension}`, { type: "text/plain" })
      if (await shareKeyFile(file, record.name, download) === "downloaded") {
        setShareNotice({ message: "Sharing is unavailable in this browser. The key was downloaded instead.", error: false })
      }
    } catch (reason) {
      const message = reason instanceof Error && reason.name === "AbortError"
        ? "Sharing was cancelled or no share target was available."
        : `Unable to share: ${errorMessage(reason)}`
      setShareNotice({ message, error: true })
    }
  }

  function downloadKey(): void {
    try {
      download(new Blob([record.content], { type: "text/plain" }), `${record.name}.${info.extension}`)
      setShareNotice({ message: "The key was downloaded.", error: false })
    } catch (reason) {
      setShareNotice({ message: `Unable to download: ${errorMessage(reason)}`, error: true })
    }
  }

  const isRemote = record.type === "infrared"
  const emulating = emulation === "active"
  const busy = emulation === "starting" || emulation === "stopping"

  return (
    <div className="ar-pane flex flex-col" style={{ "--tc": meta.color, "--tc-deep": meta.deep } as React.CSSProperties}>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--line)] bg-[var(--panel)] px-3 py-2.5">
        <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-[var(--hover)]" onClick={onClose} aria-label="Close details">
          <Icons.close size={20} />
        </button>
        <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-[#171717]" style={{ background: meta.color }}>
          <TypeIcon size={14} />{meta.label}
        </span>
        <span className="flex-1" />
        {record.deleted ? null : (
          <button
            type="button"
            className={`grid size-9 place-items-center rounded-full hover:bg-[var(--hover)] ${record.favorite ? "text-[#f5a524]" : "text-[var(--muted)]"}`}
            aria-pressed={record.favorite}
            aria-label={record.favorite ? "Remove from favorites" : "Add to favorites"}
            onClick={() => void setFavorite(keyStore, record.id, !record.favorite)}
          >
            <span key={String(record.favorite)} className={record.favorite ? "ar-pop" : ""}><Icons.star size={20} filled={record.favorite} /></span>
          </button>
        )}
      </div>

      <div className="ar-key-detail__content flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5 pt-3">
        <div>
          {editingName ? (
            <div>
              <input
                autoFocus
                value={nameDraft}
                aria-label="Key name"
                onChange={(event) => { setNameDraft(event.target.value); setNameError("") }}
                onBlur={() => void commitName()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void commitName()
                  if (event.key === "Escape") { event.preventDefault(); setNameDraft(record.name); setEditingName(false); setNameError("") }
                }}
                className="w-full rounded-xl border border-[var(--orange)] bg-[var(--paper)] px-3 py-2 text-xl font-bold outline-none ring-2 ring-[var(--orange)]/30"
              />
              {nameError ? <p role="alert" className="!mb-0 mt-1 text-sm text-red-600 dark:text-red-400">{nameError}</p> : null}
            </div>
          ) : (
            <div className="group flex items-start gap-2">
              <h2 className="!m-0 min-w-0 flex-1 break-words text-2xl font-bold leading-tight tracking-tight">{record.name}</h2>
              {record.deleted ? null : (
                <button type="button" className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]" onClick={() => { setNameDraft(record.name); setEditingName(true) }} aria-label="Rename key">
                  <Icons.edit size={17} />
                </button>
              )}
            </div>
          )}
          <p className="!mb-0 mt-1 truncate font-mono text-xs text-[var(--muted)]">{STORAGE_ROOT}/{record.id}</p>
        </div>

        {record.deleted ? (
          <div className="ar-rise flex flex-col gap-3 rounded-2xl border border-[var(--line)] bg-[var(--sidebar)] p-4">
            <p className="!m-0 text-sm">This key is deleted. It will be removed from your Flipper on the next sync.</p>
            <button type="button" className="button button--primary inline-flex items-center justify-center gap-2" onClick={() => void restore(keyStore, record.id)}>
              <Icons.restore size={17} />Restore key
            </button>
          </div>
        ) : record.modified ? (
          <p className="ar-rise !m-0 flex items-center gap-2 rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
            <span className="size-2 shrink-0 rounded-full bg-amber-500" />Changes are saved here and will upload on the next sync.
          </p>
        ) : null}

        {!record.deleted && !isRemote ? (
          <div>
            <EmulateButton
              state={emulation}
              verb={meta.verb}
              activeVerb={meta.activeVerb}
              disabled={!connected || busy}
              elapsed={elapsed}
              onClick={() => void toggleEmulation()}
            />
            {!connected ? <p className="!mb-0 mt-2 text-center text-xs text-[var(--muted)]">Connect your Flipper to {meta.verb.toLowerCase()} this key.</p> : null}
            {emulating && record.type !== "subghz" ? <p className="!mb-0 mt-2 text-center text-xs text-[var(--muted)]">Hold the Flipper near the reader. Tap stop when you're done.</p> : null}
          </div>
        ) : null}

        {error ? <EmulateAlert error={error} onDismiss={() => setError(undefined)} /> : null}

        {!record.deleted && isRemote ? (
          <section aria-label="Remote">
            <div className="mb-2 flex items-center justify-between text-xs text-[var(--muted)]">
              <span className="font-semibold uppercase tracking-wider">Remote</span>
              {remoteState === "open" ? (
                <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-2.5 py-1 hover:bg-[var(--hover)]" onClick={() => void closeRemote()}>
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />Connected · Close
                </button>
              ) : remoteState === "opening" ? <span>Opening on Flipper…</span> : null}
            </div>
            {layout
              ? <InfraredRemote layout={layout} signals={parsed.signals} disabled={!connected} onPress={pressRemote} />
              : <PlainRemote content={record.content} disabled={!connected} onPress={pressRemote} onSave={saveRemote} />}
            {!connected ? <p className="!mb-0 mt-2 text-center text-xs text-[var(--muted)]">Connect your Flipper to use this remote.</p> : null}
          </section>
        ) : null}

        {parsed.fields.length ? (
          <section aria-label="Details">
            <h3 className="!mb-2 !mt-0 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Details</h3>
            <dl className="divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)]">
              {parsed.fields.map((field) => (
                <div key={field.label} className="flex items-baseline justify-between gap-4 px-3.5 py-2.5 text-sm">
                  <dt className="shrink-0 text-[var(--muted)]">{field.label}</dt>
                  <dd className="m-0 min-w-0 text-right">
                    {field.mono ? (
                      <button type="button" className="group inline-flex max-w-full items-center gap-1.5 rounded-md px-1 text-right font-mono text-[13px] hover:bg-[var(--hover)]" onClick={() => void copy(field.label, field.value)} title="Copy">
                        <span className="break-all">{field.value}</span>
                        <span className="shrink-0 text-[var(--muted)]">{copied === field.label ? <Icons.check size={14} /> : <Icons.copy size={14} />}</span>
                      </button>
                    ) : <span className="break-words">{field.value}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        <section aria-label="Note">
          <h3 className="!mb-2 !mt-0 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Note</h3>
          <textarea
            value={note}
            rows={3}
            maxLength={1000}
            placeholder="Add a note. It stays in this browser."
            aria-label="Note"
            onChange={(event) => setNoteDraft(event.target.value)}
            onBlur={() => { if (note !== record.note) void setNote(keyStore, record.id, note) }}
            className="w-full resize-y rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-3.5 py-2.5 text-sm outline-none transition focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/30"
          />
        </section>

        <div className="mt-auto flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
          <button type="button" className="button inline-flex items-center gap-2" onClick={() => void share()}><Icons.share size={16} />Share</button>
          {record.type === "nfc" && !record.deleted ? <button type="button" className="button inline-flex items-center gap-2" onClick={() => setEditorOpen(true)}><Icons.edit size={16} />Edit dump</button> : null}
          <span className="flex-1" />
          {record.deleted ? null : confirmDelete ? (
            <span className="ar-rise inline-flex items-center gap-2">
              <button type="button" className="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="button !border-red-600 !bg-red-600 !text-white" onClick={() => { void softDelete(keyStore, record.id); onClose() }}>Delete key</button>
            </span>
          ) : (
            <button type="button" className="button inline-flex items-center gap-2 !text-red-600 dark:!text-red-400" onClick={() => setConfirmDelete(true)}><Icons.trash size={16} />Delete</button>
          )}
        </div>

        {shareNotice ? (
          <div role={shareNotice.error ? "alert" : "status"} className="flex flex-wrap items-center gap-2 text-sm text-[var(--muted)]">
            <span>{shareNotice.message}</span>
            {shareNotice.error ? <button type="button" className="button button--small" onClick={downloadKey}>Download instead</button> : null}
          </div>
        ) : null}

        <details className="rounded-2xl border border-[var(--line)] text-sm">
          <summary className="cursor-pointer select-none rounded-2xl px-3.5 py-2.5 text-[var(--muted)] hover:text-[var(--ink)]">Recorded data</summary>
          <pre className="m-0 max-h-72 overflow-auto border-t border-[var(--line)] px-3.5 py-3 font-mono text-xs leading-relaxed text-[var(--muted)]">{record.content}</pre>
        </details>
      </div>

      {editorOpen ? <NfcDumpEditor record={record} onClose={() => setEditorOpen(false)} /> : null}
    </div>
  )
}

function EmulateButton({ state, verb, activeVerb, disabled, elapsed, onClick }: {
  state: EmulationState
  verb: string
  activeVerb: string
  disabled: boolean
  elapsed: number
  onClick: () => void
}): React.JSX.Element {
  const active = state === "active"
  const label = state === "starting" ? "Starting…" : state === "stopping" ? "Stopping…" : active ? `${activeVerb}…` : verb
  const time = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`
  return (
    <button
      type="button"
      disabled={disabled && state !== "active"}
      onClick={onClick}
      aria-pressed={active}
      className={`ar-emulate relative flex h-16 w-full items-center justify-center gap-3 overflow-hidden rounded-2xl text-lg font-bold text-[#171717] shadow-sm transition active:scale-[.98] disabled:opacity-50 ${active ? "ar-emulate--active" : ""}`}
      style={{ background: "var(--tc)" }}
    >
      <span className="relative grid size-9 place-items-center rounded-full bg-black/10">
        {state === "starting" || state === "stopping" ? <span className="ar-spin"><Icons.sync size={18} /></span> : active ? <Icons.stop size={18} /> : <Icons.play size={18} />}
      </span>
      <span>{label}</span>
      {active ? <span className="font-mono text-sm font-semibold tabular-nums opacity-70">{time}</span> : null}
    </button>
  )
}

function EmulateAlert({ error, onDismiss }: { error: EmulateError; onDismiss: () => void }): React.JSX.Element {
  const title = error.kind === "locked" ? "Flipper is busy" : error.kind === "forbidden-frequency" ? "Frequency not allowed" : "Couldn't complete that"
  return (
    <div role="alert" className="ar-rise flex items-start gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm">
      <div className="min-w-0 flex-1">
        <strong className="block text-red-700 dark:text-red-300">{title}</strong>
        <span className="break-words text-[var(--ink)]/80">{error.message}</span>
      </div>
      <button type="button" className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-red-500/15" onClick={onDismiss} aria-label="Dismiss"><Icons.close size={15} /></button>
    </div>
  )
}

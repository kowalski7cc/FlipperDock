import { useEffect, useMemo, useRef, useState } from "react"
import dolphinWait from "../../assets/dolphin-wait.png"
import type { KeyType } from "../../features/keys/key-types"
import { keyStore, setFavorite, type KeyRecord } from "../../features/keys/store"
import type { ConnectionState } from "../../shared/types"
import type { FlipperBridge } from "../bridge"
import { Icons, TYPE_META, TYPE_ORDER } from "./icons"
import { KeyCard, keySummary } from "./key-card"
import { KeyDetail } from "./key-detail"
import { timeAgo, useRecords, useSync } from "./use-archive"

type Filter = "all" | "favorites" | "deleted" | KeyType

const byName = (a: KeyRecord, b: KeyRecord): number => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })

export function ArchiveScreen({ bridge, connection, download }: {
  bridge: FlipperBridge
  connection: ConnectionState
  download: (blob: Blob, name: string) => void
}): React.JSX.Element {
  const { records, loaded, lastSync } = useRecords()
  const sync = useSync(bridge, connection)
  const [filter, setFilter] = useState<Filter>("all")
  const [query, setQuery] = useState("")
  const [selectedId, setSelectedId] = useState<string>()
  const search = useRef<HTMLInputElement>(null)
  const detailDialog = useRef<HTMLDialogElement>(null)
  const connected = connection.status === "connected"

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!selectedId && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && search.current?.offsetParent) {
        event.preventDefault()
        search.current.focus()
        search.current.select()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selectedId])

  const live = useMemo(() => records.filter((record) => !record.deleted), [records])
  const trashed = useMemo(() => records.filter((record) => record.deleted && !record.purge), [records])
  const counts = useMemo(() => {
    const result: Record<string, number> = { all: live.length, favorites: live.filter((r) => r.favorite).length, deleted: trashed.length }
    for (const type of TYPE_ORDER) result[type] = live.filter((r) => r.type === type).length
    return result
  }, [live, trashed])

  const visible = useMemo(() => {
    const pool = filter === "deleted" ? trashed : filter === "favorites" ? live.filter((r) => r.favorite) : filter === "all" ? live : live.filter((r) => r.type === filter)
    const needle = query.trim().toLowerCase()
    const matched = needle ? pool.filter((r) => `${r.name} ${r.note} ${keySummary(r)} ${TYPE_META[r.type].label}`.toLowerCase().includes(needle)) : pool
    return [...matched].sort(byName)
  }, [filter, live, trashed, query])

  const favorites = filter === "all" && !query.trim() ? visible.filter((r) => r.favorite) : []
  const rest = favorites.length ? visible.filter((r) => !r.favorite) : visible
  const selected = records.find((record) => record.id === selectedId)

  useEffect(() => {
    if (selectedId && !selected) setSelectedId(undefined)
  }, [selected, selectedId])

  useEffect(() => {
    const dialog = detailDialog.current
    if (!dialog) return
    if (selected && !dialog.open) dialog.showModal()
    if (!selected && dialog.open) dialog.close()
  }, [selected])

  const chips: Array<{ id: Filter; label: string; icon?: React.JSX.Element }> = [
    { id: "all", label: "All" },
    { id: "favorites", label: "Favorites", icon: <Icons.star size={14} filled /> },
    ...TYPE_ORDER.map((type) => {
      const Icon = Icons[type]
      return { id: type as Filter, label: TYPE_META[type].label, icon: <Icon size={14} /> }
    }),
    ...(counts.deleted ? [{ id: "deleted" as Filter, label: "Deleted", icon: <Icons.trash size={14} /> }] : [])
  ]

  const status = sync.error
    ? { text: sync.error, tone: "text-red-600 dark:text-red-400" }
    : sync.syncing
      ? { text: sync.progress?.stage === "keys" && sync.progress.total ? `Syncing ${Math.min(sync.progress.done + 1, sync.progress.total)} of ${sync.progress.total}` : "Syncing with your Flipper…", tone: "text-[var(--orange-bright)]" }
      : { text: connected ? timeAgo(lastSync) : lastSync ? `${timeAgo(lastSync)} · offline copy` : "Not connected", tone: "text-[var(--muted)]" }
  const percent = sync.progress && sync.progress.total ? Math.round((sync.progress.done / sync.progress.total) * 100) : undefined

  const toggleFavorite = (id: string, favorite: boolean): void => void setFavorite(keyStore, id, favorite)

  return (
    <div className="ar mx-auto w-full max-w-[1500px]">
      <header className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="!m-0 text-2xl font-bold tracking-tight text-[var(--ink)]">Archive</h1>
          <p className={`!m-0 mt-1 truncate text-sm ${status.tone}`} role="status" aria-live="polite">{status.text}</p>
        </div>
        <label className="relative order-3 min-w-0 flex-[2_1_320px] sm:order-none">
          <span className="sr-only">Search keys</span>
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"><Icons.search size={18} /></span>
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") setQuery("") }}
            placeholder="Search keys, notes, protocols"
            className="h-11 w-full rounded-xl border border-[var(--line)] bg-[var(--panel)] pl-11 pr-16 text-[15px] outline-none transition focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/30 [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-[var(--line)] px-1.5 text-[11px] text-[var(--muted)] sm:block">Ctrl K</kbd>
        </label>
        <button
          type="button"
          className="ar-sync relative inline-flex h-11 items-center gap-2 overflow-hidden rounded-xl bg-[var(--orange)] px-5 font-semibold text-[#171717] shadow-sm transition hover:brightness-105 active:scale-[.97] disabled:opacity-50"
          disabled={!connected || sync.syncing}
          onClick={() => void sync.run()}
          title={connected ? "Sync keys with your Flipper" : "Connect your Flipper to sync"}
        >
          <span className={sync.syncing ? "ar-spin" : ""}><Icons.sync size={18} /></span>
          {sync.syncing ? "Syncing" : "Sync"}
          {sync.syncing ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-black/20"><span className="block h-full bg-black/60 transition-[width] duration-300" style={{ width: `${percent ?? 30}%` }} /></span> : null}
        </button>
      </header>

      <nav className="ar-chips -mx-1 mt-5 flex gap-2 overflow-x-auto px-1 pb-2" aria-label="Key categories">
        {chips.map((chip) => {
          const active = filter === chip.id
          const type = TYPE_ORDER.includes(chip.id as KeyType) ? TYPE_META[chip.id as KeyType] : undefined
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(chip.id)}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition active:scale-95 ${active ? "border-transparent text-[#171717] shadow-sm" : "border-[var(--line)] bg-[var(--panel)] text-[var(--ink)] hover:bg-[var(--hover)]"}`}
              style={active ? { background: type?.color ?? "var(--orange)" } : undefined}
            >
              {chip.icon}
              {chip.label}
              <span key={counts[chip.id]} className={`ar-tick min-w-5 rounded-full px-1.5 text-center text-xs tabular-nums ${active ? "bg-black/10" : "bg-[var(--sidebar)] text-[var(--muted)]"}`}>{counts[chip.id] ?? 0}</span>
            </button>
          )
        })}
      </nav>

      <div className="mt-4">
        <main className="min-w-0" aria-label="Keys">
          {!loaded ? (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]" aria-busy="true">
              {Array.from({ length: 8 }, (_, i) => <div key={i} className="ar-skeleton h-[118px] rounded-2xl" />)}
            </div>
          ) : visible.length === 0 ? (
            <EmptyState filter={filter} query={query} hasAny={records.length > 0} connected={connected} syncing={sync.syncing} onSync={() => void sync.run()} onClear={() => { setQuery(""); setFilter("all") }} />
          ) : (
            <div className="space-y-6">
              {favorites.length ? <Section title="Favorites" icon={<Icons.star size={15} filled />} records={favorites} selectedId={selectedId} onSelect={setSelectedId} onToggleFavorite={toggleFavorite} /> : null}
              <Section title={favorites.length ? "All keys" : filter === "deleted" ? "Deleted keys" : undefined} records={rest} selectedId={selectedId} onSelect={setSelectedId} onToggleFavorite={toggleFavorite} offset={favorites.length} />
            </div>
          )}
        </main>

      </div>
      <dialog
        ref={detailDialog}
        className="ar-dialog ar-key-detail"
        aria-label={selected ? `Details for ${selected.name}` : "Key details"}
        onCancel={(event) => {
          if (event.target !== event.currentTarget) return
          event.preventDefault()
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          setSelectedId(undefined)
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return
          const bounds = event.currentTarget.getBoundingClientRect()
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
            setSelectedId(undefined)
          }
        }}
      >
        {selected ? <KeyDetail key={selected.id} record={selected} bridge={bridge} connection={connection} download={download} onClose={() => setSelectedId(undefined)} onSelect={setSelectedId} /> : null}
      </dialog>
    </div>
  )
}

function Section({ title, icon, records, selectedId, onSelect, onToggleFavorite, offset = 0 }: {
  title?: string
  icon?: React.JSX.Element
  records: KeyRecord[]
  selectedId?: string
  onSelect: (id: string) => void
  onToggleFavorite: (id: string, favorite: boolean) => void
  offset?: number
}): React.JSX.Element | null {
  if (!records.length) return null
  return (
    <section>
      {title ? <h2 className="!mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">{icon}{title}<span className="font-normal normal-case tracking-normal">{records.length}</span></h2> : null}
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
        {records.map((record, index) => (
          <KeyCard key={record.id} record={record} index={index + offset} selected={record.id === selectedId} onSelect={onSelect} onToggleFavorite={onToggleFavorite} />
        ))}
      </div>
    </section>
  )
}

function EmptyState({ filter, query, hasAny, connected, syncing, onSync, onClear }: {
  filter: Filter
  query: string
  hasAny: boolean
  connected: boolean
  syncing: boolean
  onSync: () => void
  onClear: () => void
}): React.JSX.Element {
  const searching = query.trim().length > 0
  const title = searching ? "No keys match your search" : !hasAny ? (connected ? "Your archive is empty" : "Connect your Flipper") : filter === "favorites" ? "No favorites yet" : filter === "deleted" ? "Nothing deleted" : "No keys here yet"
  const text = searching ? "Try another name, protocol or note." : !hasAny ? (connected ? "Sync to bring your saved keys from the Flipper." : "Connect to download your saved keys. They're kept in this browser for offline viewing.") : filter === "favorites" ? "Tap the star on a key to pin it here." : "Keys you save on the Flipper show up here after a sync."
  return (
    <div className="ar-rise grid place-items-center rounded-3xl border border-dashed border-[var(--line)] px-6 py-16 text-center">
      <div className="flex max-w-sm flex-col items-center gap-3">
        {searching || hasAny
          ? <span className="grid size-16 place-items-center rounded-2xl bg-[var(--sidebar)] text-[var(--muted)]">{searching ? <Icons.search size={28} /> : <Icons.chip size={28} />}</span>
          : <img className="dolphin-illustration" src={dolphinWait} alt="" width={59} height={54} />}
        <h2 className="!m-0 text-lg font-semibold">{title}</h2>
        <p className="!m-0 text-sm text-[var(--muted)]">{text}</p>
        {searching || filter !== "all" ? <button type="button" className="button mt-2" onClick={onClear}>Clear filters</button> : null}
        {!hasAny && connected ? <button type="button" className="button button--primary mt-2" disabled={syncing} onClick={onSync}>Sync now</button> : null}
      </div>
    </div>
  )
}

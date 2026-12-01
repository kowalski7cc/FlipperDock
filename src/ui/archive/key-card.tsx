import { message as i18nText } from "../../shared/i18n"
import { memo, useMemo } from "react"
import { parseKey } from "../../features/keys/fff"
import type { KeyRecord } from "../../features/keys/store"
import { Icons, TYPE_META } from "./icons"

export function keySummary(record: KeyRecord): string {
  const parsed = parseKey(record.type, record.content)
  const get = (label: string): string | undefined => parsed.fields.find((field) => field.label === label)?.value
  switch (record.type) {
    case "subghz":
      return [get("Frequency"), get("Protocol")].filter(Boolean).join(" · ") || i18nText("archiveSubghzSignal")
    case "nfc":
      return get("UID") ? i18nText("archiveUid", get("UID")!) : (get("Device type") ?? i18nText("archiveNfcCard"))
    case "rfid":
      return [get("Key type"), get("Data")].filter(Boolean).join(" · ") || i18nText("archiveRfidKey")
    case "ibutton":
      return [get("Key type"), get("Data")].filter(Boolean).join(" · ") || i18nText("archiveIbuttonKey")
    case "infrared": {
      const count = parsed.signals.length
      return i18nText(record.extras.irui
        ? (count === 1 ? "archiveRemoteButtonsLayoutOne" : "archiveRemoteButtonsLayoutMany")
        : (count === 1 ? "archiveRemoteButtonsOne" : "archiveRemoteButtonsMany"), String(count))
    }
  }
}

export const KeyCard = memo(function KeyCard({ record, selected, index, onSelect, onToggleFavorite }: {
  record: KeyRecord
  selected: boolean
  index: number
  onSelect: (id: string) => void
  onToggleFavorite: (id: string, favorite: boolean) => void
}): React.JSX.Element {
  const meta = TYPE_META[record.type]
  const summary = useMemo(() => keySummary(record), [record])
  const TypeIcon = Icons[record.type]
  return (
    <article
      className={`ar-card group relative isolate flex min-h-[118px] flex-col overflow-hidden rounded-2xl border bg-[var(--panel)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow)] ${selected ? "border-[var(--tc-deep)] ring-2 ring-[var(--tc-deep)]/40" : "border-[var(--line)]"}`}
      style={{ "--tc": meta.color, "--tc-deep": meta.deep, "--i": Math.min(index, 24) } as React.CSSProperties}
    >
      <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: meta.color }} aria-hidden="true" />
      <button
        type="button"
        className="flex flex-1 flex-col gap-2 rounded-2xl p-3.5 pl-5 pr-11 text-left outline-offset-[-3px]"
        aria-pressed={selected}
        onClick={() => onSelect(record.id)}
      >
        <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
          <span className="grid size-7 place-items-center rounded-lg text-[var(--tc-deep)]" style={{ background: meta.color }}>
            <TypeIcon size={16} />
          </span>
          {i18nText(meta.labelKey)}
        </span>
        <span className="line-clamp-2 break-words text-[15px] font-semibold leading-snug text-[var(--ink)]">{record.name}</span>
        <span className="mt-auto truncate font-mono text-xs text-[var(--muted)]">{summary}</span>
      </button>
      {record.deleted ? null : (
        <button
          type="button"
          className={`absolute right-2 top-2 grid size-8 place-items-center rounded-full transition hover:bg-[var(--hover)] ${record.favorite ? "text-[#f5a524]" : "text-[var(--muted)] opacity-0 focus-visible:opacity-100 group-hover:opacity-100"}`}
          aria-label={i18nText(record.favorite ? "archiveRemoveNamedFavorite" : "archiveAddNamedFavorite", record.name)}
          aria-pressed={record.favorite}
          onClick={() => onToggleFavorite(record.id, !record.favorite)}
        >
          <span key={String(record.favorite)} className={record.favorite ? "ar-pop" : ""}>
            <Icons.star size={18} filled={record.favorite} />
          </span>
        </button>
      )}
      {(record.modified || record.note) && !record.deleted ? (
        <span className="absolute bottom-2.5 right-3 flex items-center gap-1.5 text-[var(--muted)]">
          {record.note ? <span title={i18nText("ui_has_a_note_33a4f951")}><Icons.note size={14} /></span> : null}
          {record.modified ? <span className="size-2 rounded-full bg-amber-500" title={i18nText("ui_not_synced_yet_c9df2921")} /> : null}
        </span>
      ) : null}
    </article>
  )
})

import { message as i18nText } from "../../shared/i18n"
import { useEffect, useMemo, useState } from "react"
import { parseInfraredDocument, serializeInfraredDocument, type InfraredSignal } from "../../tools/infrared"
import { InfraredButtons, signalsInvalid } from "../components/infrared-buttons"

/** One-column button list for infrared remotes without an .irui layout, with the same editor as the Infrared tab. */
export function PlainRemote({ content, disabled, onPress, onSave }: {
  content: string
  disabled: boolean
  onPress: (name: string, index: number) => Promise<void>
  onSave: (content: string) => Promise<void>
}): React.JSX.Element {
  const parsed = useMemo(() => {
    try {
      return { document: parseInfraredDocument(content) }
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : i18nText("infraredUnreadable") }
    }
  }, [content])
  const [signals, setSignals] = useState<InfraredSignal[]>([])
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setSignals(parsed.document?.signals ?? [])
    setEditing(false)
  }, [parsed])

  if (!parsed.document) return <p className="infrared-error !m-0 text-sm">{parsed.error}</p>
  const document = parsed.document
  const invalid = signalsInvalid(signals)
  const changed = serializeInfraredDocument({ ...document, signals }) !== serializeInfraredDocument(document)

  async function save(): Promise<void> {
    setBusy(true)
    try {
      await onSave(serializeInfraredDocument({ ...document, signals }))
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2 text-sm text-[var(--muted)]">
        <span>{editing ? i18nText("infraredEditHint") : i18nText(signals.length === 1 ? "archiveRemoteButtonsOne" : "archiveRemoteButtonsMany", String(signals.length))}</span>
        <div className="flex gap-2">
          {editing ? (
            <>
              <button type="button" className="button button--small" disabled={busy} onClick={() => { setSignals(document.signals); setEditing(false) }}>{i18nText("ui_cancel_89d1f439")}</button>
              <button type="button" className="button button--small button--primary" disabled={busy || invalid || !changed} onClick={() => void save()}>{i18nText("ui_save_a32c7ba1")}</button>
            </>
          ) : (
            <button type="button" className="button button--small" disabled={busy} onClick={() => setEditing(true)}>{i18nText("ui_edit_buttons_f64f9624")}</button>
          )}
        </div>
      </div>
      <InfraredButtons
        signals={signals}
        editing={editing}
        busy={busy}
        disabled={disabled || busy}
        onChange={setSignals}
        onSend={(signal, index) => void onPress(signal.name, index).catch(() => undefined)}
      />
      {editing && invalid ? <p className="infrared-error !m-0 text-sm">{i18nText("ui_a_remote_needs_at_least_one_button__280f0040")}</p> : null}
    </div>
  )
}

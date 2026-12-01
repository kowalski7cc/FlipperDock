import { message as i18nText } from "../../shared/i18n"
import type { InfraredSignal } from "../../tools/infrared"

export function InfraredButtons({ signals, editing, disabled, busy = false, onSend, onChange }: {
  signals: InfraredSignal[]
  editing: boolean
  /** Disables sending (not editing), e.g. when no Flipper is connected. */
  disabled: boolean
  /** Disables every control while another operation is running. */
  busy?: boolean
  onSend: (signal: InfraredSignal, index: number) => void
  onChange: (signals: InfraredSignal[]) => void
}): React.JSX.Element {
  function move(index: number, offset: number): void {
    const next = [...signals]
    const selected = next[index]
    const other = next[index + offset]
    if (!selected || !other) return
    next[index] = other
    next[index + offset] = selected
    onChange(next)
  }

  return (
    <div className="infrared-buttons">
      {signals.map((signal, index) => editing ? (
        <div className="infrared-edit-row motion-list-item" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={index}>
          <label className="sr-only" htmlFor={`ir-name-${index}`}>{i18nText("infraredButtonName", String(index + 1))}</label>
          <input id={`ir-name-${index}`} disabled={busy} value={signal.name} onChange={(event) => onChange(signals.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
          <button className="button button--small" type="button" aria-label={i18nText("infraredMoveUp", signal.name)} disabled={busy || index === 0} onClick={() => move(index, -1)}>↑</button>
          <button className="button button--small" type="button" aria-label={i18nText("infraredMoveDown", signal.name)} disabled={busy || index === signals.length - 1} onClick={() => move(index, 1)}>↓</button>
          <button className="button button--small" type="button" disabled={busy} aria-label={i18nText("infraredDelete", signal.name)} onClick={() => onChange(signals.filter((_, i) => i !== index))}>{i18nText("ui_delete_a877ea48")}</button>
        </div>
      ) : (
        <button className="infrared-send motion-list-item" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} type="button" key={index} disabled={disabled} onClick={() => onSend(signal, index)}>{signal.name}</button>
      ))}
    </div>
  )
}

/** A remote needs at least one button, each with a unique single-line name. */
export function signalsInvalid(signals: InfraredSignal[]): boolean {
  return !signals.length || signals.some((signal) => !signal.name.trim() || /[\r\n]/.test(signal.name)) ||
    new Set(signals.map((signal) => signal.name.trim())).size !== signals.length
}

import { message as i18nText } from "../../shared/i18n"
import { useEffect, useMemo, useRef, useState } from "react"
import { mifareLayout, parseKey, replaceNfcBlock } from "../../features/keys/fff"
import { keyStore, updateContent, type KeyRecord } from "../../features/keys/store"
import { validateNfcDump } from "../../tools/nfc"
import { Icons } from "./icons"

const HEX_BLOCK = /^[0-9A-Fa-f?]{2}(?: [0-9A-Fa-f?]{2})*$/

function byteTone(blockIndex: number, trailer: boolean, byteIndex: number): string {
  if (trailer) return byteIndex < 6 ? "text-violet-500 dark:text-violet-300" : byteIndex < 10 ? "text-sky-600 dark:text-sky-300" : "text-violet-500 dark:text-violet-300"
  if (blockIndex === 0 && byteIndex < 4) return "text-[var(--orange-bright)] font-semibold"
  return "text-[var(--ink)]"
}

export function NfcDumpEditor({ record, onClose }: { record: KeyRecord; onClose: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState(record.content)
  const [mode, setMode] = useState<"blocks" | "raw">("blocks")
  const [editing, setEditing] = useState<number>()
  const [draft, setDraft] = useState("")
  const [errors, setErrors] = useState<string[]>([])
  const sectors = useMemo(() => mifareLayout(parseKey("nfc", text).nfc?.blocks ?? []), [text])
  const hasBlocks = sectors.length > 0
  const dirty = text !== record.content

  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])

  function startEdit(index: number, bytes: string[]): void {
    setEditing(index)
    setDraft(bytes.join(" "))
  }

  function commitBlock(original: string[]): void {
    if (editing === undefined) return
    const value = draft.trim().replace(/\s+/g, " ").toUpperCase()
    if (HEX_BLOCK.test(value) && value.split(" ").length === original.length) {
      setText(replaceNfcBlock(text, editing, value))
      setErrors([])
      setEditing(undefined)
    } else {
      const example = `00 FF ${"A1 ".repeat(Math.max(0, Math.min(original.length - 2, 2))).trim()}`
      setErrors([i18nText(original.length === 1 ? "nfcBlockLengthOne" : "nfcBlockLengthMany", [String(editing), String(original.length), example])])
    }
  }

  async function save(): Promise<void> {
    const found = validateNfcDump(text)
    if (found.length) {
      setErrors(found)
      return
    }
    await updateContent(keyStore, record.id, text)
    onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="ar-dialog m-auto w-[min(860px,calc(100vw-24px))] max-w-none overflow-hidden rounded-3xl border border-[var(--line)] bg-[var(--panel)] p-0 text-[var(--ink)] shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      aria-label={i18nText("nfcEditNamedDump", record.name)}
    >
      <div className="flex max-h-[88vh] flex-col">
        <header className="flex items-center gap-3 border-b border-[var(--line)] px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="!m-0 truncate text-lg font-bold">{i18nText("ui_edit_dump_49ce7a3f")}</h2>
            <p className="!m-0 truncate text-xs text-[var(--muted)]">{record.name}</p>
          </div>
          {hasBlocks ? (
            <div className="inline-flex rounded-full border border-[var(--line)] p-0.5 text-sm" role="tablist">
              {(["blocks", "raw"] as const).map((item) => (
                <button key={item} type="button" role="tab" aria-selected={mode === item} onClick={() => setMode(item)} className={`rounded-full px-3 py-1 capitalize transition ${mode === item ? "bg-[var(--orange)] font-semibold text-[#171717]" : "text-[var(--muted)]"}`}>{i18nText(item === "blocks" ? "nfcBlocks" : "nfcRaw")}</button>
              ))}
            </div>
          ) : null}
          <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-[var(--hover)]" onClick={onClose} aria-label={i18nText("ui_close_editor_9cbcc83a")}><Icons.close size={20} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-5">
          {mode === "raw" || !hasBlocks ? (
            <textarea
              value={text}
              spellCheck={false}
              aria-label={i18nText("ui_raw_dump_50f8f542")}
              onChange={(event) => { setText(event.target.value); setErrors([]) }}
              className="h-[52vh] w-full resize-none rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3.5 font-mono text-xs leading-relaxed outline-none focus:border-[var(--orange)]"
            />
          ) : (
            <div className="space-y-4">
              <p className="!m-0 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
                <span><b className="text-violet-500 dark:text-violet-300">■</b>{i18nText("ui_keys_a_b_d58549b8")}</span>
                <span><b className="text-sky-600 dark:text-sky-300">■</b>{i18nText("ui_access_bits_ff47f72f")}</span>
                <span><b className="text-[var(--orange-bright)]">■</b>{i18nText("ui_uid_8a1db802")}</span>
                <span>{i18nText("ui_tap_a_block_to_edit_884021f7")}</span>
              </p>
              {sectors.map((sector) => (
                <section key={sector.index} className="overflow-hidden rounded-2xl border border-[var(--line)]">
                  <h3 className="!m-0 border-b border-[var(--line)] bg-[var(--sidebar)] px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">{i18nText("nfcSector", String(sector.index))}</h3>
                  <ul className="m-0 list-none divide-y divide-[var(--line)] p-0">
                    {sector.blocks.map((block) => (
                      <li key={block.index} className="flex items-center gap-3 px-3.5 py-2 font-mono text-[13px]">
                        <span className="w-8 shrink-0 text-right text-xs text-[var(--muted)]">{block.index}</span>
                        {editing === block.index ? (
                          <input
                            autoFocus
                            value={draft}
                            spellCheck={false}
                            aria-label={i18nText("nfcBlock", String(block.index))}
                            onChange={(event) => setDraft(event.target.value)}
                            onBlur={() => commitBlock(block.bytes)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") commitBlock(block.bytes)
                              if (event.key === "Escape") { setEditing(undefined); setErrors([]) }
                            }}
                            className="min-w-0 flex-1 rounded-lg border border-[var(--orange)] bg-[var(--paper)] px-2 py-1 outline-none"
                          />
                        ) : (
                          <button type="button" className="min-w-0 flex-1 rounded-lg px-2 py-1 text-left transition hover:bg-[var(--hover)]" onClick={() => startEdit(block.index, block.bytes)}>
                            {block.bytes.map((byte, index) => <span key={index} className={`${byteTone(block.index, block.trailer, index)} mr-[0.55ch]`}>{byte}</span>)}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          {errors.length ? <ul role="alert" className="ar-rise mt-4 list-disc rounded-2xl border border-red-500/40 bg-red-500/10 py-3 pl-8 pr-4 text-sm">{errors.map((error) => <li key={error}>{error}</li>)}</ul> : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-5 py-3.5">
          {dirty ? <button type="button" className="button mr-auto" onClick={() => { setText(record.content); setErrors([]) }}>{i18nText("ui_revert_b42e5ec6")}</button> : null}
          <button type="button" className="button" onClick={onClose}>{i18nText("ui_cancel_a7171326")}</button>
          <button type="button" className="button button--primary" disabled={!dirty} onClick={() => void save()}>{i18nText("ui_save_changes_1773548c")}</button>
        </footer>
      </div>
    </dialog>
  )
}

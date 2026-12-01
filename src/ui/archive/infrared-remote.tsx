import { message as i18nText } from "../../shared/i18n"
import { useEffect, useRef, useState } from "react"
import { IRUI_ASPECT, IRUI_COLUMNS, IRUI_ROWS, type IruiAxis, type IruiButton, type IruiKeyRef, type IruiPosition, type IruiRemote } from "../../features/keys/irui"
import { Icons, RemoteIcon } from "./icons"

type Press = (name: string) => Promise<void>

const SURFACE = "bg-[#2a3035] text-[#eef2f4] shadow-[inset_0_1px_0_rgba(255,255,255,.07)]"

export function InfraredRemote({ layout, signals, disabled, onPress }: {
  layout: IruiRemote
  signals: string[]
  disabled: boolean
  onPress: Press
}): React.JSX.Element {
  const [flash, setFlash] = useState<string>()
  const [page, setPage] = useState(0)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function press(name: string | undefined): Promise<void> {
    if (!name || disabled) return
    setFlash(name)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setFlash(undefined), 320)
    try {
      await onPress(name)
    } catch {
      setFlash(undefined)
    }
  }

  const known = (key: IruiKeyRef): boolean => key !== undefined && signals.includes(key)
  const frame = "ar-remote rounded-3xl bg-[#171b1e] p-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06),0_10px_30px_rgba(0,0,0,.18)]"

  const current = layout.pages[Math.min(page, layout.pages.length - 1)]
  if (!current) return <div className={frame} />
  const render = (button: IruiButton, index: number): React.JSX.Element | null => {
    const place = button.position
    const isActive = (key: IruiKeyRef): boolean => key !== undefined && flash === key
    switch (button.kind) {
      case "power":
        return <Cell key={index} place={place} round><RemoteButton className="rounded-full bg-[#e5484d] text-white" active={isActive(button.key)} disabled={disabled || !known(button.key)} label={button.key ?? i18nText("detailsPower")} onPress={() => void press(button.key)}><Icons.power size={26} /></RemoteButton></Cell>
      case "icon":
        return <Cell key={index} place={place}><RemoteButton className={`rounded-2xl ${SURFACE}`} active={isActive(button.key)} disabled={disabled || !known(button.key)} label={button.key ?? button.icon} onPress={() => void press(button.key)}>{RemoteIcon({ id: button.icon }) ?? <span className="px-1 text-xs font-semibold">{button.key}</span>}</RemoteButton></Cell>
      case "text":
        return <Cell key={index} place={place}><RemoteButton className={`rounded-2xl ${SURFACE}`} active={isActive(button.key)} disabled={disabled || !known(button.key)} label={button.key ?? button.text} onPress={() => void press(button.key)}><span className="line-clamp-2 px-1 text-center text-sm font-semibold leading-tight">{button.text || button.key}</span></RemoteButton></Cell>
      case "image":
        return <Cell key={index} place={place}><RemoteButton className={`rounded-2xl ${SURFACE}`} active={isActive(button.key)} disabled={disabled || !known(button.key)} label={button.key ?? i18nText("infraredButton")} onPress={() => void press(button.key)}><img src={button.src} alt="" draggable={false} className="size-3/5 object-contain" /></RemoteButton></Cell>
      case "shutter":
        return <Cell key={index} place={place} round><RemoteButton className="rounded-full bg-white text-[#171b1e]" active={isActive(button.key)} disabled={disabled || !known(button.key)} label={button.key ?? i18nText("infraredShutter")} onPress={() => void press(button.key)}><Icons.camera size={24} /></RemoteButton></Cell>
      case "dpad":
      case "navigation":
        return (
          <Cell key={index} place={place} round>
            <div className={`ar-dpad grid size-full grid-cols-3 grid-rows-3 rounded-full ${SURFACE}`}>
              <DpadKey col={2} row={1} label={i18nText("directionUp")} name={button.up} flash={flash} disabled={disabled || !known(button.up)} onPress={press}><Icons.chevronUp size={26} /></DpadKey>
              <DpadKey col={1} row={2} label={i18nText("directionLeft")} name={button.left} flash={flash} disabled={disabled || !known(button.left)} onPress={press}><Icons.chevronLeft size={26} /></DpadKey>
              {button.kind === "dpad" ? (
                <DpadKey col={2} row={2} label={i18nText("ui_ok_63c9e257")} name={button.ok} flash={flash} disabled={disabled || !known(button.ok)} onPress={press} center><span className="text-sm font-bold">{i18nText("ui_ok_63c9e257")}</span></DpadKey>
              ) : null}
              <DpadKey col={3} row={2} label={i18nText("directionRight")} name={button.right} flash={flash} disabled={disabled || !known(button.right)} onPress={press}><Icons.chevronRight size={26} /></DpadKey>
              <DpadKey col={2} row={3} label={i18nText("directionDown")} name={button.down} flash={flash} disabled={disabled || !known(button.down)} onPress={press}><Icons.chevronDown size={26} /></DpadKey>
            </div>
          </Cell>
        )
      case "rocker":
        return (
          <Cell key={index} place={place} fill>
            <div className={`grid size-full grid-rows-[1fr_auto_1fr] overflow-hidden rounded-full ${SURFACE}`}>
              <RemoteButton className="rounded-none" active={isActive(button.add)} disabled={disabled || !known(button.add)} label={i18nText(button.role === "volume" ? "infraredVolumeUp" : "infraredChannelUp")} onPress={() => void press(button.add)}><Icons.plus size={22} /></RemoteButton>
              <span className="text-center text-[10px] font-bold uppercase tracking-widest text-[#9aa5ab]">{i18nText(button.role === "volume" ? "infraredVolumeShort" : "infraredChannelShort")}</span>
              <RemoteButton className="rounded-none" active={isActive(button.reduce)} disabled={disabled || !known(button.reduce)} label={i18nText(button.role === "volume" ? "infraredVolumeDown" : "infraredChannelDown")} onPress={() => void press(button.reduce)}><Icons.minus size={22} /></RemoteButton>
            </div>
          </Cell>
        )
      default:
        return null
    }
  }

  return (
    <div className={frame}>
      <div className="relative mx-auto w-full max-w-[440px]" style={{ aspectRatio: IRUI_ASPECT, containerType: "inline-size", "--sf": "calc(100cqw / 375)" } as React.CSSProperties}>
        {current.buttons.map(render)}
      </div>
      {layout.pages.length > 1 ? (
        <div className="mt-3 flex justify-center gap-2" role="tablist" aria-label={i18nText("ui_remote_pages_b78b2d69")}>
          {layout.pages.map((_, index) => (
            <button key={index} type="button" role="tab" aria-selected={index === page} aria-label={i18nText("infraredPage", String(index + 1))} onClick={() => setPage(index)} className={`h-2 rounded-full transition-all ${index === page ? "w-6 bg-[var(--orange)]" : "w-2 bg-white/25"}`} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

const FLEX: Record<IruiAxis, string> = { start: "flex-start", center: "center", end: "flex-end" }

function Cell({ place, round, fill, children }: { place: IruiPosition; round?: boolean; fill?: boolean; children: React.ReactNode }): React.JSX.Element {
  // Android sizes buttons in scale-factor units (1sf = 1dp on a 375dp-wide remote) rather than to their grid cell.
  const cellW = place.width * (375 / IRUI_COLUMNS)
  const cellH = place.height * (692 / IRUI_ROWS)
  const fixed = "calc(var(--sf) * 48)"
  const pad = Math.min(cellW, cellH) - 6
  const size: React.CSSProperties = fill
    ? { width: "100%", height: "100%" }
    : round && place.width + place.height > 2
      ? { width: `calc(var(--sf) * ${pad})`, height: `calc(var(--sf) * ${pad})` }
      : { width: place.width > 1 ? "100%" : fixed, height: fixed }
  return (
    <div
      className="ar-rise absolute flex"
      style={{
        left: `${(place.x / IRUI_COLUMNS) * 100}%`,
        top: `${(place.y / IRUI_ROWS) * 100}%`,
        width: `${(place.width / IRUI_COLUMNS) * 100}%`,
        height: `${(place.height / IRUI_ROWS) * 100}%`,
        zIndex: place.zIndex,
        justifyContent: FLEX[place.alignment.horizontal],
        alignItems: FLEX[place.alignment.vertical]
      }}
    >
      <div className="min-h-0 min-w-0 shrink-0" style={size}>{children}</div>
    </div>
  )
}

function RemoteButton({ className = "", active, disabled, label, onPress, children }: {
  className?: string
  active: boolean
  disabled: boolean
  label: string
  onPress: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onPress}
      className={`ar-key grid size-full place-items-center transition duration-100 enabled:hover:brightness-125 enabled:active:scale-90 disabled:opacity-35 ${active ? "ar-key--sent" : ""} ${className}`}
    >
      {children}
    </button>
  )
}

function DpadKey({ col, row, label, name, flash, disabled, onPress, center, children }: {
  col: number
  row: number
  label: string
  name: IruiKeyRef
  flash?: string
  disabled: boolean
  onPress: Press
  center?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="grid min-h-0 place-items-center p-1" style={{ gridColumn: col, gridRow: row }}>
      <RemoteButton
        className={center ? "size-[88%] rounded-full bg-[#3a4248]" : "rounded-full"}
        active={name !== undefined && flash === name}
        disabled={disabled}
        label={label}
        onPress={() => void onPress(name ?? "")}
      >
        {children}
      </RemoteButton>
    </div>
  )
}

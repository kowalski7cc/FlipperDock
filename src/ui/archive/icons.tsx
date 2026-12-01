import type { SVGProps } from "react"
import type { KeyType } from "../../features/keys/key-types"

export interface TypeMeta {
  labelKey: string
  /** Pastel tab colour, same palette as the Android app */
  color: string
  /** Darker shade used for text/icons on light surfaces */
  deep: string
  verbKey: string
  activeVerbKey: string
}

export const TYPE_META: Record<KeyType, TypeMeta> = {
  subghz: { labelKey: "archiveTypeSubghz", color: "#A8F0C0", deep: "#136c3b", verbKey: "archiveSend", activeVerbKey: "archiveSending" },
  nfc: { labelKey: "archiveTypeNfc", color: "#9CCBFF", deep: "#14518f", verbKey: "archiveEmulate", activeVerbKey: "archiveEmulating" },
  rfid: { labelKey: "archiveTypeRfid", color: "#FFF09A", deep: "#7a6700", verbKey: "archiveEmulate", activeVerbKey: "archiveEmulating" },
  infrared: { labelKey: "archiveTypeInfrared", color: "#FF9A94", deep: "#a3231b", verbKey: "archiveOpenRemote", activeVerbKey: "archiveRemoteOpen" },
  ibutton: { labelKey: "archiveTypeIbutton", color: "#DDB8A4", deep: "#7a4b32", verbKey: "archiveEmulate", activeVerbKey: "archiveEmulating" }
}

export const TYPE_ORDER: KeyType[] = ["subghz", "nfc", "rfid", "infrared", "ibutton"]

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function Svg({ size = 20, children, ...rest }: IconProps): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  )
}

export const Icons = {
  subghz: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none" /><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6" /></Svg>,
  nfc: (p: IconProps) => <Svg {...p}><path d="M6 8.5a6 6 0 0 1 0 7M10 6.5a9.5 9.5 0 0 1 0 11M14 4.5a13 13 0 0 1 0 15" /><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" /></Svg>,
  rfid: (p: IconProps) => <Svg {...p}><rect x="3" y="6" width="18" height="12" rx="3" /><path d="M8 10.5c1.3 1 1.3 2 0 3M11.5 9c2.2 1.7 2.2 4.3 0 6M15 7.8c3 2.3 3 6.1 0 8.4" /></Svg>,
  infrared: (p: IconProps) => <Svg {...p}><rect x="7" y="2.5" width="10" height="19" rx="3.5" /><circle cx="12" cy="7.5" r="1.4" /><path d="M10 12.5h4M10 16h4" /></Svg>,
  ibutton: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" /></Svg>,
  star: ({ filled, ...p }: IconProps & { filled?: boolean }) => <Svg {...p} fill={filled ? "currentColor" : "none"}><path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" /></Svg>,
  sync: (p: IconProps) => <Svg {...p}><path d="M20 11a8 8 0 0 0-14-4.6L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14 4.6l2-2.1M20 20v-4.5h-4.5" /></Svg>,
  search: (p: IconProps) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16.5 16.5 4 4" /></Svg>,
  close: (p: IconProps) => <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>,
  back: (p: IconProps) => <Svg {...p}><path d="M15 5l-7 7 7 7" /></Svg>,
  edit: (p: IconProps) => <Svg {...p}><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z" /><path d="m14.5 7.5 3 3" /></Svg>,
  trash: (p: IconProps) => <Svg {...p}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" /></Svg>,
  share: (p: IconProps) => <Svg {...p}><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6" /></Svg>,
  copy: (p: IconProps) => <Svg {...p}><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6A2 2 0 0 0 13.5 4H6.5A2 2 0 0 0 4.5 6v7a2 2 0 0 0 2 2h2" /></Svg>,
  check: (p: IconProps) => <Svg {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>,
  restore: (p: IconProps) => <Svg {...p}><path d="M4 12a8 8 0 1 1 2.5 5.8M4 12V7M4 12h5" /></Svg>,
  chip: (p: IconProps) => <Svg {...p}><rect x="6.5" y="6.5" width="11" height="11" rx="2" /><path d="M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21" /></Svg>,
  stop: (p: IconProps) => <Svg {...p}><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" /></Svg>,
  play: (p: IconProps) => <Svg {...p}><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></Svg>,
  pause: (p: IconProps) => <Svg {...p}><path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth={3} /></Svg>,
  cloud: (p: IconProps) => <Svg {...p}><path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5 4 4 0 0 1 17.5 18z" /></Svg>,
  offline: (p: IconProps) => <Svg {...p}><path d="M3 3l18 18M8.5 8.6A6 6 0 0 1 18 9.5 4 4 0 0 1 20 17M7 18a4.5 4.5 0 0 1-1.6-8.7" /></Svg>,
  note: (p: IconProps) => <Svg {...p}><path d="M5 4.5h14v11l-4 4H5z" /><path d="M15 19.5v-4h4M8.5 9h7M8.5 12.5h4" /></Svg>,
  power: (p: IconProps) => <Svg {...p}><path d="M12 3.5v8M7 6.6a7.5 7.5 0 1 0 10 0" /></Svg>,
  chevronUp: (p: IconProps) => <Svg {...p}><path d="m6 14.5 6-6 6 6" /></Svg>,
  chevronDown: (p: IconProps) => <Svg {...p}><path d="m6 9.5 6 6 6-6" /></Svg>,
  chevronLeft: (p: IconProps) => <Svg {...p}><path d="m14.5 6-6 6 6 6" /></Svg>,
  chevronRight: (p: IconProps) => <Svg {...p}><path d="m9.5 6 6 6-6 6" /></Svg>,
  plus: (p: IconProps) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>,
  minus: (p: IconProps) => <Svg {...p}><path d="M5 12h14" /></Svg>,
  mute: (p: IconProps) => <Svg {...p}><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5" /></Svg>,
  volume: (p: IconProps) => <Svg {...p}><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></Svg>,
  home: (p: IconProps) => <Svg {...p}><path d="M4 11.5 12 4.5l8 7M6.5 10v9.5h11V10" /></Svg>,
  menu: (p: IconProps) => <Svg {...p}><path d="M4.5 7h15M4.5 12h15M4.5 17h15" /></Svg>,
  info: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.8v.2" /></Svg>,
  settings: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" /></Svg>,
  next: (p: IconProps) => <Svg {...p}><path d="M6 6v12l9-6zM18 6v12" /></Svg>,
  previous: (p: IconProps) => <Svg {...p}><path d="M18 6v12l-9-6zM6 6v12" /></Svg>,
  forward: (p: IconProps) => <Svg {...p}><path d="M4 7v10l8-5zM12 7v10l8-5z" /></Svg>,
  rewind: (p: IconProps) => <Svg {...p}><path d="M20 7v10l-8-5zM12 7v10l-8-5z" /></Svg>,
  record: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="6" fill="currentColor" /></Svg>,
  eject: (p: IconProps) => <Svg {...p}><path d="M12 5 5 14h14zM5 18.5h14" /></Svg>,
  camera: (p: IconProps) => <Svg {...p}><path d="M4 8.5h3.5L9 6h6l1.5 2.5H20v10H4z" /><circle cx="12" cy="13.5" r="3" /></Svg>,
  sun: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="3.8" /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" /></Svg>,
  moon: (p: IconProps) => <Svg {...p}><path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" /></Svg>,
  fan: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="1.8" /><path d="M12 10.2C12 5 14 3.5 16 4.2s1 4-4 6zM13.8 12c5.2 0 6.7 2 6 4s-4 1-6-4zM12 13.8C12 19 10 20.5 8 19.8s-1-4 4-6zM10.2 12C5 12 3.5 10 4.2 8s4-1 6 4z" /></Svg>,
  snow: (p: IconProps) => <Svg {...p}><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 6.5l2.5-2M9.5 19.5l2.5-2 2.5 2" /></Svg>,
  heat: (p: IconProps) => <Svg {...p}><path d="M12 3.5c1 3.5 5 5 5 9.5a5 5 0 0 1-10 0c0-2 1-3 2-4 .2 1.2.8 2 1.5 2.3C10 8.5 11 6 12 3.5z" /></Svg>,
  timer: (p: IconProps) => <Svg {...p}><circle cx="12" cy="13.5" r="7" /><path d="M12 9.5v4l2.5 1.5M9.5 3h5" /></Svg>,
  tv: (p: IconProps) => <Svg {...p}><rect x="3" y="5.5" width="18" height="12" rx="2.5" /><path d="M8.5 20.5h7" /></Svg>,
  ok: (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="4.5" /></Svg>,
  more: (p: IconProps) => <Svg {...p}><circle cx="6" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18" cy="12" r="1.2" fill="currentColor" /></Svg>,
  zoomIn: (p: IconProps) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16.5 16.5 4 4M11 8v6M8 11h6" /></Svg>,
  zoomOut: (p: IconProps) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16.5 16.5 4 4M8 11h6" /></Svg>,
  exit: (p: IconProps) => <Svg {...p}><path d="M10 5H5.5v14H10M14 8l4 4-4 4M18 12H9.5" /></Svg>,
  delete: (p: IconProps) => <Svg {...p}><path d="M20 6.5H9L3.5 12 9 17.5h11z" /><path d="m12.5 10 4 4M16.5 10l-4 4" /></Svg>,
  reset: (p: IconProps) => <Svg {...p}><path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5" /></Svg>,
  focusLess: (p: IconProps) => <Svg {...p}><path d="M4 9V6.5A2.5 2.5 0 0 1 6.5 4H9M15 4h2.5A2.5 2.5 0 0 1 20 6.5V9M4 15v2.5A2.5 2.5 0 0 0 6.5 20H9M15 20h2.5a2.5 2.5 0 0 0 2.5-2.5V15M9 12h6" /></Svg>,
  focusMore: (p: IconProps) => <Svg {...p}><path d="M4 9V6.5A2.5 2.5 0 0 1 6.5 4H9M15 4h2.5A2.5 2.5 0 0 1 20 6.5V9M4 15v2.5A2.5 2.5 0 0 0 6.5 20H9M15 20h2.5a2.5 2.5 0 0 0 2.5-2.5V15M9 12h6M12 9v6" /></Svg>,
  eco: (p: IconProps) => <Svg {...p}><path d="M5 14C3 8.5 7 4.5 19 5c.5 12-4 15-9 13.5M5 19l6-6" /></Svg>,
  swing: (p: IconProps) => <Svg {...p}><path d="M5 8c3-3 11-3 14 0M5 12.5c3-3 11-3 14 0M5 17c3-3 11-3 14 0" /></Svg>
} as const

const ICON_FOR_REMOTE: Record<string, keyof typeof Icons> = {
  ADD_PLUS_MORE: "plus", BACK: "back", BRIGHT_LESS: "sun", BRIGHT_MORE: "sun", CH_DOWN: "chevronDown", CH_UP: "chevronUp",
  COLD_WIND: "snow", COOL: "snow", DELETE: "delete", DOWN: "chevronDown", EJECT: "eject", EXIT: "exit", FAN_HIGH: "fan",
  FAN_MEDIUM: "fan", FAN_LOW: "fan", FAN_OFF: "fan", FAN_SPEED: "fan", FAN_SPEED_DOWN: "fan", FAN_SPEED_UP: "fan",
  FAVORITE: "star", FORWARD: "forward", HEAT_ADD: "heat", HEAT_REDUCE: "heat", HEAT: "heat", HOME: "home", INFO: "info",
  LEFT: "chevronLeft", LIGHT: "sun", LIVE_TV: "tv", MENU: "menu", MODE: "settings", MUTE: "mute", NEXT: "next", OK: "ok",
  OSCILLATE: "swing", PAUSE: "pause", PREVIOUS: "previous", POWER: "power", RECORD: "record", REMOVE_MINUS_LESS: "minus",
  RESET: "reset", REWIND: "rewind", RIGHT: "chevronRight", SETTINGS: "settings", SHAKE_WIND: "swing", CAMERA: "camera",
  SLEEP: "moon", STOP: "stop", SWING: "swing", TEMPERATURE_DOWN: "minus", TEMPERATURE_UP: "plus", TIMER: "timer",
  TIMER_ADD: "timer", TIMER_REDUCE: "timer", TV: "tv", UP: "chevronUp", VOL_DOWN: "volume", VOL_UP: "volume", WIND_SPEED: "fan",
  WIND_TYPE: "swing", ENERGY_SAVE: "eco", FOCUS_LESS: "focusLess", FOCUS_MORE: "focusMore", ZOOM_OUT: "zoomOut", ZOOM_IN: "zoomIn", PLAY: "play", MORE: "more", VOD: "play"
}

const TEXT_ICONS: Record<string, string> = { AUX: "AUX", FAR: "FAR", NEAR: "NEAR" }

export function RemoteIcon({ id, size = 22 }: { id: string; size?: number }): React.JSX.Element | undefined {
  const text = TEXT_ICONS[id]
  if (text) return <span className="text-xs font-bold tracking-wide">{text}</span>
  const key = ICON_FOR_REMOTE[id]
  if (!key) return undefined
  const Icon = Icons[key] as (props: IconProps) => React.JSX.Element
  return <Icon size={size} />
}

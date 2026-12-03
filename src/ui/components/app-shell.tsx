import { message as i18nText } from "../../shared/i18n"
import { cloneElement, isValidElement, useEffect, useState, type ReactElement, type ReactNode } from "react"

const views = [
  ["dashboard", "navOverview"],
  ["archive", "navArchive"],
  ["files", "navFiles"],
  ["console", "navConsole"],
  ["remote", "navRemote"],
  ["nfc", "navNfc"],
  ["pulse", "navPulse"],
  ["infrared", "navInfrared"],
  ["apps", "navApps"]
] as const
type ViewProps = { hidden?: boolean; className?: string }

function Brand(): React.JSX.Element {
  return (
    <div className="brand flex shrink-0 items-center gap-2.5">
      <img className="brand__mark" src={chrome.runtime.getURL("icons/512x512.png")} alt="" width={36} height={36} />
      <div><strong>{i18nText("ui_flipperdock_3826080a")}</strong><span>{i18nText("ui_chrome_companion_f2684f0b")}</span></div>
    </div>
  )
}

function ConnectionStatus({ id }: { id: string }): React.JSX.Element {
  return (
    <div id={id} className="connection-status flex min-w-0 items-center gap-2" data-state="disconnected" role="status" aria-live="polite">
      <span className="status-dot" aria-hidden="true" />
      <span className="status-label">{i18nText("disconnected")}</span>
    </div>
  )
}

function ConnectionActions({ popup = false }: { popup?: boolean }): React.JSX.Element {
  const prefix = popup ? "popup-" : ""
  return (
    <div className="connection-actions flex items-center gap-2">
      <select id={`${prefix}transport${popup ? "" : "-select"}`} aria-label={i18nText("connectionTransport")} disabled={popup}>
        <option value="serial">{i18nText("ui_usb_b08facd8")}</option>
        <option value="bluetooth">{i18nText("ui_bluetooth_f957c47f")}</option>
      </select>
      <button id={`${prefix}${popup ? "manual-connect" : "manual-connect-button"}`} className="button" type="button" hidden>{i18nText("chooseDevice")}</button>
      <button id={`${prefix}${popup ? "connect" : "connect-button"}`} className="button button--primary" type="button" disabled={popup}>{i18nText("connect")}</button>
    </div>
  )
}

function PageHeader(): React.JSX.Element {
  return (
    <header className="topbar flex items-center gap-4">
      <Brand />
      <ConnectionStatus id="connection-status" />
      <ConnectionActions />
    </header>
  )
}

function OverviewView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-dashboard" className={className} hidden={hidden} aria-labelledby="dashboard-title">
      <h1 id="dashboard-title" className="page-title overview-title">{i18nText("ui_flipper_zero_1335b489")}</h1>
      <div className="overview-device">
        <p id="device-summary">{i18nText("ui_connect_a_flipper_zero_over_usb_or__37fb40a0")}</p>
        <div id="overview-illustration" className="overview-illustration" data-color="white" data-connected="false">
          <button id="overview-screen-button" className="overview-screen-button" type="button" aria-label={i18nText("ui_open_remote_control_aa631617")} disabled>
            <canvas id="overview-canvas" width="128" height="64" aria-hidden="true" />
          </button>
        </div>
        <p id="overview-screen-status" role="status" aria-live="polite">{i18nText("ui_connect_a_flipper_to_view_its_scree_45df81fd")}</p>
        <button id="overview-screen-retry" className="button button--small" type="button" hidden>{i18nText("ui_retry_screen_39da77a8")}</button>
        <div className="overview-actions flex flex-wrap items-center justify-center gap-2">
          <button id="alert-button" className="button" type="button" disabled>{i18nText("ui_play_alert_63bd8043")}</button>
          <button id="mount-button" className="button" type="button" disabled>{i18nText("ui_mount_in_files_acec8c60")}</button>
        </div>
      </div>
      <div className="overview-grid grid gap-4">
        <section className="card overview-info" aria-labelledby="device-info-title">
          <div className="section-heading flex items-center justify-between gap-3">
            <h2 id="device-info-title">{i18nText("ui_device_info_b695fabd")}</h2>
            <button id="device-details-button" className="button button--small" type="button" disabled>{i18nText("ui_advanced_details_aa737374")}</button>
          </div>
          <dl className="info-list">
            <div><dt>{i18nText("ui_firmware_331d4e1f")}</dt><dd data-info="firmware">—</dd></div>
            <div><dt>{i18nText("ui_build_date_6f2f78ec")}</dt><dd data-info="build-date">—</dd></div>
            <div><dt>{i18nText("ui_sd_card_bc188873")}</dt><dd data-info="storage">—</dd></div>
            <div><dt>{i18nText("ui_hardware_6b816c6e")}</dt><dd data-info="hardware">—</dd></div>
            <div><dt>{i18nText("ui_radio_66432545")}</dt><dd data-info="radio">—</dd></div>
            <div><dt>{i18nText("ui_battery_3bdcaebd")}</dt><dd data-info="battery">—</dd></div>
          </dl>
        </section>
        <section id="firmware-section" className="card firmware-panel" tabIndex={-1} aria-labelledby="firmware-title">
          <header className="firmware-header">
            <h2 id="firmware-title">{i18nText("ui_firmware_update_eac2bb11")}</h2>
            <span className="firmware-pill" id="firmware-selected">{i18nText("ui_not_loaded_8b1ff538")}</span>
          </header>
          <p id="firmware-status" className="firmware-status" role="status" aria-live="polite">{i18nText("ui_check_for_firmware_updates_ca4e5e94")}</p>
          <div id="firmware-progress" className="firmware-progress" hidden>
            <div className="firmware-progress__bar" role="progressbar" aria-labelledby="firmware-progress-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
              <div id="firmware-progress-fill" className="firmware-progress__fill" />
            </div>
            <div className="firmware-progress__meta">
              <span id="firmware-progress-label">{i18nText("ui_preparing_71355cd8")}</span>
              <span id="firmware-progress-percent">0%</span>
            </div>
          </div>
          <div className="firmware-actions">
            <button id="firmware-refresh" className="button" type="button">{i18nText("ui_check_for_updates_e6cad874")}</button>
            <button id="firmware-install" className="button button--primary" type="button" disabled>{i18nText("ui_install_firmware_981ce8ed")}</button>
          </div>
          <label className="firmware-file">
            <span>{i18nText("ui_install_from_file_3bc1e4e3")}</span>
            <input id="firmware-file" type="file" accept=".tgz,.tar.gz" />
          </label>
          <details className="firmware-advanced">
            <summary>{i18nText("ui_advanced_options_2a60f4c0")}</summary>
            <label>{i18nText("ui_update_channel_86b538ca")}<select id="firmware-channel">
              <option value="release">{i18nText("ui_stable_recommended_390b6c50")}</option>
              <option value="release-candidate">{i18nText("ui_rc_pre_release_c74766a4")}</option>
              <option value="development">{i18nText("ui_development_unstable_a78b4a9a")}</option>
            </select></label>
            <label>{i18nText("ui_release_bf2cbc4e")}<select id="firmware-version" /></label>
            <button id="firmware-inspect" className="button button--small" type="button">{i18nText("ui_inspect_local_bundle_d0074897")}</button>
          </details>
          <pre id="firmware-output" className="firmware-output" aria-live="polite" />
        </section>
      </div>
    </section>
  )
}

function FilesView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-files" className={className} hidden={hidden}>
      <div className="section-heading flex items-center justify-between gap-3">
        <h1 className="page-title">{i18nText("ui_flipper_files_233f1703")}</h1>
      </div>
      <div className="toolbar flex flex-wrap items-center gap-2">
        <button id="files-refresh" className="button" type="button">{i18nText("ui_refresh_53705cd6")}</button>
        <button id="files-up" className="button" type="button">{i18nText("ui_parent_34171e53")}</button>
        <label className="button">{i18nText("ui_upload_8962ad9c")}<input id="files-upload" type="file" multiple hidden /></label>
        <button id="files-sync" className="button" type="button">{i18nText("ui_sync_folder_locally_a969d6d0")}</button>
        <button id="files-cache" className="button" type="button">{i18nText("ui_cached_files_d67d4b72")}</button>
        <button id="files-mount" className="button" type="button">{i18nText("ui_mount_in_chromeos_files_bd1333ea")}</button>
      </div>
      <div className="pathbar flex gap-2">
        <input id="files-path" aria-label={i18nText("ui_current_flipper_path_dae58082")} defaultValue="/ext" />
      </div>
      <article className="card overflow-x-auto">
        <table className="file-table">
          <thead><tr><th scope="col">{i18nText("ui_name_af2afd8a")}</th><th scope="col">{i18nText("ui_type_b4a006bb")}</th><th scope="col">{i18nText("ui_size_01fca9be")}</th><th scope="col">{i18nText("ui_actions_d8eac7d4")}</th></tr></thead>
          <tbody id="files-list" />
        </table>
      </article>
    </section>
  )
}

export function ConsolePanel({ compact = false }: { compact?: boolean }): React.JSX.Element {
  return (
    <div className="console-panel min-w-0">
      {!compact && (
        <header className="section-heading flex items-center justify-between gap-3">
          <h1 className="page-title">{i18nText("ui_device_console_b4b11874")}</h1>
        </header>
      )}
      <p id="console-status" role="status" aria-live="polite" />
      <div id="terminal" className="console-terminal" role="group" aria-label={i18nText("ui_flipper_cli_terminal_d39c1d3f")} />
      <p id="terminal-keyboard-help" className="sr-only">{i18nText("ui_tab_is_sent_to_the_device_press_shi_8456779f")}</p>
      <div className="toolbar console-toolbar flex flex-wrap items-center gap-2">
        <button id="console-copy" className="button" type="button">{i18nText("ui_copy_output_f20350d6")}</button>
        <button id="console-fullscreen" className="button" type="button" aria-pressed="false">{i18nText("ui_fullscreen_a67184e4")}</button>
      </div>
    </div>
  )
}

export function RemotePanel({ compact = false }: { compact?: boolean }): React.JSX.Element {
  return (
    <div className="remote-panel min-w-0">
      {!compact && <header className="section-heading"><h1 className="page-title">{i18nText("ui_remote_control_98939fb2")}</h1></header>}
      <div className="remote-stage" tabIndex={compact ? 0 : -1} role="group" aria-label={i18nText("ui_remote_control_keyboard_input_7515ef14")}>
        <div className="remote-topline flex items-center justify-between gap-3">
          <p id="remote-status" role="status" aria-live="polite" />
          <button id="remote-fullscreen" className="button" type="button" aria-pressed="false">{i18nText("ui_fullscreen_a67184e4")}</button>
        </div>
        <p id="remote-fullscreen-notice" role="status" aria-live="polite" hidden />
        <div className="remote-device grid items-center gap-6">
          <div className="remote-screen-area min-w-0">
            <div className="remote-screen">
              <canvas id="remote-canvas" width="128" height="64" aria-label={i18nText("ui_live_flipper_screen_c8b317b2")} />
            </div>
          </div>
          <div className="remote-controls flex flex-col items-end gap-4">
            <div className="remote-dpad" role="group" aria-label={i18nText("ui_directional_controls_4a257ce3")}>
              <button type="button" data-key="0" className="remote-up" aria-label={i18nText("ui_up_da131abe")}><span /></button>
              <button type="button" data-key="3" className="remote-left" aria-label={i18nText("ui_left_4e7030d0")}><span /></button>
              <button type="button" data-key="4" className="remote-ok" aria-label={i18nText("ui_ok_8dcdf558")} />
              <button type="button" data-key="2" className="remote-right" aria-label={i18nText("ui_right_665f4dbe")}><span /></button>
              <button type="button" data-key="1" className="remote-down" aria-label={i18nText("ui_down_25f6ebe9")}><span /></button>
            </div>
            <button type="button" data-key="5" className="remote-back" aria-label={i18nText("ui_back_847e95bf")}>
              <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M19 11 8 21l11 10v-6h10c5 0 8 3 8 7s-3 7-8 7H18" /></svg>
            </button>
          </div>
        </div>
        <div className="remote-actions flex flex-wrap gap-3">
          <button id="remote-screenshot" className="button" type="button" disabled>{i18nText("ui_save_screenshot_024ead0f")}</button>
          <button id="remote-unlock" className="button" type="button" disabled>{i18nText("ui_unlock_flipper_890c4572")}</button>
          <button id="remote-retry" className="button" type="button" hidden>{i18nText("ui_retry_stream_e1a9cf42")}</button>
        </div>
        <p className="remote-hint">{i18nText("ui_arrow_keys_enter_and_escape_or_back_d819f489")}</p>
      </div>
    </div>
  )
}

function NfcView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-nfc" className={className} hidden={hidden}>
      <h1 className="page-title">{i18nText("ui_nfc_utilities_20ef7fe6")}</h1>
      <div className="panel-grid grid gap-4">
        <section className="card">
          <h2>{i18nText("ui_crack_mfkey32_nonces_55bf7ea6")}</h2>
          <p>{i18nText("nfcLogInstructions")}</p>
          <div className="toolbar flex flex-wrap items-center gap-2">
            <button id="nfc-load-log" className="button" type="button">{i18nText("ui_load_from_flipper_c360fdbd")}</button>
            <label className="button">{i18nText("ui_import_log_8af8cb91")}<input id="nfc-log-file" type="file" hidden /></label>
            <button id="nfc-crack" className="button button--primary" type="button">{i18nText("ui_recover_keys_63e671c2")}</button>
          </div>
          <pre id="nfc-status" className="terminal" role="status" aria-live="polite">{i18nText("ui_no_nonce_log_loaded_2babba72")}</pre>
        </section>
        <section className="card">
          <h2>{i18nText("ui_edit_nfc_dump_2acf9a65")}</h2>
          <div className="toolbar flex flex-wrap items-center gap-2">
            <label className="button">{i18nText("ui_open_dump_b2b0cc66")}<input id="nfc-dump-file" type="file" accept=".nfc,.mfc" hidden /></label>
            <button id="nfc-validate" className="button" type="button">{i18nText("ui_validate_e5b142b0")}</button>
            <button id="nfc-save" className="button button--primary" type="button">{i18nText("ui_save_to_flipper_cf7ac332")}</button>
            <button id="nfc-emulate" className="button" type="button">{i18nText("ui_emulate_efccfcfb")}</button>
          </div>
          <textarea id="nfc-editor" className="hex-editor" spellCheck={false} aria-label={i18nText("ui_nfc_dump_editor_b69451d4")} />
        </section>
      </div>
    </section>
  )
}

function PulseView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-pulse" className={className} hidden={hidden}>
      <h1 className="page-title">{i18nText("ui_pulse_plotter_a02093b8")}</h1>
      <div className="toolbar flex flex-wrap items-center gap-2">
        <label className="button">{i18nText("ui_open_sub_4011a88d")}<input id="pulse-file" type="file" accept=".sub" hidden /></label>
        <button id="pulse-fit" className="button" type="button">{i18nText("ui_fit_836f9042")}</button>
      </div>
      <div className="card">
        <div className="plot"><canvas id="pulse-canvas" /></div>
        <p id="pulse-meta">{i18nText("ui_import_a_flipper_sub_ghz_raw_file_t_1aa9528c")}</p>
      </div>
    </section>
  )
}

function ArchiveView({ hidden, className }: ViewProps): React.JSX.Element {
  return <section id="view-archive" className={className} hidden={hidden}><div id="archive-react-root" /></section>
}

function InfraredView({ hidden, className }: ViewProps): React.JSX.Element {
  return <section id="view-infrared" className={className} hidden={hidden}><div id="infrared-react-root" /></section>
}

function AppsView({ hidden, className }: ViewProps): React.JSX.Element {
  return <section id="view-apps" className={className} hidden={hidden}><div id="apps-react-root" /></section>
}

function PageContent({ activeView }: { activeView: string }): React.JSX.Element {
  const components: Record<string, ReactNode> = {
    dashboard: <OverviewView />,
    files: <FilesView />,
    console: <section id="view-console" className="view" hidden><ConsolePanel /></section>,
    remote: <section id="view-remote" className="view" hidden><RemotePanel /></section>,
    nfc: <NfcView />,
    pulse: <PulseView />,
    archive: <ArchiveView />,
    infrared: <InfraredView />,
    apps: <AppsView />
  }
  return (
    <>
      {views.map(([key]) => {
        const view = components[key]
        if (!view) return null
        return (
          <ViewSlot key={key} view={view} active={activeView === key} />
        )
      })}
    </>
  )
}

function ViewSlot({ view, active }: { view: ReactNode; active: boolean }): React.JSX.Element {
  if (!isValidElement(view)) return <>{view}</>
  return cloneElement(view as ReactElement<{ hidden?: boolean; className?: string }>, {
    hidden: active ? undefined : true,
    className: `view${active ? " active" : ""}`
  })
}

export function AppShell(): React.JSX.Element {
  const [activeView, setActiveView] = useState("dashboard")

  useEffect(() => {
    const changed = (event: Event): void => {
      const view = (event as CustomEvent<string>).detail
      if (typeof view === "string" && views.some(([key]) => key === view)) setActiveView(view)
    }
    window.addEventListener("flipperdock:view-change", changed)
    return () => window.removeEventListener("flipperdock:view-change", changed)
  }, [])

  return (
    <>
      <a className="skip-link" href="#content">{i18nText("ui_skip_to_main_content_abdfb57b")}</a>
      <div id="app" className="min-h-dvh bg-[var(--paper)] text-[var(--ink)]">
        <PageHeader />
        <nav className="sidebar flex flex-col gap-1" aria-label={i18nText("ui_primary_f379892d")}>
          {views.map(([view, label]) => {
            const active = activeView === view
            return (
              <button
                key={view}
                className={`nav-item w-full rounded-lg px-3 py-2.5 text-left transition-colors ${active ? "active" : ""}`}
                type="button"
                data-view={view}
                aria-current={active ? "page" : undefined}
                onClick={() => window.dispatchEvent(new CustomEvent("flipperdock:navigate", { detail: view }))}
              >
                {i18nText(label)}
              </button>
            )
          })}
          <div className="sidebar-actions">
            <button id="activity-button" className="nav-item" type="button">{i18nText("ui_activity_9c47ce8e")}</button>
            <button id="settings-button" className="nav-item" type="button">{i18nText("ui_settings_4ea67c58")}</button>
          </div>
        </nav>
        <main id="content" className="content min-w-0" tabIndex={-1}>
          <PageContent activeView={activeView} />
        </main>
        <div id="toast-region" className="toast-region" aria-live="polite" />
      </div>
      <dialog id="progress-dialog">
        <form method="dialog">
          <h2 id="progress-title">{i18nText("ui_working_d48a6e79")}</h2>
          <p id="progress-message" />
          <progress id="progress-bar" max={100} />
          <button id="progress-close" className="button" type="submit" value="close" disabled>{i18nText("ui_close_eba082c9")}</button>
        </form>
      </dialog>
      <dialog id="device-details-dialog" aria-labelledby="device-details-title">
        <div className="section-heading flex items-center justify-between gap-3">
          <h2 id="device-details-title">{i18nText("ui_device_info_b695fabd")}</h2>
          <form method="dialog"><button className="button button--small" type="submit">{i18nText("ui_close_eba082c9")}</button></form>
        </div>
        <div id="device-details-content" />
      </dialog>
      <dialog id="activity-dialog" aria-labelledby="activity-title">
        <div className="section-heading flex items-center justify-between gap-3">
          <h2 id="activity-title">{i18nText("ui_activity_9c47ce8e")}</h2>
          <div className="flex items-center gap-2">
            <button id="clear-log-button" className="button button--small" type="button">{i18nText("ui_clear_570661c3")}</button>
            <form method="dialog"><button className="button button--small" type="submit">{i18nText("ui_close_eba082c9")}</button></form>
          </div>
        </div>
        <ol id="activity-log" className="activity-log" />
      </dialog>
      <dialog id="settings-dialog" aria-labelledby="settings-title">
        <div className="section-heading">
          <h2 id="settings-title">{i18nText("ui_settings_4ea67c58")}</h2>
          <form method="dialog"><button className="button button--small" type="submit">{i18nText("ui_close_eba082c9")}</button></form>
        </div>
        <div className="settings-options">
          <label><input id="auto-reconnect" type="checkbox" disabled />{i18nText("ui_automatically_reconnect_usb_and_blu_b6ad2bab")}</label>
          <label><input id="background-reconnect" type="checkbox" disabled />{i18nText("ui_reconnect_in_the_background_91effaa5")}</label>
          <p>{i18nText("ui_keep_trying_when_flipperdock_window_a8e36ca5")}</p>
          <label><input id="auto-mount" type="checkbox" disabled />{i18nText("ui_automatically_mount_storage_on_chro_fe045820")}</label>
          <p>{i18nText("ui_mount_the_preferred_storage_when_a__89400559")}</p>
        </div>
      </dialog>
    </>
  )
}

export function PopupShell({ view }: { view: "remote" | "console" | "connect" }): React.JSX.Element {
  const title = i18nText(view === "remote" ? "remoteControlTitle" : view === "console" ? "deviceConsoleTitle" : "connect")
  return (
    <div className={`popup h-dvh min-h-screen ${view === "remote" ? "popup-remote" : "popup-console"}`} data-view={view}>
      {view === "connect" && (
        <header className="topbar popup-toolbar flex items-center gap-4">
          <Brand />
          <ConnectionStatus id="popup-connection" />
          <ConnectionActions popup />
        </header>
      )}
      <main className="popup-content flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
        <h1 id="popup-title" className="sr-only">{title}</h1>
        <p id="popup-message" role="status" aria-live="polite" hidden />
        <div id="popup-view" className="min-h-0 min-w-0 flex-1">
          {view === "remote" ? <RemotePanel compact /> : view === "console" ? <ConsolePanel compact /> : <p>{i18nText("menuPairingInstructions")}</p>}
        </div>
      </main>
    </div>
  )
}

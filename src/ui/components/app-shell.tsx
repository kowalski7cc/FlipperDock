import { cloneElement, isValidElement, useEffect, useState, type ReactElement, type ReactNode } from "react"

const views = [
  ["dashboard", "Overview"],
  ["files", "Files"],
  ["console", "Console"],
  ["remote", "Remote"],
  ["nfc", "NFC tools"],
  ["pulse", "Pulse plotter"],
  ["infrared", "Infrared"],
  ["apps", "Apps"]
] as const
type ViewProps = { hidden?: boolean; className?: string }

function Brand(): React.JSX.Element {
  return (
    <div className="brand flex shrink-0 items-center gap-2.5">
      <img className="brand__mark" src={chrome.runtime.getURL("icons/512x512.png")} alt="" width={36} height={36} />
      <div><strong>FlipperDock</strong><span>Chrome companion</span></div>
    </div>
  )
}

function ConnectionStatus({ id }: { id: string }): React.JSX.Element {
  return (
    <div id={id} className="connection-status flex min-w-0 items-center gap-2" data-state="disconnected" role="status" aria-live="polite">
      <span className="status-dot" aria-hidden="true" />
      <span className="status-label">Disconnected</span>
    </div>
  )
}

function ConnectionActions({ popup = false }: { popup?: boolean }): React.JSX.Element {
  const prefix = popup ? "popup-" : ""
  return (
    <div className="connection-actions flex items-center gap-2">
      <select id={`${prefix}transport${popup ? "" : "-select"}`} aria-label="Connection transport" disabled={popup}>
        <option value="serial">USB</option>
        <option value="bluetooth">Bluetooth</option>
      </select>
      <button id={`${prefix}${popup ? "manual-connect" : "manual-connect-button"}`} className="button" type="button" hidden>Choose device</button>
      <button id={`${prefix}${popup ? "connect" : "connect-button"}`} className="button button--primary" type="button" disabled={popup}>Connect</button>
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
      <h1 id="dashboard-title" className="page-title overview-title">Flipper Zero</h1>
      <div className="overview-device">
        <p id="device-summary">Connect a Flipper Zero over USB or Bluetooth to begin.</p>
        <div id="overview-illustration" className="overview-illustration" data-color="white" data-connected="false">
          <button id="overview-screen-button" className="overview-screen-button" type="button" aria-label="Open Remote Control" disabled>
            <canvas id="overview-canvas" width="128" height="64" aria-hidden="true" />
          </button>
        </div>
        <p id="overview-screen-status" role="status" aria-live="polite">Connect a Flipper to view its screen.</p>
        <button id="overview-screen-retry" className="button button--small" type="button" hidden>Retry screen</button>
        <div className="overview-actions flex flex-wrap items-center justify-center gap-2">
          <button id="alert-button" className="button" type="button" disabled>Play alert</button>
          <button id="mount-button" className="button" type="button" disabled>Mount in Files</button>
        </div>
      </div>
      <div className="overview-grid grid gap-4">
        <section className="card overview-info" aria-labelledby="device-info-title">
          <div className="section-heading flex items-center justify-between gap-3">
            <h2 id="device-info-title">Device Info</h2>
            <button id="device-details-button" className="button button--small" type="button" disabled>Advanced details</button>
          </div>
          <dl className="info-list">
            <div><dt>Firmware</dt><dd data-info="firmware">—</dd></div>
            <div><dt>Build date</dt><dd data-info="build-date">—</dd></div>
            <div><dt>SD card</dt><dd data-info="storage">—</dd></div>
            <div><dt>Hardware</dt><dd data-info="hardware">—</dd></div>
            <div><dt>Radio</dt><dd data-info="radio">—</dd></div>
            <div><dt>Battery</dt><dd data-info="battery">—</dd></div>
          </dl>
        </section>
        <section id="firmware-section" className="card firmware-panel" tabIndex={-1} aria-labelledby="firmware-title">
          <header className="firmware-header">
            <h2 id="firmware-title">Firmware Update</h2>
            <span className="firmware-pill" id="firmware-selected">Not loaded</span>
          </header>
          <p id="firmware-status" className="firmware-status" role="status" aria-live="polite">Check for firmware updates.</p>
          <div id="firmware-progress" className="firmware-progress" hidden>
            <div className="firmware-progress__bar" role="progressbar" aria-labelledby="firmware-progress-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
              <div id="firmware-progress-fill" className="firmware-progress__fill" />
            </div>
            <div className="firmware-progress__meta">
              <span id="firmware-progress-label">Preparing…</span>
              <span id="firmware-progress-percent">0%</span>
            </div>
          </div>
          <div className="firmware-actions">
            <button id="firmware-refresh" className="button" type="button">Check for updates</button>
            <button id="firmware-install" className="button button--primary" type="button" disabled>Install firmware</button>
          </div>
          <label className="firmware-file">
            <span>Install from file</span>
            <input id="firmware-file" type="file" accept=".tgz,.tar.gz" />
          </label>
          <details className="firmware-advanced">
            <summary>Advanced options</summary>
            <label>Update channel<select id="firmware-channel">
              <option value="release">Stable (recommended)</option>
              <option value="release-candidate">RC (pre-release)</option>
              <option value="development">Development (unstable)</option>
            </select></label>
            <label>Release<select id="firmware-version" /></label>
            <button id="firmware-inspect" className="button button--small" type="button">Inspect local bundle</button>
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
        <h1 className="page-title">Flipper files</h1>
      </div>
      <div className="toolbar flex flex-wrap items-center gap-2">
        <button id="files-refresh" className="button" type="button">Refresh</button>
        <button id="files-up" className="button" type="button">Parent</button>
        <label className="button">Upload<input id="files-upload" type="file" multiple hidden /></label>
        <button id="files-sync" className="button" type="button">Sync folder locally</button>
        <button id="files-cache" className="button" type="button">Cached files</button>
        <button id="files-mount" className="button" type="button">Mount in ChromeOS Files</button>
      </div>
      <div className="pathbar flex gap-2">
        <input id="files-path" aria-label="Current Flipper path" defaultValue="/ext" />
      </div>
      <article className="card overflow-x-auto">
        <table className="file-table">
          <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Size</th><th scope="col">Actions</th></tr></thead>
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
          <h1 className="page-title">Device console</h1>
        </header>
      )}
      <p id="console-status" role="status" aria-live="polite" />
      <div id="terminal" className="console-terminal" role="group" aria-label="Flipper CLI terminal" />
      <p id="terminal-keyboard-help" className="sr-only">Tab is sent to the device. Press Shift+Tab to move focus out of the terminal.</p>
      <div className="toolbar console-toolbar flex flex-wrap items-center gap-2">
        <button id="console-copy" className="button" type="button">Copy output</button>
        <button id="console-fullscreen" className="button" type="button" aria-pressed="false">Fullscreen</button>
      </div>
    </div>
  )
}

export function RemotePanel({ compact = false }: { compact?: boolean }): React.JSX.Element {
  return (
    <div className="remote-panel min-w-0">
      {!compact && <header className="section-heading"><h1 className="page-title">Remote control</h1></header>}
      <div className="remote-stage" tabIndex={compact ? 0 : -1} role="group" aria-label="Remote Control keyboard input">
        <div className="remote-topline flex items-center justify-between gap-3">
          <p id="remote-status" role="status" aria-live="polite" />
          <button id="remote-fullscreen" className="button" type="button" aria-pressed="false">Fullscreen</button>
        </div>
        <p id="remote-fullscreen-notice" role="status" aria-live="polite" hidden />
        <div className="remote-device grid items-center gap-6">
          <div className="remote-screen-area min-w-0">
            <div className="remote-screen">
              <canvas id="remote-canvas" width="128" height="64" aria-label="Live Flipper screen" />
            </div>
          </div>
          <div className="remote-controls flex flex-col items-end gap-4">
            <div className="remote-dpad" role="group" aria-label="Directional controls">
              <button type="button" data-key="0" className="remote-up" aria-label="Up"><span /></button>
              <button type="button" data-key="3" className="remote-left" aria-label="Left"><span /></button>
              <button type="button" data-key="4" className="remote-ok" aria-label="OK" />
              <button type="button" data-key="2" className="remote-right" aria-label="Right"><span /></button>
              <button type="button" data-key="1" className="remote-down" aria-label="Down"><span /></button>
            </div>
            <button type="button" data-key="5" className="remote-back" aria-label="Back">
              <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M19 11 8 21l11 10v-6h10c5 0 8 3 8 7s-3 7-8 7H18" /></svg>
            </button>
          </div>
        </div>
        <div className="remote-actions flex flex-wrap gap-3">
          <button id="remote-screenshot" className="button" type="button" disabled>Save screenshot</button>
          <button id="remote-unlock" className="button" type="button" disabled>Unlock Flipper</button>
          <button id="remote-retry" className="button" type="button" hidden>Retry stream</button>
        </div>
        <p className="remote-hint">Arrow keys, Enter and Escape or Backspace · Hold for long press</p>
      </div>
    </div>
  )
}

function NfcView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-nfc" className={className} hidden={hidden}>
      <h1 className="page-title">NFC utilities</h1>
      <div className="panel-grid grid gap-4">
        <section className="card">
          <h2>Crack MFKey32 nonces</h2>
          <p>Read the Flipper log at <code>/ext/nfc/.mfkey32.log</code> or import it manually.</p>
          <div className="toolbar flex flex-wrap items-center gap-2">
            <button id="nfc-load-log" className="button" type="button">Load from Flipper</button>
            <label className="button">Import log<input id="nfc-log-file" type="file" hidden /></label>
            <button id="nfc-crack" className="button button--primary" type="button">Recover keys</button>
          </div>
          <pre id="nfc-status" className="terminal" role="status" aria-live="polite">No nonce log loaded.</pre>
        </section>
        <section className="card">
          <h2>Edit NFC dump</h2>
          <div className="toolbar flex flex-wrap items-center gap-2">
            <label className="button">Open dump<input id="nfc-dump-file" type="file" accept=".nfc,.mfc" hidden /></label>
            <button id="nfc-validate" className="button" type="button">Validate</button>
            <button id="nfc-save" className="button button--primary" type="button">Save to Flipper</button>
            <button id="nfc-emulate" className="button" type="button">Emulate</button>
          </div>
          <textarea id="nfc-editor" className="hex-editor" spellCheck={false} aria-label="NFC dump editor" />
        </section>
      </div>
    </section>
  )
}

function PulseView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-pulse" className={className} hidden={hidden}>
      <h1 className="page-title">Pulse plotter</h1>
      <div className="toolbar flex flex-wrap items-center gap-2">
        <label className="button">Open .sub<input id="pulse-file" type="file" accept=".sub" hidden /></label>
        <button id="pulse-fit" className="button" type="button">Fit</button>
      </div>
      <div className="card">
        <div className="plot"><canvas id="pulse-canvas" /></div>
        <p id="pulse-meta">Import a Flipper Sub-GHz RAW file to inspect its pulse train.</p>
      </div>
    </section>
  )
}

function InfraredView({ hidden, className }: ViewProps): React.JSX.Element {
  return (
    <section id="view-infrared" className={className} hidden={hidden}>
      <h1 className="page-title">Infrared remotes</h1>
      <div className="toolbar flex flex-wrap items-center gap-2">
        <label className="button">Open .ir<input id="ir-file" type="file" accept=".ir" hidden /></label>
        <button id="ir-save" className="button" type="button">Save to Flipper</button>
        <button id="ir-library" className="button button--primary" type="button">Browse Flipper IRDB</button>
        <button id="ir-download-current" className="button" type="button">Download edited .ir</button>
      </div>
      <label className="stack-label">Library search<input id="ir-search" placeholder="TV/Sony/..." /></label>
      <div className="panel-grid grid gap-4">
        <section className="card"><h2>Library</h2><div id="ir-library-list" className="activity-log"><p>Load a local file or browse the official library.</p></div></section>
        <section className="card"><h2 id="ir-title">Remote buttons</h2><div id="ir-buttons" className="grid-cards" /></section>
      </div>
    </section>
  )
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
      <a className="skip-link" href="#content">Skip to main content</a>
      <div id="app" className="min-h-dvh bg-[var(--paper)] text-[var(--ink)]">
        <PageHeader />
        <nav className="sidebar flex flex-col gap-1" aria-label="Primary">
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
                {label}
              </button>
            )
          })}
          <div className="sidebar-actions">
            <button id="activity-button" className="nav-item" type="button">Activity</button>
            <button id="settings-button" className="nav-item" type="button">Settings</button>
          </div>
        </nav>
        <main id="content" className="content min-w-0" tabIndex={-1}>
          <PageContent activeView={activeView} />
        </main>
        <div id="toast-region" className="toast-region" aria-live="polite" />
      </div>
      <dialog id="progress-dialog">
        <form method="dialog">
          <h2 id="progress-title">Working</h2>
          <p id="progress-message" />
          <progress id="progress-bar" max={100} />
          <button id="progress-close" className="button" type="submit" value="close" disabled>Close</button>
        </form>
      </dialog>
      <dialog id="device-details-dialog" aria-labelledby="device-details-title">
        <div className="section-heading flex items-center justify-between gap-3">
          <h2 id="device-details-title">Device Info</h2>
          <form method="dialog"><button className="button button--small" type="submit">Close</button></form>
        </div>
        <div id="device-details-content" />
      </dialog>
      <dialog id="activity-dialog" aria-labelledby="activity-title">
        <div className="section-heading flex items-center justify-between gap-3">
          <h2 id="activity-title">Activity</h2>
          <div className="flex items-center gap-2">
            <button id="clear-log-button" className="button button--small" type="button">Clear</button>
            <form method="dialog"><button className="button button--small" type="submit">Close</button></form>
          </div>
        </div>
        <ol id="activity-log" className="activity-log" />
      </dialog>
      <dialog id="settings-dialog" aria-labelledby="settings-title">
        <div className="section-heading">
          <h2 id="settings-title">Settings</h2>
          <form method="dialog"><button className="button button--small" type="submit">Close</button></form>
        </div>
        <div className="settings-options">
          <label><input id="auto-reconnect" type="checkbox" disabled /> Automatically reconnect USB and Bluetooth devices</label>
          <label><input id="background-reconnect" type="checkbox" disabled /> Reconnect in the background</label>
          <p>Keep trying when FlipperDock windows are closed. Browser and device availability may limit reconnection.</p>
          <label><input id="auto-mount" type="checkbox" disabled /> Automatically mount storage on ChromeOS</label>
          <p>Mount the preferred storage when a device connects.</p>
        </div>
      </dialog>
    </>
  )
}

export function PopupShell({ view }: { view: "remote" | "console" }): React.JSX.Element {
  const title = view === "remote" ? "Remote control" : "Device console"
  return (
    <div className={`popup h-dvh min-h-screen ${view === "remote" ? "popup-remote" : "popup-console"}`} data-view={view}>
      <header className="topbar popup-toolbar flex items-center gap-4">
        <Brand />
        <ConnectionStatus id="popup-connection" />
        <ConnectionActions popup />
      </header>
      <main className="popup-content flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
        <h1 id="popup-title" className="sr-only">{title}</h1>
        <p id="popup-message" role="status" aria-live="polite" hidden />
        <div id="popup-view" className="min-h-0 min-w-0 flex-1">
          {view === "remote" ? <RemotePanel compact /> : <ConsolePanel compact />}
        </div>
      </main>
    </div>
  )
}

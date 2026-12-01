import type { CatalogApp, CatalogCategory, InstalledApp } from "../../features/catalog"

export function AppsScreen({
  mode,
  connected,
  permission,
  categories,
  apps,
  installed,
  query,
  category,
  sort,
  more,
  busy,
  catalogLoading,
  installedLoading,
  status,
  onModeChange,
  onQueryChange,
  onSortChange,
  onRefresh,
  onLoadMore,
  onUpdateAll,
  onCategoryChange,
  onInstall,
  onOpen,
  onUninstall,
  categoryName,
  hasUpdate
}: {
  mode: "catalog" | "installed"
  connected: boolean
  permission: boolean
  categories: CatalogCategory[]
  apps: CatalogApp[]
  installed: InstalledApp[]
  query: string
  category: string
  sort: string
  more: boolean
  busy: boolean
  catalogLoading: boolean
  installedLoading: boolean
  status: string
  onModeChange: (mode: "catalog" | "installed") => void
  onQueryChange: (query: string) => void
  onSortChange: (sort: string) => void
  onRefresh: () => void
  onLoadMore: () => void
  onUpdateAll: () => void
  onCategoryChange: (category: string) => void
  onInstall: (app: CatalogApp, installed?: InstalledApp) => void
  onOpen: (app: InstalledApp) => void
  onUninstall: (app: InstalledApp) => void
  categoryName: (id?: string) => string
  hasUpdate: (app: InstalledApp) => boolean
}): React.JSX.Element {
  const updates = installed.filter(hasUpdate)
  const filteredInstalled = installed.filter((app) =>
    `${app.name} ${app.path} ${categoryName(app.catalog?.categoryId)}`
      .toLowerCase()
      .includes(query.toLowerCase())
  )

  return (
    <div className="apps-screen">
      <header className="apps-heading flex flex-wrap items-start justify-between gap-4">
        <h1 className="page-title">Apps</h1>
        <div className="apps-tabs flex flex-wrap items-center gap-2" role="group" aria-label="App lists">
          <button type="button" className={`button ${mode === "catalog" ? "button--primary" : ""}`} aria-pressed={mode === "catalog"} onClick={() => onModeChange("catalog")}>All apps</button>
          <button type="button" className={`button ${mode === "installed" ? "button--primary" : ""}`} aria-pressed={mode === "installed"} onClick={() => onModeChange("installed")}>Installed</button>
        </div>
      </header>
      <div className="apps-toolbar flex flex-wrap items-center gap-2">
        <label className="apps-search">
          <span className="sr-only">Search apps</span>
          <input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} />
        </label>
        {mode === "catalog" && (
          <select aria-label="Sort apps" value={sort} onChange={(event) => onSortChange(event.target.value)}>
            <option value="new-updates">New updates</option>
            <option value="new-releases">New releases</option>
            <option value="old-updates">Old updates</option>
            <option value="old-releases">Old releases</option>
          </select>
        )}
        <button type="button" className="button apps-refresh" onClick={onRefresh} disabled={busy || (mode === "installed" && !connected)}>
          {mode === "catalog" && !permission ? "Load catalog" : "Refresh"}
        </button>
        {mode === "installed" && updates.length > 0 && (
          <button type="button" className="button button--primary apps-update-all" onClick={onUpdateAll} disabled={busy || installedLoading}>
            Update all ({updates.length})
          </button>
        )}
      </div>
      {mode === "catalog" && permission && (
        <div className="apps-categories flex flex-wrap gap-2" role="group" aria-label="App categories">
          {[{ id: "", name: "All apps" }, ...categories].map((item, index) => {
            const id = item.id
            const color = "color" in item && item.color && /^[\da-f]{6}$/i.test(item.color)
              ? `#${item.color}`
              : undefined
            return (
              <button
                type="button"
                key={id}
                className="apps-chip motion-list-item"
                aria-pressed={category === id}
                style={{ "--motion-index": Math.min(index, 6), ...(color ? { backgroundColor: color } : {}) } as React.CSSProperties}
                onClick={() => onCategoryChange(id)}
              >
                {item.name}
              </button>
            )
          })}
        </div>
      )}
      <p className="apps-status" role="status" aria-live="polite">{status}</p>
      {mode === "catalog" ? (
        <div className="apps-list apps-grid grid gap-4">
          {apps.map((app, index) => {
            const alreadyInstalled = installed.find((item) => item.id === app.id)
            const actionLabel = alreadyInstalled
              ? hasUpdate(alreadyInstalled) ? "Update" : "Open"
              : "Install"
            return (
              <article className="card apps-card motion-list-item flex min-w-0 flex-col items-start gap-2" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={app.id}>
                {app.screenshots[0] && <img className="apps-screenshot" src={app.screenshots[0]} alt="" loading="lazy" />}
                <h2>{app.name}</h2>
                <p className="apps-meta">{categoryName(app.categoryId)}</p>
                <p>{app.description}</p>
                <button
                  type="button"
                  className={`button ${actionLabel === "Open" ? "apps-open" : "button--primary"}`}
                  disabled={busy || installedLoading || !connected}
                  onClick={() => alreadyInstalled
                    ? hasUpdate(alreadyInstalled) && alreadyInstalled.catalog
                      ? onInstall(alreadyInstalled.catalog, alreadyInstalled)
                      : onOpen(alreadyInstalled)
                    : onInstall(app)}
                >
                  {actionLabel}
                </button>
              </article>
            )
          })}
          {!apps.length && !catalogLoading && permission && <p>No apps found.</p>}
        </div>
      ) : (
        <div className="apps-list apps-installed grid gap-2">
          {filteredInstalled.map((app, index) => {
            const icon = app.icon && /^[A-Za-z0-9+/=]+$/.test(app.icon)
              ? `data:image/png;base64,${app.icon}`
              : app.catalog?.iconUri
            return (
              <article className="card apps-row motion-list-item flex items-center gap-4" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={`${app.id}-${app.path}`}>
                {icon
                  ? <span className="apps-icon"><img className="apps-icon-image" src={icon} alt="" loading="lazy" /></span>
                  : <div className="apps-icon apps-icon-placeholder" aria-hidden="true">◈</div>}
                <div className="apps-row-details min-w-0 flex-1">
                  <h2>{app.name}</h2>
                  <p className="apps-meta">
                    {categoryName(app.catalog?.categoryId)} · {app.installedVersion ? `Version ${app.installedVersion}` : "Version unknown"}
                    {!app.catalog || !app.versionId ? " · Updates unavailable" : ""}
                  </p>
                </div>
                <div className="apps-row-actions flex flex-wrap items-center gap-2">
                  {hasUpdate(app) && <button className="button button--primary" type="button" disabled={busy || installedLoading || !connected} onClick={() => app.catalog && onInstall(app.catalog, app)}>Update</button>}
                  <button className="button apps-open" type="button" disabled={busy || installedLoading || !connected} onClick={() => onOpen(app)}>Open</button>
                  <button className="button apps-delete" type="button" disabled={busy || installedLoading || !connected} onClick={() => onUninstall(app)}>Uninstall</button>
                </div>
              </article>
            )
          })}
          {!filteredInstalled.length && !installedLoading && connected && <p>No installed apps found.</p>}
        </div>
      )}
      {mode === "catalog" && more && (
        <button type="button" className="button apps-more" disabled={catalogLoading} onClick={onLoadMore}>Load more</button>
      )}
    </div>
  )
}

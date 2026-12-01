import { message as i18nText } from "../../shared/i18n"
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
        <h1 className="page-title">{i18nText("ui_apps_aa72552a")}</h1>
        <div className="apps-tabs flex flex-wrap items-center gap-2" role="group" aria-label={i18nText("ui_app_lists_104a6953")}>
          <button type="button" className={`button ${mode === "catalog" ? "button--primary" : ""}`} aria-pressed={mode === "catalog"} onClick={() => onModeChange("catalog")}>{i18nText("ui_all_apps_c2eeb6b3")}</button>
          <button type="button" className={`button ${mode === "installed" ? "button--primary" : ""}`} aria-pressed={mode === "installed"} onClick={() => onModeChange("installed")}>{i18nText("ui_installed_81b50ff0")}</button>
        </div>
      </header>
      <div className="apps-toolbar flex flex-wrap items-center gap-2">
        <label className="apps-search">
          <span className="sr-only">{i18nText("ui_search_apps_0a5e34bb")}</span>
          <input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} />
        </label>
        {mode === "catalog" && (
          <select aria-label={i18nText("ui_sort_apps_0db60650")} value={sort} onChange={(event) => onSortChange(event.target.value)}>
            <option value="new-updates">{i18nText("ui_new_updates_5e33f397")}</option>
            <option value="new-releases">{i18nText("ui_new_releases_139b338d")}</option>
            <option value="old-updates">{i18nText("ui_old_updates_2298b5eb")}</option>
            <option value="old-releases">{i18nText("ui_old_releases_0bf3027d")}</option>
          </select>
        )}
        <button type="button" className="button apps-refresh" onClick={onRefresh} disabled={busy || (mode === "installed" && !connected)}>
          {i18nText(mode === "catalog" && !permission ? "appsLoadCatalog" : "appsRefresh")}
        </button>
        {mode === "installed" && updates.length > 0 && (
          <button type="button" className="button button--primary apps-update-all" onClick={onUpdateAll} disabled={busy || installedLoading}>
            {i18nText("appsUpdateAll", String(updates.length))}
          </button>
        )}
      </div>
      {mode === "catalog" && permission && (
        <div className="apps-categories flex flex-wrap gap-2" role="group" aria-label={i18nText("ui_app_categories_b7c4db28")}>
          {[{ id: "", name: i18nText("appsAll") }, ...categories].map((item, index) => {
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
            const action = alreadyInstalled
              ? hasUpdate(alreadyInstalled) ? "update" : "open"
              : "install"
            const actionLabel = i18nText(action === "update" ? "appsUpdate" : action === "open" ? "appsOpen" : "appsInstall")
            return (
              <article className="card apps-card motion-list-item flex min-w-0 flex-col items-start gap-2" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={app.id}>
                {app.screenshots[0] && <img className="apps-screenshot" src={app.screenshots[0]} alt="" loading="lazy" />}
                <h2>{app.name}</h2>
                <p className="apps-meta">{categoryName(app.categoryId)}</p>
                <p>{app.description}</p>
                <button
                  type="button"
                  className={`button ${action === "open" ? "apps-open" : "button--primary"}`}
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
          {!apps.length && !catalogLoading && permission && <p>{i18nText("ui_no_apps_found_5899ae9d")}</p>}
        </div>
      ) : (
        <div className="apps-list apps-installed grid gap-2">
          {filteredInstalled.map((app, index) => {
            const icon = app.icon && /^[A-Za-z0-9+/=]+$/.test(app.icon)
              ? `data:image/png;base64,${app.icon}`
              : app.catalog?.iconUri
            const version = app.installedVersion
              ? i18nText("appsVersion", app.installedVersion)
              : i18nText("appsVersionUnknown")
            const details = i18nText(!app.catalog || !app.versionId
              ? "appsInstalledDetailsUnavailable" : "appsInstalledDetails", [categoryName(app.catalog?.categoryId), version])
            return (
              <article className="card apps-row motion-list-item flex items-center gap-4" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={`${app.id}-${app.path}`}>
                {icon
                  ? <span className="apps-icon"><img className="apps-icon-image" src={icon} alt="" loading="lazy" /></span>
                  : <div className="apps-icon apps-icon-placeholder" aria-hidden="true">◈</div>}
                <div className="apps-row-details min-w-0 flex-1">
                  <h2>{app.name}</h2>
                  <p className="apps-meta">
                    {details}
                  </p>
                </div>
                <div className="apps-row-actions flex flex-wrap items-center gap-2">
                  {hasUpdate(app) && <button className="button button--primary" type="button" disabled={busy || installedLoading || !connected} onClick={() => app.catalog && onInstall(app.catalog, app)}>{i18nText("ui_update_05dc5e03")}</button>}
                  <button className="button apps-open" type="button" disabled={busy || installedLoading || !connected} onClick={() => onOpen(app)}>{i18nText("ui_open_0c2734f4")}</button>
                  <button className="button apps-delete" type="button" disabled={busy || installedLoading || !connected} onClick={() => onUninstall(app)}>{i18nText("ui_uninstall_a43bbf6e")}</button>
                </div>
              </article>
            )
          })}
          {!filteredInstalled.length && !installedLoading && connected && <p>{i18nText("ui_no_installed_apps_found_d099cd5e")}</p>}
        </div>
      )}
      {mode === "catalog" && more && (
        <button type="button" className="button apps-more" disabled={catalogLoading} onClick={onLoadMore}>{i18nText("ui_load_more_d9149eed")}</button>
      )}
    </div>
  )
}

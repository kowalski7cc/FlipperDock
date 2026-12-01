import { createRoot, type Root } from "react-dom/client"
import {
  CATALOG_ORIGIN, PAGE_SIZE, getCatalogApps, getCategories, getInstalledApps,
  getInstalledCatalogApps, getInstalledVersionNames, hasUpdate, installCatalogApp,
  uninstallApp, updateAppsSequentially, type CatalogApp, type CatalogCategory, type InstalledApp
} from "../features/catalog"
import { errorMessage } from "../shared/errors"
import type { ConnectionState, DeviceInfo } from "../shared/types"
import type { FlipperBridge } from "./bridge"
import { AppsScreen } from "./components/apps-screen"

export class AppsView {
  private connection: ConnectionState = { status: "disconnected" }
  private visible = false
  private revision = 0
  private installedRevision = 0
  private catalogRevision = 0
  private mode: "catalog" | "installed" = "catalog"
  private permission = false
  private categories: CatalogCategory[] = []
  private apps: CatalogApp[] = []
  private installed: InstalledApp[] = []
  private query = ""
  private category = ""
  private sort = "new-updates"
  private more = false
  private busy = false
  private catalogLoading = false
  private installedLoading = false
  private catalogError = ""
  private installedError = ""
  private status = ""
  private searchTimer?: ReturnType<typeof setTimeout>
  private readonly reactRoot: Root

  constructor(
    private readonly bridge: FlipperBridge,
    private readonly root: HTMLElement,
    private readonly notify: (message: string, error?: boolean) => void,
    private readonly openRemote: () => void,
    private readonly loadingToast: (message: string) => { update(message: string): void; close(): void }
  ) {
    this.reactRoot = createRoot(root)
    this.render()
  }

  async show(): Promise<void> {
    this.visible = true
    try {
      this.permission = await chrome.permissions.contains({ origins: [CATALOG_ORIGIN] })
      if (!this.visible) return
      if (this.permission && !this.apps.length) void this.loadCatalog()
      if (this.connection.status === "connected") void this.refreshInstalled()
      this.render()
    } catch (error) {
      this.catalogError = `Unable to check catalog permission: ${errorMessage(error)}`
      this.render()
    }
  }

  hide(): void {
    this.visible = false
  }

  connectionChanged(state: ConnectionState): void {
    this.connection = state
    this.revision++
    this.installedRevision++
    this.installed = []
    this.installedError = ""
    this.installedLoading = false
    this.catalogRevision++
    this.apps = []
    this.more = false
    this.catalogLoading = false
    if (this.visible && state.status === "connected") {
      void this.refreshInstalled()
      if (this.permission) void this.loadCatalog()
    } else if (this.visible && this.permission) {
      void this.loadCatalog()
    }
    this.render()
  }

  private async enableCatalog(): Promise<void> {
    try {
      await this.bridge.requireHostPermission(CATALOG_ORIGIN)
      this.permission = true
      await this.loadCatalog()
      if (this.connection.status === "connected") await this.refreshInstalled()
    } catch (error) {
      this.catalogError = errorMessage(error)
      this.render()
    }
  }

  private async loadCatalog(append = false): Promise<void> {
    if (!this.permission) return
    const revision = ++this.catalogRevision
    this.catalogLoading = true
    this.catalogError = ""
    if (!append) {
      this.apps = []
      this.more = false
    }
    this.render()
    try {
      const [categories, apps] = await Promise.all([
        this.categories.length ? Promise.resolve(this.categories) : getCategories(),
        getCatalogApps({
          query: this.query, categoryId: this.category, sort: this.sort,
          offset: append ? this.apps.length : 0,
          device: this.connection.status === "connected" ? this.connection.device : undefined
        })
      ])
      if (revision !== this.catalogRevision) return
      this.categories = categories
      this.apps = append ? [...this.apps, ...apps] : apps
      this.more = apps.length === PAGE_SIZE
    } catch (error) {
      if (revision !== this.catalogRevision) return
      this.catalogError = errorMessage(error)
    } finally {
      if (revision === this.catalogRevision) {
        this.catalogLoading = false
        this.render()
      }
    }
  }

  private async refreshInstalled(): Promise<void> {
    const device = this.connection.device
    if (this.connection.status !== "connected" || !device) {
      this.render()
      return
    }
    const revision = this.revision
    const request = ++this.installedRevision
    this.installedLoading = true
    this.installedError = ""
    this.render()
    const toast = this.loadingToast("Loading installed apps…")
    try {
      const installed = await this.bridge.withDeviceActivity(() => getInstalledApps(this.bridge, (done, total) => {
        toast.update(`Loading installed apps… ${done} / ${total}`)
      }))
      toast.update("Checking for updates…")
      if (revision !== this.revision || request !== this.installedRevision) return
      this.installed = installed
      if (this.permission && installed.some((app) => app.id)) {
        try {
          const [catalog, versions] = await Promise.all([
            getInstalledCatalogApps(installed, device),
            getInstalledVersionNames(installed)
          ])
          if (revision !== this.revision || request !== this.installedRevision) return
          for (const app of installed) {
            app.catalog = catalog.find((item) => item.id === app.id)
            if (app.versionId) app.installedVersion = versions.get(app.versionId)
          }
        } catch (error) {
          if (revision !== this.revision || request !== this.installedRevision) return
          this.installedError = `Update check unavailable: ${errorMessage(error)}`
        }
      }
    } catch (error) {
      if (revision !== this.revision || request !== this.installedRevision) return
      this.installed = []
      this.installedError = `Unable to read installed apps: ${errorMessage(error)}`
    } finally {
      toast.close()
      if (revision === this.revision && request === this.installedRevision) {
        this.installedLoading = false
        this.render()
      }
    }
  }

  private device(): DeviceInfo {
    if (this.connection.status !== "connected" || !this.connection.device) throw new Error("Connect a Flipper Zero first")
    return this.connection.device
  }

  private guardedBridge(revision: number): Pick<FlipperBridge, "call"> {
    return {
      call: <T,>(method: string, params?: Record<string, unknown>) => {
        if (revision !== this.revision || this.connection.status !== "connected") {
          throw new Error("Device connection changed")
        }
        return this.bridge.call<T>(method, params)
      }
    }
  }

  private async run(label: string, action: (bridge: Pick<FlipperBridge, "call">) => Promise<void>): Promise<void> {
    if (this.busy) return
    this.busy = true
    const guarded = this.guardedBridge(this.revision)
    this.status = label
    this.render()
    try {
      await this.bridge.withDeviceActivity(() => action(guarded))
      this.status = `${label} complete`
      this.notify(this.status)
    } catch (error) {
      this.status = `${label} failed: ${errorMessage(error)}`
      this.notify(this.status, true)
    } finally {
      this.busy = false
      if (this.visible) await this.refreshInstalled()
      else this.installed = []
      this.render()
    }
  }

  private async install(app: CatalogApp, installed?: InstalledApp): Promise<void> {
    await this.run(`${installed ? "Updating" : "Installing"} ${app.name}`, async (bridge) => {
      const device = this.device()
      const category = this.categories.find((entry) => entry.id === app.categoryId)
      if (!category) throw new Error("App category is unavailable")
      await installCatalogApp(bridge, app, category, device, installed)
    })
  }

  private async updateAll(): Promise<void> {
    if (this.busy) return
    const apps = this.installed.filter(hasUpdate)
    if (!apps.length) return
    this.busy = true
    const revision = this.revision
    const failures: string[] = []
    let updated = 0
    this.render()
    try {
      const device = this.device()
      const bridge = this.guardedBridge(revision)
      await this.bridge.withDeviceActivity(async () => {
        const result = await updateAppsSequentially(
          apps,
          async (app) => {
            const catalog = app.catalog!
            const category = this.categories.find((entry) => entry.id === catalog.categoryId)
            if (!category) throw new Error("App category is unavailable")
            await installCatalogApp(bridge, catalog, category, device, app)
          },
          (app, index) => {
            this.status = `Updating ${index + 1} of ${apps.length}: ${app.name}`
            this.render()
          },
          () => revision === this.revision
        )
        updated = result.updated
        failures.push(...result.failures)
      })
    } catch (error) {
      failures.push(errorMessage(error))
    } finally {
      this.busy = false
      this.status = `Updated ${updated} of ${apps.length} apps${failures.length ? `. Failed: ${failures.join("; ")}` : "."}`
      this.notify(this.status, failures.length > 0)
      if (this.visible) await this.refreshInstalled()
      else this.installed = []
      this.render()
    }
  }

  private categoryName(id?: string): string {
    return this.categories.find((category) => category.id === id)?.name ?? "Unknown category"
  }

  private render(): void {
    const viewStatus = this.mode === "catalog"
      ? this.catalogError || (this.catalogLoading ? "Loading catalog…" : !this.permission ? "Load the official catalog to browse apps." : "")
      : this.connection.status !== "connected" ? "Connect a Flipper Zero to view installed apps."
        : this.installedError || (this.installedLoading ? "Loading installed apps…" : !this.permission ? "Load the catalog to check for updates." : "")
    this.reactRoot.render(
      <AppsScreen
        mode={this.mode}
        connected={this.connection.status === "connected"}
        permission={this.permission}
        categories={this.categories}
        apps={this.apps}
        installed={this.installed}
        query={this.query}
        category={this.category}
        sort={this.sort}
        more={this.more}
        busy={this.busy}
        catalogLoading={this.catalogLoading}
        installedLoading={this.installedLoading}
        status={[this.status, viewStatus].filter(Boolean).join(" ")}
        onModeChange={(mode) => {
          this.mode = mode
          this.status = ""
          this.render()
          if (mode === "installed" && this.connection.status === "connected") void this.refreshInstalled()
        }}
        onQueryChange={(query) => {
          this.query = query.trim()
          this.render()
          clearTimeout(this.searchTimer)
          if (this.mode === "catalog" && this.permission) {
            this.searchTimer = setTimeout(() => void this.loadCatalog(), 300)
          }
        }}
        onSortChange={(sort) => {
          this.sort = sort
          if (this.permission) void this.loadCatalog()
          else this.render()
        }}
        onRefresh={() => {
          if (this.mode === "installed") void this.refreshInstalled()
          else if (this.permission) void this.loadCatalog()
          else void this.enableCatalog()
        }}
        onLoadMore={() => void this.loadCatalog(true)}
        onUpdateAll={() => void this.updateAll()}
        onCategoryChange={(category) => {
          this.category = category
          void this.loadCatalog()
        }}
        onInstall={(app, installed) => void this.install(app, installed)}
        onOpen={(app) => void this.open(app)}
        onUninstall={(app) => {
          if (window.confirm(`Uninstall ${app.name}? App data will be kept.`)) {
            void this.run(`Uninstalling ${app.name}`, (bridge) => uninstallApp(bridge, app))
          }
        }}
        categoryName={(id) => this.categoryName(id)}
        hasUpdate={hasUpdate}
      />
    )
  }

  private async open(app: InstalledApp): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.render()
    try {
      this.device()
      const bridge = this.guardedBridge(this.revision)
      await this.bridge.withDeviceActivity(() => bridge.call("app.start", { name: app.path }))
      this.openRemote()
    } catch (error) {
      this.status = `Unable to open ${app.name}: ${errorMessage(error)}`
      this.notify(this.status, true)
    } finally {
      this.busy = false
      this.render()
    }
  }
}

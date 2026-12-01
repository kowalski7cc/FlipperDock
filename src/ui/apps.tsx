import { createRoot, type Root } from "react-dom/client"
import {
  CATALOG_ORIGIN, PAGE_SIZE, getCatalogApps, getCategories, getInstalledApps,
  getInstalledCatalogApps, getInstalledVersionNames, hasUpdate, installCatalogApp,
  uninstallApp, updateAppsSequentially, type CatalogApp, type CatalogCategory, type InstalledApp
} from "../features/catalog"
import { errorMessage } from "../shared/errors"
import { message } from "../shared/i18n"
import type { ConnectionState, DeviceInfo } from "../shared/types"
import type { FlipperBridge } from "./bridge"
import { AppsScreen } from "./components/apps-screen"
import { RequestCache } from "./request-cache"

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
  private installedLoaded = false
  private installedRequest?: Promise<void>
  private readonly catalogPages = new RequestCache<CatalogApp[]>()
  private readonly catalogCategories = new RequestCache<CatalogCategory[]>()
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
  private readonly reactRoot: Pick<Root, "render">

  constructor(
    private readonly bridge: FlipperBridge,
    private readonly root: HTMLElement,
    private readonly notify: (message: string, error?: boolean) => void,
    private readonly openRemote: () => void,
    private readonly loadingToast: (message: string) => { update(message: string): void; close(): void },
    rootFactory: (root: HTMLElement) => Pick<Root, "render"> = createRoot
  ) {
    this.reactRoot = rootFactory(root)
    this.render()
  }

  async show(): Promise<void> {
    this.visible = true
    try {
      const hadPermission = this.permission
      this.permission = await chrome.permissions.contains({ origins: [CATALOG_ORIGIN] })
      if (!this.visible) return
      if (this.permission && !this.apps.length) void this.loadCatalog()
      if (this.connection.status === "connected") void this.loadInstalled()
      if (!hadPermission && this.permission && this.installedLoaded) {
        void this.enrichInstalled(this.revision, this.installedRevision)
      }
      this.render()
    } catch (error) {
      this.catalogError = message("appsPermissionCheckFailed", errorMessage(error))
      this.render()
    }
  }

  hide(): void {
    this.visible = false
  }

  connectionChanged(state: ConnectionState): void {
    const previous = this.connection
    this.connection = state
    const boundary = (previous.status === "connected") !== (state.status === "connected") ||
      (previous.status === "connected" && state.status === "connected" &&
        (previous.device?.name !== state.device?.name ||
          previous.transport !== state.transport ||
          previous.device?.firmware?.target !== state.device?.firmware?.target ||
          previous.device?.firmware?.api !== state.device?.firmware?.api))
    if (!boundary) {
      this.render()
      return
    }
    this.revision++
    this.installedRevision++
    this.installed = []
    this.installedLoaded = false
    this.installedRequest = undefined
    this.installedError = ""
    this.installedLoading = false
    this.catalogRevision++
    this.catalogPages.clear()
    this.catalogCategories.clear()
    this.categories = []
    this.apps = []
    this.more = false
    this.catalogLoading = false
    if (this.visible && state.status === "connected") {
      void this.loadInstalled()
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
      if (this.connection.status === "connected") {
        if (this.installedLoaded) await this.enrichInstalled(this.revision, this.installedRevision)
        else await this.loadInstalled()
      }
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
      const options = {
        query: this.query, categoryId: this.category, sort: this.sort,
        offset: append ? this.apps.length : 0,
        device: this.connection.status === "connected" ? this.connection.device : undefined
      }
      const key = JSON.stringify([
        options.query, options.categoryId, options.sort, options.offset,
        options.device?.firmware?.target, options.device?.firmware?.api
      ])
      const [categories, apps] = await Promise.all([
        this.catalogCategories.get("categories", getCategories),
        this.catalogPages.get(key, () => getCatalogApps(options))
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

  private loadInstalled(force = false): Promise<void> {
    if (this.installedRequest) return this.installedRequest
    if (this.installedLoaded && !force) return Promise.resolve()
    const request = this.refreshInstalled()
    this.installedRequest = request
    void request.finally(() => {
      if (this.installedRequest === request) this.installedRequest = undefined
    })
    return request
  }

  private async enrichInstalled(revision: number, request: number): Promise<void> {
    const device = this.connection.device
    if (!this.permission || !device || !this.installed.some((app) => app.id)) return
    const installed = this.installed
    try {
      const [catalog, versions] = await Promise.all([
        getInstalledCatalogApps(installed, device),
        getInstalledVersionNames(installed)
      ])
      if (revision !== this.revision || request !== this.installedRevision) return
      for (const app of installed) {
        app.catalog = catalog.find((item) => item.id === app.id)
        app.installedVersion = app.versionId ? versions.get(app.versionId) : undefined
      }
    } catch (error) {
      if (revision !== this.revision || request !== this.installedRevision) return
      this.installedError = message("appsUpdateCheckUnavailable", errorMessage(error))
    }
    this.render()
  }

  private async refreshInstalled(): Promise<void> {
    if (this.connection.status !== "connected" || !this.connection.device) return
    const revision = this.revision
    const request = ++this.installedRevision
    this.installedLoading = true
    this.installedError = ""
    this.render()
    const toast = this.loadingToast(message("appsLoadingInstalled"))
    try {
      const installed = await this.bridge.withDeviceActivity(() => getInstalledApps(this.guardedBridge(revision), (done, total) => {
        toast.update(message("appsLoadingInstalledProgress", [String(done), String(total)]))
      }))
      toast.update(message("firmwareChecking"))
      if (revision !== this.revision || request !== this.installedRevision) return
      this.installed = installed
      this.installedLoaded = true
      await this.enrichInstalled(revision, request)
    } catch (error) {
      if (revision !== this.revision || request !== this.installedRevision) return
      this.installedError = message("appsReadInstalledFailed", errorMessage(error))
    } finally {
      toast.close()
      if (revision === this.revision && request === this.installedRevision) {
        this.installedLoading = false
        this.render()
      }
    }
  }

  private device(): DeviceInfo {
    if (this.connection.status !== "connected" || !this.connection.device) throw new Error(message("connectFlipperFirst"))
    return this.connection.device
  }

  private guardedBridge(revision: number): Pick<FlipperBridge, "call"> {
    return {
      call: <T,>(method: string, params?: Record<string, unknown>) => {
        if (revision !== this.revision || this.connection.status !== "connected") {
          throw new Error(message("appsDeviceChanged"))
        }
        return this.bridge.call<T>(method, params)
      }
    }
  }

  private replaceInstalled(app: InstalledApp): void {
    this.installed = [...this.installed.filter((item) => item.path !== app.path), app]
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  private async run<T>(
    operation: "install" | "update" | "uninstall",
    name: string,
    action: (bridge: Pick<FlipperBridge, "call">) => Promise<T>,
    apply: (result: T) => void
  ): Promise<void> {
    if (this.busy) return
    this.busy = true
    const revision = this.revision
    this.installedRevision++
    const guarded = this.guardedBridge(revision)
    const labels = {
      install: ["appsInstalling", "appsInstallComplete", "appsInstallCompleteRefresh", "appsInstallFailed"],
      update: ["appsUpdating", "appsUpdateComplete", "appsUpdateCompleteRefresh", "appsUpdateFailed"],
      uninstall: ["appsUninstalling", "appsUninstallComplete", "appsUninstallCompleteRefresh", "appsUninstallFailed"]
    } as const
    const selected = labels[operation]
    this.status = message(selected[0], name)
    this.render()
    try {
      const result = await this.bridge.withDeviceActivity(() => action(guarded))
      if (revision !== this.revision) throw new Error(message("appsDeviceChanged"))
      apply(result)
      this.status = message(selected[this.installedLoaded ? 1 : 2], name)
      if (!this.installedLoaded) {
        this.installedError = message("appsRefreshReconcile")
      }
      this.notify(this.status)
    } catch (error) {
      this.status = message(selected[3], [name, errorMessage(error)])
      if (revision === this.revision) this.installedError = message("appsMayHaveChanged")
      this.notify(this.status, true)
    } finally {
      this.busy = false
      this.render()
    }
  }

  private async install(app: CatalogApp, installed?: InstalledApp): Promise<void> {
    await this.run(installed ? "update" : "install", app.name, async (bridge) => {
      const device = this.device()
      const category = this.categories.find((entry) => entry.id === app.categoryId)
      if (!category) throw new Error(message("appsCategoryUnavailable"))
      return installCatalogApp(bridge, app, category, device, installed)
    }, (result) => this.replaceInstalled(result))
  }

  private async updateAll(): Promise<void> {
    if (this.busy) return
    const apps = this.installed.filter(hasUpdate)
    if (!apps.length) return
    this.busy = true
    const revision = this.revision
    this.installedRevision++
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
            if (!category) throw new Error(message("appsCategoryUnavailable"))
            const installed = await installCatalogApp(bridge, catalog, category, device, app)
            if (revision !== this.revision) throw new Error(message("appsDeviceChanged"))
            this.replaceInstalled(installed)
          },
          (app, index) => {
            this.status = message("appsUpdatingProgress", [String(index + 1), String(apps.length), app.name])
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
      this.status = message(
        failures.length ? (apps.length === 1 ? "appsUpdatedOneFailures" : "appsUpdatedManyFailures")
          : (apps.length === 1 ? "appsUpdatedOne" : "appsUpdatedMany"),
        failures.length ? [String(updated), String(apps.length), failures.join("; ")] : [String(updated), String(apps.length)]
      )
      if (failures.length && revision === this.revision) {
        this.installedError = message("appsMayHaveChanged")
      }
      this.notify(this.status, failures.length > 0)
      this.render()
    }
  }

  private categoryName(id?: string): string {
    return this.categories.find((category) => category.id === id)?.name ?? message("appsUnknownCategory")
  }

  private render(): void {
    const viewStatus = this.mode === "catalog"
      ? this.catalogError || (this.catalogLoading ? message("appsLoadingCatalog") : !this.permission ? message("appsLoadCatalogPrompt") : "")
      : this.connection.status !== "connected" ? message("appsConnectToView")
        : this.installedError || (this.installedLoading ? message("appsLoadingInstalled") : !this.permission ? message("appsLoadForUpdates") : "")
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
          if (mode === "installed" && this.connection.status === "connected") void this.loadInstalled()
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
          if (this.mode === "installed") void this.loadInstalled(true)
          else if (this.permission) {
            this.catalogPages.clear()
            this.catalogCategories.clear()
            void this.loadCatalog()
          }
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
          if (window.confirm(message("appsConfirmUninstall", app.name))) {
            void this.run("uninstall", app.name, (bridge) => uninstallApp(bridge, app), () => {
              this.installed = this.installed.filter((item) => item.path !== app.path)
            })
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
      this.status = message("appsOpenFailed", [app.name, errorMessage(error)])
      this.notify(this.status, true)
    } finally {
      this.busy = false
      this.render()
    }
  }
}

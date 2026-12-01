import {
  CATALOG_ORIGIN, PAGE_SIZE, getCatalogApps, getCategories, getInstalledApps,
  getInstalledCatalogApps, getInstalledVersionNames, hasUpdate, installCatalogApp,
  uninstallApp, updateAppsSequentially, type CatalogApp, type CatalogCategory, type InstalledApp
} from "../features/catalog"
import { errorMessage } from "../shared/errors"
import type { ConnectionState, DeviceInfo } from "../shared/types"
import type { FlipperBridge } from "./bridge"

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

  constructor(
    private readonly bridge: FlipperBridge,
    private readonly root: HTMLElement,
    private readonly notify: (message: string, error?: boolean) => void,
    private readonly openRemote: () => void,
    private readonly loadingToast: (message: string) => { update(message: string): void; close(): void }
  ) {
    root.innerHTML = `
      <div class="apps-heading">
        <div><p class="eyebrow">Flipper Application Catalog</p><h1>Apps</h1></div>
        <div class="apps-tabs" role="group" aria-label="App lists">
          <button type="button" class="button" data-tab="catalog">All apps</button>
          <button type="button" class="button" data-tab="installed">Installed</button>
        </div>
      </div>
      <div class="apps-toolbar">
        <label class="apps-search"><span class="sr-only">Search apps</span><input type="search" placeholder="Search apps"></label>
        <select aria-label="Sort apps">
          <option value="new-updates">New updates</option><option value="new-releases">New releases</option>
          <option value="old-updates">Old updates</option><option value="old-releases">Old releases</option>
        </select>
        <button type="button" class="button apps-refresh">Refresh</button>
        <button type="button" class="button button--primary apps-update-all" hidden>Update all</button>
      </div>
      <div class="apps-categories" aria-label="App categories"></div>
      <p class="apps-status" role="status" aria-live="polite"></p>
      <div class="apps-list"></div>
      <button type="button" class="button apps-more" hidden>Load more</button>`
    root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((tab) => tab.addEventListener("click", () => {
      this.mode = tab.dataset.tab === "installed" ? "installed" : "catalog"
      this.status = ""
      this.render()
      if (this.mode === "installed" && this.connection.status === "connected") void this.refreshInstalled()
    }))
    const search = root.querySelector<HTMLInputElement>("input")!
    search.addEventListener("input", () => {
      this.query = search.value.trim()
      clearTimeout(this.searchTimer)
      if (this.mode === "catalog" && this.permission) {
        this.searchTimer = setTimeout(() => void this.loadCatalog(), 300)
      } else this.render()
    })
    root.querySelector<HTMLSelectElement>("select")!.addEventListener("change", (event) => {
      this.sort = (event.target as HTMLSelectElement).value
      if (this.permission) void this.loadCatalog()
    })
    root.querySelector<HTMLButtonElement>(".apps-refresh")!.addEventListener("click", () => {
      if (this.mode === "installed") void this.refreshInstalled()
      else if (this.permission) void this.loadCatalog()
      else void this.enableCatalog()
    })
    root.querySelector<HTMLButtonElement>(".apps-more")!.addEventListener("click", () => void this.loadCatalog(true))
    root.querySelector<HTMLButtonElement>(".apps-update-all")!.addEventListener("click", () => void this.updateAll())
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
      call: <T>(method: string, params?: Record<string, unknown>) => {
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

  private action(label: string, handler: () => void, className = ""): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `button ${className}`
    button.textContent = label
    button.disabled = this.busy || this.installedLoading || this.connection.status !== "connected"
    button.addEventListener("click", handler)
    return button
  }

  private image(uri: string, className: string): HTMLImageElement {
    const image = document.createElement("img")
    image.className = className
    image.src = uri
    image.alt = ""
    image.loading = "lazy"
    return image
  }

  private categoryName(id?: string): string {
    return this.categories.find((category) => category.id === id)?.name ?? "Unknown category"
  }

  private render(): void {
    this.root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((tab) => {
      const selected = tab.dataset.tab === this.mode
      tab.classList.toggle("button--primary", selected)
      tab.setAttribute("aria-pressed", String(selected))
    })
    const refresh = this.root.querySelector<HTMLButtonElement>(".apps-refresh")!
    refresh.textContent = this.mode === "catalog" && !this.permission ? "Load catalog" : "Refresh"
    refresh.disabled = this.busy || (this.mode === "installed" && this.connection.status !== "connected")
    const sort = this.root.querySelector<HTMLSelectElement>("select")!
    sort.hidden = this.mode !== "catalog"
    const updateAll = this.root.querySelector<HTMLButtonElement>(".apps-update-all")!
    const count = this.installed.filter(hasUpdate).length
    updateAll.hidden = this.mode !== "installed" || !count
    updateAll.disabled = this.busy || this.installedLoading
    updateAll.textContent = `Update all (${count})`
    const categories = this.root.querySelector<HTMLElement>(".apps-categories")!
    categories.hidden = this.mode !== "catalog"
    categories.replaceChildren()
    if (this.mode === "catalog" && this.permission) {
      for (const category of [{ id: "", name: "All apps" }, ...this.categories]) {
        const chip = document.createElement("button")
        chip.type = "button"
        chip.className = "apps-chip"
        chip.textContent = category.name
        chip.setAttribute("aria-pressed", String(this.category === category.id))
        if ("color" in category && category.color) chip.style.backgroundColor = `#${category.color}`
        chip.addEventListener("click", () => {
          this.category = category.id
          void this.loadCatalog()
        })
        categories.append(chip)
      }
    }
    const status = this.root.querySelector<HTMLElement>(".apps-status")!
    const viewStatus = this.mode === "catalog"
      ? this.catalogError || (this.catalogLoading ? "Loading catalog…" : !this.permission ? "Load the official catalog to browse apps." : "")
      : this.connection.status !== "connected" ? "Connect a Flipper Zero to view installed apps."
        : this.installedError || (this.installedLoading ? "Loading installed apps…" : !this.permission ? "Load the catalog to check for updates." : "")
    status.textContent = [this.status, viewStatus].filter(Boolean).join(" ")
    const list = this.root.querySelector<HTMLElement>(".apps-list")!
    list.replaceChildren()
    list.className = `apps-list ${this.mode === "catalog" ? "apps-grid" : "apps-installed"}`
    if (this.mode === "catalog") {
      for (const app of this.apps) list.append(this.catalogCard(app))
      if (!this.apps.length && !this.catalogLoading && this.permission && !this.catalogError) list.textContent = "No apps found."
    } else {
      const apps = this.installed.filter((app) => `${app.name} ${app.path} ${this.categoryName(app.catalog?.categoryId)}`.toLowerCase().includes(this.query.toLowerCase()))
      for (const app of apps) list.append(this.installedRow(app))
      if (!apps.length && !this.installedLoading && this.connection.status === "connected" && !this.installedError) list.textContent = "No installed apps found."
    }
    const more = this.root.querySelector<HTMLButtonElement>(".apps-more")!
    more.hidden = this.mode !== "catalog" || !this.more
    more.disabled = this.catalogLoading
  }

  private catalogCard(app: CatalogApp): HTMLElement {
    const card = document.createElement("article")
    card.className = "card apps-card"
    if (app.screenshots[0]) card.append(this.image(app.screenshots[0], "apps-screenshot"))
    const heading = document.createElement("h2")
    heading.textContent = app.name
    const meta = document.createElement("p")
    meta.className = "apps-meta"
    meta.textContent = this.categoryName(app.categoryId)
    const description = document.createElement("p")
    description.textContent = app.description
    const installed = this.installed.find((entry) => entry.id === app.id)
    const action = installed
      ? hasUpdate(installed) ? this.action("Update", () => void this.install(installed.catalog!, installed), "button--primary")
        : this.action("Open", () => void this.open(installed), "apps-open")
      : this.action("Install", () => void this.install(app), "button--primary")
    card.append(heading, meta, description, action)
    return card
  }

  private installedRow(app: InstalledApp): HTMLElement {
    const row = document.createElement("article")
    row.className = "card apps-row"
    const icon = app.icon && /^[A-Za-z0-9+/=]+$/.test(app.icon) ? `data:image/png;base64,${app.icon}` : app.catalog?.iconUri
    if (icon) row.append(this.image(icon, "apps-icon"))
    else {
      const placeholder = document.createElement("div")
      placeholder.className = "apps-icon apps-icon-placeholder"
      placeholder.textContent = "◈"
      row.append(placeholder)
    }
    const details = document.createElement("div")
    details.className = "apps-row-details"
    const name = document.createElement("h2")
    name.textContent = app.name
    const meta = document.createElement("p")
    meta.className = "apps-meta"
    meta.textContent = `${this.categoryName(app.catalog?.categoryId)} · ${app.installedVersion ? `Version ${app.installedVersion}` : "Version unknown"}${!app.catalog || !app.versionId ? " · Updates unavailable" : ""}`
    details.append(name, meta)
    const actions = document.createElement("div")
    actions.className = "apps-row-actions"
    if (hasUpdate(app)) actions.append(this.action("Update", () => void this.install(app.catalog!, app), "button--primary"))
    actions.append(this.action("Open", () => void this.open(app), "apps-open"))
    const remove = this.action("Uninstall", () => {
      if (window.confirm(`Uninstall ${app.name}? App data will be kept.`)) {
        void this.run(`Uninstalling ${app.name}`, (bridge) => uninstallApp(bridge, app))
      }
    }, "apps-delete")
    actions.append(remove)
    row.append(details, actions)
    return row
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

import { errorMessage } from "./shared/errors"
import { withDeviceActivity } from "./shared/device-activity"
import type { FlipperFile } from "./shared/types"
import {
  cacheBytes,
  deleteCachedFile,
  getCachedFile
} from "./data/cache"

type Invoke = (method: string, params?: Record<string, unknown>) => Promise<unknown>

interface MountRecord {
  id: string
  root: "/ext" | "/int"
  displayName: string
}

interface OpenFile {
  path: string
  mode: "READ" | "WRITE"
  data?: Uint8Array
  dirty?: boolean
}

const MOUNTS_KEY = "flipperdock.mounts"
const OPEN_FILES_KEY = "flipperdock.openFiles"

export class FlipperProvider {
  private readonly mounts = new Map<string, MountRecord>()
  private readonly openFiles = new Map<number, OpenFile>()
  private readonly available = Boolean(chrome.fileSystemProvider)

  constructor(private readonly invoke: Invoke) {
    if (!this.available) return
    chrome.fileSystemProvider.onGetMetadataRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, () => this.metadata(options))
    )
    chrome.fileSystemProvider.onReadDirectoryRequested.addListener(
      (options, success, error) =>
        void this.handle(
          options,
          (entries) => success(entries as chrome.fileSystemProvider.EntryMetadata[], false),
          error,
          () => this.readDirectory(options)
        )
    )
    chrome.fileSystemProvider.onOpenFileRequested.addListener(
      (options, success, error) =>
        void this.handle(options, () => success(), error, () =>
          this.withActivity(() => this.openFile(options))
        )
    )
    chrome.fileSystemProvider.onCloseFileRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, () => this.closeFile(options))
    )
    chrome.fileSystemProvider.onReadFileRequested.addListener(
      (options, success, error) =>
        void this.handle(
          options,
          (data) => success(data as ArrayBuffer, false),
          error,
          () => this.readFile(options)
        )
    )
    chrome.fileSystemProvider.onWriteFileRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, () => this.writeFile(options))
    )
    chrome.fileSystemProvider.onCreateFileRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, async () => {
          await this.command(options.fileSystemId, "storage.write", {
            path: this.remotePath(options.fileSystemId, options.filePath),
            data: []
          })
        })
    )
    chrome.fileSystemProvider.onCreateDirectoryRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, async () => {
          await this.withActivity(() =>
            this.createDirectory(options.fileSystemId, options.directoryPath, options.recursive)
          )
        })
    )
    chrome.fileSystemProvider.onDeleteEntryRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, async () => {
          await this.command(options.fileSystemId, "storage.delete", {
            path: this.remotePath(options.fileSystemId, options.entryPath),
            recursive: options.recursive
          })
        })
    )
    chrome.fileSystemProvider.onMoveEntryRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, async () => {
          await this.command(options.fileSystemId, "storage.rename", {
            oldPath: this.remotePath(options.fileSystemId, options.sourcePath),
            newPath: this.remotePath(options.fileSystemId, options.targetPath)
          })
        })
    )
    chrome.fileSystemProvider.onCopyEntryRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, () =>
          this.withActivity(() => this.copyEntry(options))
        )
    )
    chrome.fileSystemProvider.onTruncateRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, () => this.withActivity(async () => {
          const path = this.remotePath(options.fileSystemId, options.filePath)
          const data = Uint8Array.from(
            (await this.command(options.fileSystemId, "storage.read", { path })) as number[]
          )
          const resized = new Uint8Array(options.length)
          resized.set(data.slice(0, options.length))
          await this.command(options.fileSystemId, "storage.write", {
            path,
            data: Array.from(resized)
          })
        }))
    )
    chrome.fileSystemProvider.onUnmountRequested.addListener(
      (options, success, error) =>
        void this.handle(options, success, error, () => this.unmount(options.fileSystemId))
    )
    chrome.fileSystemProvider.onConfigureRequested.addListener((_options, success) => {
      void chrome.tabs.create({ url: chrome.runtime.getURL("app.html") })
      success()
    })
    chrome.fileSystemProvider.onMountRequested.addListener((success, error) => {
      void chrome.tabs.create({ url: chrome.runtime.getURL("app.html") })
        .then(() => success(), () => error("FAILED"))
    })
  }

  async restore(): Promise<void> {
    if (!this.available) return
    const stored = await chrome.storage.local.get([MOUNTS_KEY, OPEN_FILES_KEY])
    const mounts = (stored[MOUNTS_KEY] ?? []) as MountRecord[]
    const state = (await this.invoke("connection.state").catch(() => undefined)) as
      | { status?: string }
      | undefined
    if (state?.status !== "connected") {
      for (const mount of mounts) this.mounts.set(mount.id, mount)
      await this.unmountAll()
      return
    }

    for (const mount of mounts) {
      this.mounts.set(mount.id, mount)
      const active = await chrome.fileSystemProvider.getAll()
      if (!active.some((system) => system.fileSystemId === mount.id)) {
        await chrome.fileSystemProvider.mount({
          fileSystemId: mount.id,
          displayName: mount.displayName,
          writable: true,
          persistent: true,
          openedFilesLimit: 20
        })
      }
    }
    const openFiles = (stored[OPEN_FILES_KEY] ?? {}) as Record<string, OpenFile>
    for (const [id, file] of Object.entries(openFiles)) {
      const data = await getCachedFile(this.openCachePath(Number(id)))
      if (data) file.data = data
      this.openFiles.set(Number(id), file)
    }
  }

  async unmountAll(): Promise<void> {
    if (!this.available) return
    const ids = new Set(this.mounts.keys())
    const active = await chrome.fileSystemProvider.getAll()
    for (const system of active) {
      if (system.fileSystemId.startsWith("flipper-")) ids.add(system.fileSystemId)
    }

    for (const fileSystemId of ids) {
      await chrome.fileSystemProvider.unmount({ fileSystemId }).catch(() => undefined)
    }
    this.mounts.clear()
    this.openFiles.clear()
    await chrome.storage.local.set({ [MOUNTS_KEY]: [], [OPEN_FILES_KEY]: {} })
  }

  private withActivity<T>(action: () => Promise<T>): Promise<T> {
    return withDeviceActivity(() => this.invoke("connection.state"), action)
  }

  async commandForApp(
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    if (method !== "provider.mount") return undefined
    if (!this.available) {
      throw new Error("ChromeOS Files mounting is unavailable on this platform")
    }
    return this.mount(params.root === "/int" ? "/int" : "/ext")
  }

  async mount(root: "/ext" | "/int"): Promise<MountRecord> {
    if (!this.available) {
      throw new Error("ChromeOS Files mounting is unavailable on this platform")
    }
    const state = (await this.invoke("connection.state")) as {
      status: string
      device?: { name?: string }
    }
    if (state.status !== "connected") {
      throw new Error("Connect a Flipper before mounting storage")
    }
    const suffix = state.device?.name?.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase() ?? "zero"
    const id = `flipper-${suffix}-${root.slice(1)}`
    const record = {
      id,
      root,
      displayName: `${state.device?.name ?? "Flipper Zero"} ${root === "/ext" ? "SD card" : "Internal"}`
    }
    this.mounts.set(id, record)
    const active = await chrome.fileSystemProvider.getAll()
    if (!active.some((system) => system.fileSystemId === id)) {
      await chrome.fileSystemProvider.mount({
        fileSystemId: id,
        displayName: record.displayName,
        writable: true,
        persistent: true,
        openedFilesLimit: 20
      })
    }
    await chrome.storage.local.set({ [MOUNTS_KEY]: Array.from(this.mounts.values()) })
    return record
  }

  private async metadata(
    options: chrome.fileSystemProvider.GetMetadataRequestedOptions
  ): Promise<chrome.fileSystemProvider.EntryMetadata> {
    if (options.entryPath === "/") {
      return { isDirectory: true, name: "", size: 0, modificationTime: new Date() }
    }
    const file = (await this.command(options.fileSystemId, "storage.stat", {
      path: this.remotePath(options.fileSystemId, options.entryPath)
    })) as FlipperFile
    return {
      isDirectory: file.type === "directory",
      name: file.name,
      size: file.size,
      modificationTime: new Date()
    }
  }

  private async readDirectory(
    options: chrome.fileSystemProvider.ReadDirectoryRequestedOptions
  ): Promise<chrome.fileSystemProvider.EntryMetadata[]> {
    const files = (await this.command(options.fileSystemId, "storage.list", {
      path: this.remotePath(options.fileSystemId, options.directoryPath)
    })) as FlipperFile[]
    return files.map((file) => ({
      isDirectory: file.type === "directory",
      name: file.name,
      size: file.size,
      modificationTime: new Date()
    }))
  }

  private async openFile(
    options: chrome.fileSystemProvider.OpenFileRequestedOptions
  ): Promise<void> {
    const remote = this.remotePath(options.fileSystemId, options.filePath)
    const file: OpenFile = {
      path: remote,
      mode: options.mode
    }
    if (options.mode === "READ") {
      file.data = Uint8Array.from(
        (await this.command(options.fileSystemId, "storage.read", { path: remote })) as number[]
      )
    } else {
      try {
        file.data = Uint8Array.from(
          (await this.command(options.fileSystemId, "storage.read", {
            path: remote
          })) as number[]
        )
      } catch (error) {
        if (!String(error).toUpperCase().includes("ERROR_STORAGE_NOT_EXIST")) {
          throw error
        }
        file.data = new Uint8Array()
        await this.command(options.fileSystemId, "storage.write", {
          path: remote,
          data: []
        })
      }
    }
    if (file.data) {
      await cacheBytes(
        this.openCachePath(options.requestId),
        file.data,
        "browser"
      )
    }
    this.openFiles.set(options.requestId, file)
    await this.persistOpenFiles()
  }

  private async closeFile(
    options: chrome.fileSystemProvider.CloseFileRequestedOptions
  ): Promise<void> {
    const file = this.openFiles.get(options.openRequestId)
    if (!file) throw new Error("The provider open request no longer exists")
    if (file.mode === "WRITE" && file.dirty) {
      await this.command(options.fileSystemId, "storage.write", {
        path: file.path,
        data: Array.from(file.data ?? [])
      })
    }
    this.openFiles.delete(options.openRequestId)
    await deleteCachedFile(this.openCachePath(options.openRequestId))
    await this.persistOpenFiles()
  }

  private async readFile(
    options: chrome.fileSystemProvider.ReadFileRequestedOptions
  ): Promise<ArrayBuffer> {
    const file = this.openFiles.get(options.openRequestId)
    if (!file) throw new Error("The provider open request no longer exists")
    if (!file.data) {
      file.data = Uint8Array.from(
        (await this.command(options.fileSystemId, "storage.read", {
          path: file.path
        })) as number[]
      )
    }
    return file.data.slice(options.offset, options.offset + options.length).buffer
  }

  private async writeFile(
    options: chrome.fileSystemProvider.WriteFileRequestedOptions
  ): Promise<void> {
    const file = this.openFiles.get(options.openRequestId)
    if (!file || file.mode !== "WRITE") {
      throw new Error("The file is not open for writing")
    }
    const incoming = new Uint8Array(options.data)
    const current = file.data ?? new Uint8Array()
    const next = new Uint8Array(Math.max(current.length, options.offset + incoming.length))
    next.set(current)
    next.set(incoming, options.offset)
    file.data = next
    file.dirty = true
    await cacheBytes(this.openCachePath(options.openRequestId), next, "browser")
    await this.persistOpenFiles()
  }

  private async copyEntry(
    options: chrome.fileSystemProvider.CopyEntryRequestedOptions
  ): Promise<void> {
    await this.copyPath(
      options.fileSystemId,
      this.remotePath(options.fileSystemId, options.sourcePath),
      this.remotePath(options.fileSystemId, options.targetPath)
    )
  }

  private async copyPath(
    fileSystemId: string,
    sourcePath: string,
    targetPath: string
  ): Promise<void> {
    const stat = (await this.command(fileSystemId, "storage.stat", {
      path: sourcePath
    })) as FlipperFile
    if (stat.type === "directory") {
      await this.command(fileSystemId, "storage.mkdir", { path: targetPath })
      const files = (await this.command(fileSystemId, "storage.list", {
        path: sourcePath
      })) as FlipperFile[]
      for (const file of files) {
        await this.copyPath(
          fileSystemId,
          `${sourcePath}/${file.name}`,
          `${targetPath}/${file.name}`
        )
      }
      return
    }
    const source = (await this.command(fileSystemId, "storage.read", {
      path: sourcePath
    })) as number[]
    await this.command(fileSystemId, "storage.write", {
      path: targetPath,
      data: source
    })
  }

  private async createDirectory(
    fileSystemId: string,
    path: string,
    recursive: boolean
  ): Promise<void> {
    const remote = this.remotePath(fileSystemId, path)
    if (!recursive) {
      await this.command(fileSystemId, "storage.mkdir", { path: remote })
      return
    }
    const segments = remote.split("/").filter(Boolean)
    let current = ""
    for (const segment of segments) {
      current += `/${segment}`
      await this.command(fileSystemId, "storage.mkdir", { path: current }).catch(() => undefined)
    }
  }

  private async unmount(fileSystemId: string): Promise<void> {
    await chrome.fileSystemProvider.unmount({ fileSystemId })
    this.mounts.delete(fileSystemId)
    await chrome.storage.local.set({ [MOUNTS_KEY]: Array.from(this.mounts.values()) })
  }

  private remotePath(fileSystemId: string, localPath: string): string {
    const mount = this.mounts.get(fileSystemId)
    if (!mount) throw new Error(`Unknown mounted Flipper filesystem: ${fileSystemId}`)
    const segments = localPath.split("/")
    if (segments.includes("..") || localPath.includes("\\")) {
      throw new Error("Invalid provider path")
    }
    const normalized = `/${segments.filter(Boolean).join("/")}`
    return normalized === "/" ? mount.root : `${mount.root}${normalized}`
  }

  private async command(
    fileSystemId: string,
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    if (!this.mounts.has(fileSystemId)) {
      throw new Error(`Unknown mounted Flipper filesystem: ${fileSystemId}`)
    }
    return this.invoke(method, params)
  }

  private async handle<T>(
    _options: unknown,
    success: (value: T) => void,
    error: (code: `${chrome.fileSystemProvider.ProviderError}`) => void,
    operation: () => Promise<T>
  ): Promise<void> {
    try {
      success(await operation())
    } catch (reason) {
      error(this.errorCode(reason))
      console.error("Flipper file provider operation failed", reason)
    }
  }

  private errorCode(
    error: unknown
  ): `${chrome.fileSystemProvider.ProviderError}` {
    const message = errorMessage(error).toUpperCase()
    if (message.includes("NOT_EXIST") || message.includes("NOT_FOUND")) return "NOT_FOUND"
    if (message.includes("EXIST")) return "EXISTS"
    if (message.includes("DENIED") || message.includes("ACCESS")) return "ACCESS_DENIED"
    if (message.includes("NO_SPACE") || message.includes("FULL")) return "NO_SPACE"
    if (message.includes("NOT A DIRECTORY") || message.includes("DIR")) {
      return "NOT_A_DIRECTORY"
    }
    return "FAILED"
  }

  private async persistOpenFiles(): Promise<void> {
    await chrome.storage.local.set({
      [OPEN_FILES_KEY]: Object.fromEntries(
        Array.from(this.openFiles.entries()).map(([id, file]) => [
          String(id),
          {
            path: file.path,
            mode: file.mode,
            dirty: file.dirty
          }
        ])
      )
    })
  }

  private openCachePath(requestId: number): string {
    return `/__provider__/${requestId}`
  }
}

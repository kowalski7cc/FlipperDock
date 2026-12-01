import type { FlipperFile } from "../../shared/types"
import type { InfraredSignal } from "../../tools/infrared"

export type FileAction = "download" | "share" | "run" | "rename" | "delete"
export type DeviceDetailSection = {
  title: string
  values: Array<[string, string]>
}

export function DeviceDetailSections({
  sections
}: {
  sections: DeviceDetailSection[]
}): React.JSX.Element {
  return (
    <>
      {sections.filter((section) => section.values.length > 0).map((section) => (
        <section key={section.title}>
          <h3>{section.title}</h3>
          <dl className="info-list">
            {section.values.map(([label, value], index) => (
              <div key={`${label}-${index}`}><dt>{label.replace(/_/g, " ")}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </section>
      ))}
    </>
  )
}

export function FileRows({
  files,
  formatBytes,
  onAction,
  onOpen
}: {
  files: FlipperFile[]
  formatBytes: (value: number) => string
  onAction: (file: FlipperFile, action: FileAction) => void
  onOpen: (file: FlipperFile) => void
}): React.JSX.Element {
  return (
    <>
      {files.map((file) => (
        <tr className="file-row" key={file.path}>
          <td>
            {file.type === "directory"
              ? <button className="file-name-button" type="button" onClick={() => onOpen(file)} aria-label={`Open folder ${file.name}`}>📁 {file.name}</button>
              : <>📄 {file.name}</>}
          </td>
          <td>{file.type}</td>
          <td>{file.type === "file" ? formatBytes(file.size) : "—"}</td>
          <td className="file-actions">
            {file.type === "file" && (
              <>
                <button className="button button--small" type="button" aria-label={`Download ${file.name}`} onClick={() => onAction(file, "download")}>Download</button>
                <button className="button button--small" type="button" aria-label={`Share ${file.name}`} onClick={() => onAction(file, "share")}>Share</button>
                <button className="button button--small" type="button" aria-label={`Run ${file.name}`} onClick={() => onAction(file, "run")}>Run</button>
              </>
            )}
            <button className="button button--small" type="button" aria-label={`Rename ${file.name}`} onClick={() => onAction(file, "rename")}>Rename</button>
            <button className="button button--small" type="button" aria-label={`Delete ${file.name}`} onClick={() => onAction(file, "delete")}>Delete</button>
          </td>
        </tr>
      ))}
    </>
  )
}

export function InfraredSignalButtons({
  signals,
  onSelect
}: {
  signals: InfraredSignal[]
  onSelect: (signal: InfraredSignal) => void
}): React.JSX.Element {
  return (
    <>
      {signals.map((signal, index) => (
        <button className="remote-button" type="button" key={`${signal.name}-${index}`} onClick={() => onSelect(signal)}>
          {signal.name}
        </button>
      ))}
    </>
  )
}

export function InfraredLibraryButtons({
  entries,
  onSelect
}: {
  entries: string[]
  onSelect: (path: string) => void
}): React.JSX.Element {
  if (!entries.length) return <p>No library entries match that search.</p>
  return (
    <>
      {entries.map((path) => (
        <button className="button" type="button" key={path} onClick={() => onSelect(path)}>{path}</button>
      ))}
    </>
  )
}

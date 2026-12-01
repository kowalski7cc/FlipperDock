import { message as i18nText } from "../../shared/i18n"
import type { FlipperFile } from "../../shared/types"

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
      {files.map((file, index) => (
        <tr className="file-row motion-list-item" style={{ "--motion-index": Math.min(index, 6) } as React.CSSProperties} key={file.path}>
          <td>
            {file.type === "directory"
              ? <button className="file-name-button" type="button" onClick={() => onOpen(file)} aria-label={i18nText("fileOpenFolder", file.name)}>📁 {file.name}</button>
              : <>📄 {file.name}</>}
          </td>
          <td>{i18nText(file.type === "file" ? "fileTypeFile" : "fileTypeDirectory")}</td>
          <td>{file.type === "file" ? formatBytes(file.size) : "—"}</td>
          <td className="file-actions">
            {file.type === "file" && (
              <>
                <button className="button button--small" type="button" aria-label={i18nText("fileDownload", file.name)} onClick={() => onAction(file, "download")}>{i18nText("ui_download_4b57df1c")}</button>
                <button className="button button--small" type="button" aria-label={i18nText("fileShare", file.name)} onClick={() => onAction(file, "share")}>{i18nText("ui_share_a6db7a65")}</button>
                <button className="button button--small" type="button" aria-label={i18nText("fileRun", file.name)} onClick={() => onAction(file, "run")}>{i18nText("ui_run_43c9c4b1")}</button>
              </>
            )}
            <button className="button button--small" type="button" aria-label={i18nText("fileRename", file.name)} onClick={() => onAction(file, "rename")}>{i18nText("ui_rename_45bf2687")}</button>
            <button className="button button--small" type="button" aria-label={i18nText("fileDelete", file.name)} onClick={() => onAction(file, "delete")}>{i18nText("ui_delete_df3bb03a")}</button>
          </td>
        </tr>
      ))}
    </>
  )
}

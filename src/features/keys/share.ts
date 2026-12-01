type SharingNavigator = Partial<Pick<Navigator, "canShare" | "share">>

export async function shareKeyFile(
  file: File,
  title: string,
  download: (blob: Blob, name: string) => void,
  sharing: SharingNavigator = navigator
): Promise<"shared" | "downloaded"> {
  const data = { files: [file], title }
  if (sharing.share && sharing.canShare?.({ files: [file] })) {
    try {
      await sharing.share(data)
      return "shared"
    } catch (reason) {
      if (!(reason instanceof Error) || reason.name !== "NotAllowedError") throw reason
    }
  }
  download(file, file.name)
  return "downloaded"
}

// Preparing a download never sends the file to another application or server.
export function createBackupDownload(
  file,
  createURL = (value) => URL.createObjectURL(value),
) {
  return { url: createURL(file), name: file.name };
}

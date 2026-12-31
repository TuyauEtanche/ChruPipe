/** Saves `text` as a file through a temporary link */
export function downloadFile(fileName: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}

export const downloadJson = (fileName: string, payload: unknown) =>
  downloadFile(fileName, JSON.stringify(payload, null, 2), 'application/json')

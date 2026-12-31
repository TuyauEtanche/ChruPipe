export type ToastKind = 'success' | 'error'
export type ShowToast = (message: string, kind?: ToastKind) => void

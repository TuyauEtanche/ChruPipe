/** The short message at the bottom of the app, one at a time. Any feature can use it: showMessage('Added to queue'). */
import { create } from 'zustand'

export const MESSAGE_MS = 5000

export interface Message {
  id: number
  text: string
  /** The one button the message may have */
  action?: MessageAction
}

export interface MessageAction { label: string; run: () => void }

export const useSnackbar = create<{ message: Message | null }>(() => ({ message: null }))

let nextId = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function hideMessage() {
  clearTimeout(timer)
  useSnackbar.setState({ message: null })
}

/** A new message replaces the one showing. `undo` is short for an action labelled "Undo". */
export function showMessage(text: string, options: { undo?: () => void; action?: MessageAction } = {}) {
  clearTimeout(timer)
  const action = options.action ?? (options.undo ? { label: 'Undo', run: options.undo } : undefined)
  useSnackbar.setState({ message: { id: ++nextId, text, action } })
  timer = setTimeout(hideMessage, MESSAGE_MS)
}

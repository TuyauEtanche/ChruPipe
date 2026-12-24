/** The short message at the bottom of the app, one at a time. Any feature can use it: showMessage('Added to queue'). */
import { create } from 'zustand'

export const MESSAGE_MS = 5000

export interface Message {
  id: number
  text: string
  /** Shows an Undo button that runs this */
  undo?: () => void
}

export const useSnackbar = create<{ message: Message | null }>(() => ({ message: null }))

let nextId = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function hideMessage() {
  clearTimeout(timer)
  useSnackbar.setState({ message: null })
}

/** A new message replaces the one showing */
export function showMessage(text: string, options: { undo?: () => void } = {}) {
  clearTimeout(timer)
  useSnackbar.setState({ message: { id: ++nextId, text, undo: options.undo } })
  timer = setTimeout(hideMessage, MESSAGE_MS)
}

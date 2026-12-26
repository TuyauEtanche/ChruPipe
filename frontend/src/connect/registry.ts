/**
 * Where features plug into Connect, so that connect/ imports none of them.
 * Each function returns one that undoes it. A listener that throws stops
 * neither the others nor the connection.
 */
import type { ConnectCommand, ConnectSnapshot } from './types'
import type { LibraryTopic } from './libraryNotices'

export type LoadCommand = Extract<ConnectCommand, { type: 'load' }>

let loader: ((command: LoadCommand) => void) | null = null
const snapshotListeners = new Set<(snapshot: ConnectSnapshot) => void>()
const activities = new Set<() => boolean>()

function safely<T>(run: () => T): T | undefined {
  try {
    return run()
  } catch (error) {
    console.error(error)
    return undefined
  }
}

/** Opens a "load" that no open player took. One at a time: the last one wins. */
export function onLoad(open: (command: LoadCommand) => void): () => void {
  loader = open
  return () => { if (loader === open) loader = null }
}

/** Gets each snapshot, after the store has it */
export function onSnapshot(listener: (snapshot: ConnectSnapshot) => void): () => void {
  snapshotListeners.add(listener)
  return () => { snapshotListeners.delete(listener) }
}

/** Says whether something is playing in one of the app's players */
export function addActivity(isPlaying: () => boolean): () => void {
  activities.add(isPlaying)
  return () => { activities.delete(isPlaying) }
}

const libraryRefreshes = new Map<LibraryTopic, Set<() => void>>()

/** Refreshes one part of the library when another device changed it (libraryNotices.ts) */
export function onLibraryChange(topic: LibraryTopic, refresh: () => void): () => void {
  const listeners = libraryRefreshes.get(topic) ?? new Set<() => void>()
  libraryRefreshes.set(topic, listeners.add(refresh))
  return () => { listeners.delete(refresh) }
}

export function publishLibraryChange(topic: LibraryTopic): void {
  libraryRefreshes.get(topic)?.forEach(refresh => safely(refresh))
}

export function openLoad(command: LoadCommand): void {
  safely(() => loader?.(command))
}

export function publishSnapshot(snapshot: ConnectSnapshot): void {
  snapshotListeners.forEach(listener => safely(() => listener(snapshot)))
}

export function anyActivity(): boolean {
  return Array.from(activities).some(isPlaying => safely(isPlaying) === true)
}

import { describe, it, expect } from 'vitest'
import manifestText from '../public/manifest.webmanifest?raw'
import serviceWorker from '../public/sw.js?raw'
import offlineDb from './offline/db.ts?raw'
import apiClient from './api/client.ts?raw'

const names = (files: Record<string, unknown>, folder: string) =>
  Object.keys(files).map(path => path.slice(folder.length)).sort()

describe('the StaveCast rename', () => {
  it('keeps what an installed app is recognised by', () => {
    const manifest = JSON.parse(manifestText)
    expect(manifest.name).toBe('StaveCast')
    expect(manifest.start_url).toBe('/')
    expect(manifest).not.toHaveProperty('id')
    expect(manifest).not.toHaveProperty('scope')
  })

  it('keeps the names saved data and sign-in are stored under', () => {
    expect(offlineDb).toContain("const DB_NAME = 'chrupipe-offline'")
    expect(serviceWorker).toContain("const SHELL = 'chrupipe-shell-v1'")
    expect(apiClient).toContain("'X-Requested-With': 'ChruPipe'")
  })

  it('has a Dev version of every icon', () => {
    const icons = names(import.meta.glob('../public/*.{png,svg,ico}'), '../public/')
    expect(icons).toContain('favicon.svg')
    expect(names(import.meta.glob('../dev-icons/*'), '../dev-icons/')).toEqual(icons)
  })
})

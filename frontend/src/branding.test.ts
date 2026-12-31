import { describe, it, expect } from 'vitest'
import manifestText from '../public/manifest.webmanifest?raw'
import devManifestText from '../dev-manifest.json?raw'
import indexHtml from '../index.html?raw'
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
    // Changing it cuts installed copies off from later changes
    expect(manifest.id).toBe('stavecast')
    expect(manifest).not.toHaveProperty('scope')
  })

  // An iPhone only ties the lock screen to the right app with a bare name: "/stavecast-dev" doesn't work (#295)
  it('gives the Dev copy its own name, and both copies a bare id', () => {
    const dev = JSON.parse(devManifestText)
    expect(JSON.parse(manifestText).id).toMatch(/^[a-z][a-z0-9-]*$/)
    expect(dev.name).toBe('StaveCast Dev')
    expect(dev.short_name).toBe('StaveCast Dev')
    expect(dev.id).toMatch(/^[a-z][a-z0-9-]*$/)
    expect(dev.id).not.toBe(JSON.parse(manifestText).id)
    // vite.config.ts replaces this for the Dev copy
    expect(indexHtml).toContain('name="apple-mobile-web-app-title" content="StaveCast"')
    // The service worker would keep serving the manifest without an id under its old address
    expect(indexHtml).toContain('href="/manifest.webmanifest?v=2"')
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

/// <reference types="vite/client" />
/** Connect knows no feature: players register with it (registry.ts) */
import { describe, expect, it } from 'vitest'

const sources = import.meta.glob<string>(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true })
const ALLOWED = [/^\/connect\//, /^\/api\/client$/, /^\/components\/ui\//, /^\/components\/settings\/ui\//, /^\/utils\//]

/** Everything a file imports: import, import type, import(...) and re-exports */
const imported = (code: string) =>
  Array.from(code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"]([^'"\n]+)['"]/g), match => match[1])

/** Relative imports that leave connect/ for somewhere not allowed */
const offending = (file: string, code: string) => imported(code)
  .filter(path => path.startsWith('.'))
  .filter(path => {
    const target = new URL(path, new URL(file, 'file:///connect/')).pathname
    return !ALLOWED.some(allowed => allowed.test(target))
  })

describe("connect/'s imports", () => {
  it('stay inside it, the API client, the shared UI and the utilities', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10)
    const offenders = Object.entries(sources).flatMap(([file, code]) => offending(file, code).map(path => `${file}: ${path}`))
    expect(offenders).toEqual([])
  })

  it('are found in every form', () => {
    const code = `
      import a from '../player/a'
      import type { B } from '../features/b'
      import '../mode/c'
      export { d } from '../store/d'
      const e = await import('../offline/e')
      import f from '../utils/f'
      import g from './g'
      import h from 'react'`
    expect(offending('./x.ts', code)).toEqual(['../player/a', '../features/b', '../mode/c', '../store/d', '../offline/e'])
  })
})

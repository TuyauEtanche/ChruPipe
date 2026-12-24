import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import SettingRow from '../../components/settings/ui/SettingRow'
import { confirmClearSearches } from './clearSearches'
import { countryOptions } from './options'

afterEach(() => vi.unstubAllGlobals())

describe('clearing recent searches', () => {
  it.each([[false, 0], [true, 1]])('asks first (answer %s clears %i times)', (answer, times) => {
    const ask = vi.fn(() => answer)
    const clear = vi.fn()
    vi.stubGlobal('confirm', ask)
    confirmClearSearches(clear)
    expect(ask).toHaveBeenCalledWith('Clear all recent searches?')
    expect(clear).toHaveBeenCalledTimes(times)
  })
})

describe('trending countries', () => {
  const list = countryOptions('US')

  it('offers every YouTube country once, by name', () => {
    expect(list).toHaveLength(109)
    expect(new Set(list.map(o => o.value)).size).toBe(list.length)
    for (const code of ['US', 'GB', 'CA', 'DE', 'FR', 'JP', 'AU']) expect(list.map(o => o.value)).toContain(code)
    for (const o of list) expect(o.label).not.toBe(o.value)
    expect(list.map(o => o.label)).toEqual(list.map(o => o.label).sort((a, b) => a.localeCompare(b, 'en')))
  })
  it('keeps a saved code that is not in the list', () => {
    expect(countryOptions('CN').slice(-1)[0]).toEqual({ value: 'CN', label: 'China' })
    expect(countryOptions('??').slice(-1)[0]).toEqual({ value: '??', label: '??' })
  })
})

describe('stacked setting rows', () => {
  it('put the control under the text at every width, with label and scope', () => {
    const html = renderToStaticMarkup(<SettingRow label="Audio languages" scope="device" layout="stacked"><input /></SettingRow>)
    expect(html).not.toContain('sm:flex-row')
    expect(html).toContain('Audio languages')
    expect(html).toContain('This device')
  })
})

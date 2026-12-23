import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { isValidElement, type ReactElement } from 'react'
import ScopeLabel from './ScopeLabel'
import SettingsCard from './SettingsCard'
import SettingRow from './SettingRow'
import ToggleRow from './ToggleRow'
import SelectRow from './SelectRow'
import ToggleSwitch from '../../ui/ToggleSwitch'

/** Depth-first search of an element tree for the first element of a given type */
function findByType(node: unknown, type: unknown): ReactElement<any> | null {
  if (!isValidElement(node)) return null
  const el = node as ReactElement<any>
  if (el.type === type) return el
  const kids = el.props?.children
  for (const k of Array.isArray(kids) ? kids : [kids]) {
    const hit = findByType(k, type)
    if (hit) return hit
  }
  return null
}

describe('ScopeLabel', () => {
  it('names the three scopes with a tooltip', () => {
    expect(renderToStaticMarkup(<ScopeLabel scope="device" />)).toContain('This device')
    expect(renderToStaticMarkup(<ScopeLabel scope="device" />)).toContain('Saved in this browser only')
    expect(renderToStaticMarkup(<ScopeLabel scope="profile" />)).toContain('Your profile')
    expect(renderToStaticMarkup(<ScopeLabel scope="server" />)).toContain('Everyone')
  })
})

describe('SettingsCard', () => {
  it('renders title, description, children and keeps the anchor id', () => {
    const html = renderToStaticMarkup(
      <SettingsCard id="hidden-channels" title="Content" description="About it"><i>child</i></SettingsCard>,
    )
    expect(html).toContain('id="hidden-channels"')
    expect(html).toContain('Content')
    expect(html).toContain('About it')
    expect(html).toContain('<i>child</i>')
    expect(html).toContain('bg-neutral-900')
  })
})

describe('SettingRow', () => {
  it('shows label, description and scope, and stacks the control on phones', () => {
    const html = renderToStaticMarkup(
      <SettingRow label="Theme" description="Dark or light" scope="device"><button>go</button></SettingRow>,
    )
    expect(html).toContain('Theme')
    expect(html).toContain('Dark or light')
    expect(html).toContain('This device')
    expect(html).toContain('<button>go</button>')
    expect(html).toContain('flex-col')
    expect(html).toContain('sm:flex-row')
  })
})

describe('ToggleRow', () => {
  it('renders a switch named after the label and passes changes through', () => {
    const onChange = vi.fn()
    const row = <ToggleRow label="Autoplay" description="d" scope="device" checked onChange={onChange} />
    const html = renderToStaticMarkup(row)
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-label="Autoplay"')
    expect(html).toContain('aria-checked="true"')
    // Expand the row one level to reach the ToggleSwitch element and fire it
    const expanded = (row.type as (p: any) => ReactElement)(row.props)
    findByType(expanded, ToggleSwitch)!.props.onChange()
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})

describe('SelectRow', () => {
  const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]
  it('renders options with the value selected and an aria-label', () => {
    const html = renderToStaticMarkup(<SelectRow label="Speed" value="b" options={options} onChange={() => {}} />)
    expect(html).toContain('aria-label="Speed"')
    expect(html).toContain('Alpha')
    expect(html).toMatch(/<option value="b" selected/)
  })
  it('calls onChange with the chosen value', () => {
    const onChange = vi.fn()
    const row = <SelectRow label="Speed" value="a" options={options} onChange={onChange} />
    const expanded = (row.type as (p: any) => ReactElement)(row.props)
    findByType(expanded, 'select')!.props.onChange({ target: { value: 'b' } })
    expect(onChange).toHaveBeenCalledWith('b')
  })
})

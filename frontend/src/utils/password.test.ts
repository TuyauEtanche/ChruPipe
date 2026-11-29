import { describe, expect, it } from 'vitest'
import { passwordChecks, passwordLooksOk } from './password'

describe('password rules', () => {
  it('accepts a long mixed password', () => {
    expect(passwordLooksOk('Correct-Horse-42', 'Sam')).toBe(true)
  })
  it.each([
    ['short', 'Ab1!'],
    ['only two kinds', 'lowercaseonly42'],
    ['contains the name', 'Samantha-Pass-9'],
    ['repeated characters', 'Goood-Paaaas-9'],
    ['keyboard run', 'Qwer-Strong-77'],
    ['number run', 'Strong-Pass-1234'],
  ])('rejects %s', (_, password) => {
    expect(passwordLooksOk(password, 'Sam')).toBe(false)
  })
  it('lists which rules fail', () => {
    const failed = passwordChecks('short', '').filter(c => !c.ok).map(c => c.label)
    expect(failed.some(l => l.includes('12'))).toBe(true)
  })
})

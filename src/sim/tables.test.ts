import { describe, expect, it } from 'vitest'
import { ELEMENTS } from './elements.ts'
import {
  ELEMENT_STRIDE,
  F,
  MAX_K,
  SIM_ELEMENTS,
  buildElementTable,
  buildRuleTable,
  buildRules,
  simIdOf,
} from './tables.ts'

describe('GPU tables', () => {
  const t = buildElementTable()
  const d = (id: string) => t[simIdOf(id)! * ELEMENT_STRIDE + F.density]!

  it('has one record per sim element plus air, and fits in 255 ids', () => {
    expect(t.length).toBe((SIM_ELEMENTS.length + 1) * ELEMENT_STRIDE)
    expect(SIM_ELEMENTS.length).toBeLessThan(255)
  })

  it('maps tools correctly', () => {
    expect(simIdOf('eraser')).toBe(0)
    expect(simIdOf('box')).toBeUndefined()
    expect(simIdOf('sand')).toBe(1)
  })

  it('keeps temperatures in the 12-bit range and transition targets valid', () => {
    const n = SIM_ELEMENTS.length + 1
    for (let i = 0; i < n; i++) {
      const o = i * ELEMENT_STRIDE
      for (const f of [F.hotK, F.coldK, F.holdMin, F.holdMax, F.initTemp]) {
        expect(t[o + f]!).toBeLessThanOrEqual(MAX_K)
      }
      expect(t[o + F.hotTo]!).toBeLessThan(n)
      expect(t[o + F.coldTo]!).toBeLessThan(n)
      expect(t[o + F.decayTo]!).toBeLessThan(n)
    }
  })

  it('orders densities sensibly', () => {
    expect(d('oil')).toBeLessThan(d('water'))
    expect(d('water')).toBeLessThan(d('sand'))
    expect(d('smoke')).toBeLessThan(128)
    expect(d('lava')).toBeGreaterThan(d('sand'))
  })

  it('builds valid rules', () => {
    const rules = buildRules()
    const table = buildRuleTable(rules)
    expect(table.length).toBe(rules.length * 4)
    const ids = ELEMENTS.filter((e) => e.sim).map((e) => simIdOf(e.id))
    expect(ids.every((id) => id !== undefined && id > 0)).toBe(true)
  })
})

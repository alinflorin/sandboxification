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
  RULE_STRIDE,
  particleIdOf,
  wallIdOf,
} from './tables.ts'

const off = (id: string) => simIdOf(id)! * ELEMENT_STRIDE
const offOf = off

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
    expect(simIdOf('ironbox')).toBeUndefined()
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
    expect(table.length).toBe(rules.length * RULE_STRIDE)
    const ids = ELEMENTS.filter((e) => e.sim).map((e) => simIdOf(e.id))
    expect(ids.every((id) => id !== undefined && id > 0)).toBe(true)
  })

  it('encodes pressure, wind, burst and porosity', () => {
    expect(t[off('blast') + F.pressure]!).toBeGreaterThan(128)
    expect(t[off('intake') + F.pressure]!).toBeLessThan(128)
    expect(t[off('fan-up') + F.windY]!).toBeLessThan(128) // up is -y in the grid
    expect(t[off('fan-right') + F.windX]!).toBeGreaterThan(128)
    expect(t[off('grate') + F.flags]! & 1).toBe(1)
    expect(t[off('glass') + F.burstP]!).toBeGreaterThan(0)
    expect(t[off('bedrock') + F.burstP]!).toBe(0)
    expect(t[off('sand') + F.windK]!).toBeLessThan(t[off('smoke') + F.windK]!)
    expect(t[off('stone') + F.windK]!).toBe(0)
  })

  it('keeps the elements the sound engine listens for inside the 128 slots the stats pass counts', () => {
    for (const id of [
      'fire',
      'lava',
      'water',
      'steam',
      'bolt',
      'blast',
      'ember',
      'spark',
      'smoke',
    ]) {
      expect(simIdOf(id)!).toBeLessThan(128)
    }
    expect(SIM_ELEMENTS.length).toBeLessThan(255)
  })

  it('encodes electric parts', () => {
    const tbl = buildElementTable()
    expect(tbl[off('wire') + F.flags]! & 2).toBe(2)
    expect(tbl[off('battery') + F.flags]! & 4).toBe(4)
    expect(tbl[off('lamp') + F.flags]! & 8).toBe(8)
    expect(tbl[off('filament') + F.joule]).toBeGreaterThan(0)
    expect(tbl[off('thermoswitch') + F.gateK]).toBe(360)
    expect(tbl[off('saltwater') + F.shockP]).toBeGreaterThan(0)
  })
  it('encodes circuit logic: diodes, switches, control wires and lightning', () => {
    const tbl = buildElementTable()
    // Diode direction lives in flag bits 4-6 as direction + 1 (up, down, left, right).
    expect((tbl[off('diode-up') + F.flags]! >> 4) & 7).toBe(1)
    expect((tbl[off('diode-right') + F.flags]! >> 4) & 7).toBe(4)
    expect(tbl[off('ctrlwire') + F.flags]! & 128).toBe(128)
    // The two switch states point at each other.
    expect(tbl[off('switch') + F.flipTo]).toBe(simIdOf('switch-on'))
    expect(tbl[off('switch-on') + F.flipTo]).toBe(simIdOf('switch'))
    expect(tbl[off('bolt') + F.grow]).toBeGreaterThan(0)
    expect(tbl[off('bolt') + F.flags]! & 4).toBe(4)
  })

  it('packs the extension fields (emission, behaviour, fission, mass)', () => {
    const tbl = buildElementTable()
    expect(tbl[offOf('laser-right') + F.emit]! & 15).toBe(1)
    expect((tbl[offOf('laser-right') + F.emit]! >> 7) & 1).toBe(1)
    expect(tbl[offOf('cloner') + F.behave]!).toBe(1)
    expect(tbl[offOf('cloner') + F.xflags]! & 4).toBe(4)
    expect(tbl[offOf('glass') + F.xflags]! & 1).toBe(1)
    expect(tbl[offOf('plutonium') + F.fission]!).toBeGreaterThan(0)
    expect(tbl[offOf('blackhole') + F.mass]!).toBeGreaterThan(128)
    expect(tbl[offOf('whitehole') + F.mass]!).toBeLessThan(128)
    expect(tbl[offOf('tesla') + F.param]!).toBe(simIdOf('bolt'))
  })

  it('has unique wall ids and spawnable particles', () => {
    const walls = ELEMENTS.filter((e) => e.wall).map((e) => e.wall)
    expect(new Set(walls).size).toBe(walls.length)
    expect(wallIdOf('w-wall')).toBe(1)
    expect(particleIdOf('photon')).toBe(1)
    expect(particleIdOf('sand')).toBe(0)
  })

  it('supports environment conditions and wildcard rules in the rule table', () => {
    const rules = buildRules()
    const tbl = buildRuleTable(rules)
    const i = rules.findIndex((r) => r.a === 'coal' && r.to === 'diamond')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(tbl[i * RULE_STRIDE + 4]!).toBe(700)
    const w = rules.findIndex((r) => r.a === '+' && r.b === 'blackhole')
    expect(tbl[w * RULE_STRIDE]!).toBe(254)
  })
})

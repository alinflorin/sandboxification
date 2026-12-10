import { describe, expect, it } from 'vitest'
import { createStore } from './store.ts'
import { clampBrush, nextSpeed } from './state.ts'
import { defaultSettings, parseSettings } from './settings.ts'

describe('store', () => {
  it('notifies only on real changes and supports unsubscribe', () => {
    const s = createStore({ a: 1 })
    let calls = 0
    const off = s.subscribe(() => calls++)
    s.set({ a: 1 })
    expect(calls).toBe(0)
    s.set({ a: 2 })
    expect(calls).toBe(1)
    off()
    s.set({ a: 3 })
    expect(calls).toBe(1)
  })
})

describe('game helpers', () => {
  it('clamps brush size', () => {
    expect(clampBrush(0)).toBe(1)
    expect(clampBrush(1000)).toBe(64)
    expect(clampBrush(7.6)).toBe(8)
  })
  it('cycles speed', () => {
    expect(nextSpeed(1)).toBe(2)
    expect(nextSpeed(4)).toBe(0.5)
  })
})

describe('parseSettings', () => {
  it('falls back to defaults on garbage', () => {
    expect(parseSettings(null)).toEqual(defaultSettings)
    expect(parseSettings('{nope')).toEqual(defaultSettings)
    expect(parseSettings('42')).toEqual(defaultSettings)
  })
  it('keeps valid fields and clamps scale', () => {
    const s = parseSettings('{"showFps":true,"uiScale":9,"showBrushCursor":"x"}')
    expect(s.showFps).toBe(true)
    expect(s.uiScale).toBe(1.5)
    expect(s.showBrushCursor).toBe(true)
  })
})

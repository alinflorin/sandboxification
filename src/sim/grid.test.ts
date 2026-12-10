import { describe, expect, it } from 'vitest'
import { cellIndex, inBounds } from './grid.ts'

describe('grid', () => {
  it('computes row-major indices', () => {
    expect(cellIndex(0, 0, 10)).toBe(0)
    expect(cellIndex(3, 2, 10)).toBe(23)
  })

  it('checks bounds', () => {
    expect(inBounds(0, 0, 4, 4)).toBe(true)
    expect(inBounds(3, 3, 4, 4)).toBe(true)
    expect(inBounds(4, 0, 4, 4)).toBe(false)
    expect(inBounds(-1, 0, 4, 4)).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { mergeRects } from './physics.ts'

describe('mergeRects', () => {
  it('merges a filled block into one rectangle', () => {
    const mask = new Uint8Array(4 * 3).fill(1)
    expect(mergeRects(mask, 4, 3)).toEqual([{ x0: 0, x1: 4, y0: 0, y1: 3 }])
  })

  it('splits an L shape and covers every solid cell exactly once', () => {
    // X.
    // XX
    const mask = new Uint8Array([1, 0, 1, 1])
    const rects = mergeRects(mask, 2, 2)
    const covered = new Uint8Array(4)
    for (const r of rects)
      for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) covered[y * 2 + x]!++
    expect([...covered]).toEqual([1, 0, 1, 1])
  })
})

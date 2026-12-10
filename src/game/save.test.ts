import { describe, expect, it } from 'vitest'
import { currentPalette, decodeSave, encodeSave, remapCells } from './save.ts'

describe('saves', () => {
  it('round-trips through gzip', async () => {
    const cells = new Uint32Array(8 * 4).map((_, i) => (i * 2654435761) >>> 0)
    const header = {
      w: 8,
      h: 4,
      palette: currentPalette(),
      boxes: [{ kind: 'box' as const, x: 1, y: 2, angle: 0.5 }],
      created: 1,
      name: 'x',
    }
    const bytes = await encodeSave({ header, cells })
    const back = await decodeSave(bytes)
    expect(back.header.boxes[0]?.kind).toBe('box')
    expect([...back.cells]).toEqual([...cells])
  })

  it('rejects garbage', async () => {
    await expect(decodeSave(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not a sandboxification/)
  })

  it('remaps element ids by name and drops unknown ones', () => {
    const now = currentPalette()
    const sand = now.indexOf('sand')
    // A save made when "sand" had id 1 and a since-removed element sat at id 2.
    const palette = ['air', 'sand', 'vanished']
    const cells = new Uint32Array([(5 << 24) | (400 << 8) | 1, (400 << 8) | 2, 0])
    remapCells(cells, palette)
    expect(cells[0]! & 255).toBe(sand)
    expect(cells[1]! & 255).toBe(0)
    expect((cells[1]! >> 8) & 4095).toBe(293)
  })
})

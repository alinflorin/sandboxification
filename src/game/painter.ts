import type { PaintRequest } from '../sim/simulation.ts'
import { simIdOf } from '../sim/tables.ts'
import { game } from './state.ts'
import type { World } from '../world.ts'

/** Turns pointer input into per-frame brush strokes (interpolated so fast drags leave no gaps). */
export class Painter {
  private down = false
  /** Pointer was released since the last frame: still emit the final stroke segment. */
  private tail = false
  private cur = { x: 0, y: 0 }
  private last = { x: 0, y: 0 }

  private readonly canvas: HTMLCanvasElement
  private readonly world: World

  constructor(canvas: HTMLCanvasElement, world: World, onBox: (x: number, y: number) => void) {
    this.canvas = canvas
    this.world = world
    canvas.addEventListener('pointerdown', (e) => {
      if (game.get().screen !== 'playing') return
      canvas.setPointerCapture(e.pointerId)
      const p = this.at(e)
      this.cur = this.last = p
      if (game.get().element === 'box') {
        onBox(p.x, p.y)
        return
      }
      this.down = true
      this.tail = false
    })
    canvas.addEventListener('pointermove', (e) => {
      if (this.down) this.cur = this.at(e)
    })
    const up = (e: Event) => {
      if (this.down && e.type === 'pointerup') this.cur = this.at(e as PointerEvent)
      if (this.down) this.tail = true
      this.down = false
    }
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener('lostpointercapture', up)
  }

  private at(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect()
    return this.world.cellFromPointer(e.clientX - r.left, e.clientY - r.top)
  }

  /** The stroke to draw this frame, or null if not painting. */
  consume(): PaintRequest | null {
    const s = game.get()
    if (!(this.down || this.tail) || s.screen !== 'playing') return null
    this.tail = false
    const simId = simIdOf(s.element)
    if (simId === undefined) return null
    const req: PaintRequest = {
      x0: this.last.x,
      y0: this.last.y,
      x1: this.cur.x,
      y1: this.cur.y,
      radius: s.brushSize,
      shape: s.brushShape,
      simId,
    }
    this.last = this.cur
    return req
  }
}

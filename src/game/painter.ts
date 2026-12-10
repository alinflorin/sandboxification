import type { PaintRequest } from '../sim/simulation.ts'
import { particleIdOf, simIdOf, wallIdOf } from '../sim/tables.ts'
import { adjustBrush, game } from './state.ts'
import type { World } from '../world.ts'
import { RIGID_KINDS, type BoxKind } from '../physics.ts'

/** Turns pointer input into per-frame brush strokes (interpolated so fast drags leave no gaps). */
export class Painter {
  private down = false
  /** Pointer was released since the last frame: still emit the final stroke segment. */
  private tail = false
  /** Current stroke is a right-click erase. */
  private erasing = false
  private cur = { x: 0, y: 0 }
  private last = { x: 0, y: 0 }

  private readonly canvas: HTMLCanvasElement
  private readonly world: World

  constructor(
    canvas: HTMLCanvasElement,
    world: World,
    onBox: (kind: BoxKind, x: number, y: number) => void,
  ) {
    this.canvas = canvas
    this.world = world
    canvas.addEventListener('pointerdown', (e) => {
      if (game.get().screen !== 'playing') return
      if (this.down) return
      canvas.setPointerCapture(e.pointerId)
      const p = this.at(e)
      this.erasing = e.button === 2
      this.cur = this.last = p
      const el = game.get().element
      if (!this.erasing && (RIGID_KINDS as readonly string[]).includes(el)) {
        onBox(el as BoxKind, p.x, p.y)
        return
      }
      this.down = true
      this.tail = false
    })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (game.get().screen !== 'playing') return
        e.preventDefault()
        adjustBrush(e.deltaY < 0 ? 1 : -1)
      },
      { passive: false },
    )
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
    const wall = this.erasing ? 0 : wallIdOf(s.element)
    const particle = this.erasing ? 0 : particleIdOf(s.element)
    const simId = this.erasing ? 0 : (simIdOf(s.element) ?? (wall || particle ? 0 : undefined))
    if (simId === undefined) return null
    const req: PaintRequest = {
      wall,
      particle,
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

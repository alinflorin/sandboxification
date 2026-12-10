import { game } from '../game/state.ts'
import { settings } from '../game/settings.ts'
import { getElement } from '../sim/elements.ts'
import { h } from './dom.ts'

/** Outline that follows the pointer and shows brush size, shape and element colour. */
export function createBrushCursor(canvas: HTMLElement, pxPerCell: () => number): void {
  const el = h('div', { id: 'brush-cursor', hidden: true })
  document.body.append(el)

  const style = () => {
    const s = game.get()
    const px = s.brushSize * 2 * pxPerCell()
    el.style.width = el.style.height = `${px}px`
    el.style.borderRadius = s.brushShape === 'circle' ? '50%' : '2px'
    el.style.setProperty('--swatch', getElement(s.element)?.color ?? '#fff')
  }
  game.subscribe(style)
  window.addEventListener('resize', style)
  settings.subscribe(style)
  style()

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return
    el.hidden = !settings.get().showBrushCursor || game.get().screen !== 'playing'
    el.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`
  })
  canvas.addEventListener('pointerleave', () => (el.hidden = true))
  game.subscribe((s) => {
    if (s.screen !== 'playing') el.hidden = true
  })
}

import {
  cycleGravity,
  cycleOverlay,
  GRAVITY_NAMES,
  game,
  adjustBrush,
  nextSpeed,
  stepOnce,
  toggleSimPause,
  selectElement,
} from '../game/state.ts'
import { elementsIn } from '../sim/elements.ts'
import { confirmClear } from './hud.ts'
import { openSearch } from './search.ts'
import { toast } from './toast.ts'
import { openSaves } from './saves-dialog.ts'
import { quickLoad, quickSave } from '../game/persist.ts'
import { settings } from '../game/settings.ts'

/** Global keyboard shortcuts. Ignored while typing or while a modal dialog is open. */
export function setupShortcuts(): void {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F9' && game.get().screen !== 'menu') {
      e.preventDefault()
      void quickLoad()
      return
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !document.querySelector('dialog[open]')) {
      const k = e.key.toLowerCase()
      if (k === 's' || k === 'o') {
        e.preventDefault()
        if (game.get().screen === 'menu') return
        if (k === 's') void quickSave()
        else openSaves()
      }
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
    if (document.querySelector('dialog[open]')) return

    const s = game.get()
    if (e.key === 'Escape') {
      if (s.screen === 'playing') game.set({ screen: 'paused' })
      else if (s.screen === 'paused') game.set({ screen: 'playing' })
      return
    }
    if (s.screen !== 'playing') return

    switch (e.key) {
      case ' ':
        toggleSimPause()
        break
      case '.':
        stepOnce()
        break
      case 's':
        game.set({ speed: nextSpeed(s.speed) })
        break
      case '[':
        adjustBrush(-1)
        break
      case ']':
        adjustBrush(1)
        break
      case 'b':
        game.set({ brushShape: s.brushShape === 'circle' ? 'square' : 'circle' })
        break
      case 'c':
        void confirmClear()
        break
      case 'v':
        cycleOverlay()
        break
      case 'g':
        cycleGravity()
        toast(`Gravity: ${GRAVITY_NAMES[game.get().gravity]}`, { duration: 1400 })
        break
      case 'm':
        settings.set({ sound: !settings.get().sound })
        break
      case '/':
        openSearch()
        break
      default: {
        const n = Number(e.key)
        const el = n >= 1 && n <= 9 ? elementsIn(s.category)[n - 1] : undefined
        if (!el) return
        selectElement(el.id)
      }
    }
    e.preventDefault()
  })
}

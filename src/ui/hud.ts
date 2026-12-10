import {
  adjustBrush,
  clearWorld,
  cycleGravity,
  cycleOverlay,
  GRAVITY_NAMES,
  game,
  OVERLAY_NAMES,
  nextSpeed,
  selectElement,
  stepOnce,
  toggleSimPause,
} from '../game/state.ts'
import { settings } from '../game/settings.ts'
import { CATEGORIES, elementsIn } from '../sim/elements.ts'
import { h, icon } from './dom.ts'
import { showDialog } from './dialog.ts'
import { openSearch } from './search.ts'
import { openSaves } from './saves-dialog.ts'

function btn(title: string, content: Node | string, onclick: () => void, cls = '') {
  return h(
    'button',
    { class: `hud-btn ${cls}`, title, 'aria-label': title, type: 'button', onclick },
    content,
  )
}

export interface HudHandlers {
  onMenu(): void
}

export function createHud({ onMenu }: HudHandlers): { fps(value: number): void } {
  // --- top-left tool pill ---
  const playBtn = btn('Pause / play (Space)', icon('pause'), toggleSimPause)
  const speedBtn = btn(
    'Simulation speed (S)',
    '1×',
    () => game.set({ speed: nextSpeed(game.get().speed) }),
    'text',
  )
  const sizeLabel = h('span', { class: 'hud-value', title: 'Brush size ([ and ])' })
  const shapeBtn = btn('Brush shape (B)', icon('circle'), () =>
    game.set({ brushShape: game.get().brushShape === 'circle' ? 'square' : 'circle' }),
  )
  const clearBtn = btn('Clear everything (C)', icon('trash'), () => void confirmClear())

  const tools = h(
    'div',
    { class: 'hud-panel hud-tools', role: 'toolbar', 'aria-label': 'Simulation tools' },
    playBtn,
    btn('Step one frame (.)', icon('step'), stepOnce),
    speedBtn,
    h('span', { class: 'hud-sep' }),
    btn('Smaller brush', icon('minus'), () => adjustBrush(-1)),
    sizeLabel,
    btn('Bigger brush', icon('plus'), () => adjustBrush(1)),
    shapeBtn,
    h('span', { class: 'hud-sep' }),
    clearBtn,
  )

  // --- top-right ---
  const viewBtn = btn('View: Off (V)', icon('layers'), cycleOverlay)
  const gravityBtn = btn('Gravity: Down (G)', icon('gravity'), cycleGravity)
  const soundBtn = btn('Sound on/off (M)', icon('sound'), () =>
    settings.set({ sound: !settings.get().sound }),
  )
  const topRight = h(
    'div',
    { class: 'hud-panel hud-corner' },
    viewBtn,
    gravityBtn,
    soundBtn,
    btn('Saves (Ctrl+O) · quick save (Ctrl+S)', icon('save'), openSaves),
    btn('Find element (/)', icon('search'), openSearch),
    btn('Menu (Esc)', icon('menu'), onMenu),
  )

  // --- bottom dock ---
  const tabs = h('div', { class: 'dock-tabs', role: 'tablist' })
  const chips = h('div', { class: 'dock-chips', role: 'listbox', 'aria-label': 'Elements' })
  const dock = h('div', { class: 'hud-panel hud-dock' }, tabs, chips)
  // The element list can be folded away so it never hides the world (Tab key too).
  const foldBtn = btn(
    'Hide / show elements (Tab)',
    icon('chevron'),
    () => toggleDock(),
    'dock-fold',
  )
  function toggleDock(force?: boolean) {
    const collapsed = force ?? !dock.classList.contains('collapsed')
    dock.classList.toggle('collapsed', collapsed)
    chips.hidden = collapsed
  }
  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement
    if (e.key !== 'Tab' || el.closest('input, textarea, dialog')) return
    if (game.get().screen !== 'playing') return
    e.preventDefault()
    toggleDock()
  })

  const fpsEl = h('div', { class: 'hud-stats', hidden: true })
  const root = h('div', { id: 'hud', hidden: true }, tools, topRight, dock, fpsEl)
  document.body.append(root)

  function renderTabs() {
    const s = game.get()
    tabs.replaceChildren(
      foldBtn,
      ...CATEGORIES.map((c) =>
        h(
          'button',
          {
            class: 'dock-tab',
            role: 'tab',
            type: 'button',
            'aria-selected': String(c.id === s.category),
            onclick: () => {
              game.set({ category: c.id })
              toggleDock(false)
            },
          },
          c.name,
        ),
      ),
    )
  }

  function renderChips() {
    const s = game.get()
    chips.replaceChildren(
      ...elementsIn(s.category).map((e, i) =>
        h(
          'button',
          {
            class: 'chip',
            role: 'option',
            type: 'button',
            title: e.blurb,
            'aria-selected': String(e.id === s.element),
            style: { '--swatch': e.color },
            onclick: () => selectElement(e.id),
          },
          h('span', { class: 'swatch' }),
          h('span', { class: 'chip-name' }, e.name),
          i < 9 ? h('kbd', {}, String(i + 1)) : null,
        ),
      ),
    )
  }

  function renderTools() {
    const s = game.get()
    playBtn.replaceChildren(icon(s.simPaused ? 'play' : 'pause'))
    playBtn.classList.toggle('active', s.simPaused)
    speedBtn.textContent = `${s.speed}×`
    sizeLabel.textContent = String(s.brushSize)
    shapeBtn.replaceChildren(icon(s.brushShape))
    root.hidden = s.screen !== 'playing'
    const name = OVERLAY_NAMES[s.overlay]
    viewBtn.title = `View: ${name} (V)`
    viewBtn.classList.toggle('active', s.overlay !== 0)
    gravityBtn.title = `Gravity: ${GRAVITY_NAMES[s.gravity]} (G)`
    gravityBtn.classList.toggle('active', s.gravity !== 0)
  }

  function renderSound() {
    const on = settings.get().sound
    soundBtn.replaceChildren(icon(on ? 'sound' : 'mute'))
    soundBtn.classList.toggle('active', !on)
  }

  let lastCategory = ''
  let lastElement = ''
  game.subscribe((s) => {
    renderTools()
    if (s.category !== lastCategory) {
      lastCategory = s.category
      renderTabs()
      renderChips()
    } else if (s.element !== lastElement) {
      renderChips()
    }
    lastElement = s.element
  })
  settings.subscribe((s) => {
    fpsEl.hidden = !s.showFps
    renderSound()
  })
  renderSound()

  const s0 = game.get()
  lastCategory = s0.category
  lastElement = s0.element
  renderTabs()
  renderChips()
  renderTools()
  fpsEl.hidden = !settings.get().showFps

  return {
    fps(value) {
      if (!fpsEl.hidden) fpsEl.textContent = `${Math.round(value)} fps`
    },
  }
}

async function confirmClear(): Promise<void> {
  const choice = await showDialog({
    title: 'Clear everything?',
    message: 'This removes every particle and object from the world.',
    buttons: [{ label: 'Cancel' }, { label: 'Clear', primary: true }],
  })
  if (choice === 1) clearWorld()
}

export { confirmClear }

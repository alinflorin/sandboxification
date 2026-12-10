import { game } from '../game/state.ts'
import { h } from './dom.ts'
import { showDialog } from './dialog.ts'
import { confirmClear } from './hud.ts'
import { openSettings } from './settings-dialog.ts'
import { openSaves } from './saves-dialog.ts'

function button(label: string, onclick: () => void, primary = false) {
  return h(
    'button',
    { class: primary ? 'menu-btn primary' : 'menu-btn', type: 'button', onclick },
    label,
  )
}

function about(): void {
  void showDialog({
    title: 'About',
    message:
      'sandboxification is a WebGPU falling-sand sandbox built with Babylon.js and Havok. It runs fully offline once loaded.',
    buttons: [{ label: 'Close', primary: true }],
  })
}

/** Title screen and pause menu share one overlay; contents follow `game.screen`. */
export function createMenu(): void {
  const root = h('div', { id: 'menu', role: 'dialog', 'aria-modal': 'true' })
  document.body.append(root)

  function render() {
    const { screen } = game.get()
    root.hidden = screen === 'playing'
    if (screen === 'playing') return
    const title = screen === 'menu'
    root.replaceChildren(
      h(
        'div',
        { class: 'menu-card' },
        h('h1', {}, 'sandbox', h('span', {}, 'ification')),
        h('p', { class: 'tagline' }, title ? 'Pour, burn, melt, repeat.' : 'Paused'),
        h(
          'div',
          { class: 'menu-actions' },
          title
            ? button('Play', () => game.set({ screen: 'playing' }), true)
            : button('Resume', () => game.set({ screen: 'playing' }), true),
          button('Saves', openSaves),
          button('Settings', openSettings),
          title ? button('About', about) : button('Clear world', () => void confirmClear()),
          title ? null : button('Main menu', () => game.set({ screen: 'menu' })),
        ),
        h(
          'p',
          { class: 'hint' },
          'Space pause · / find element · V view · M mute · Ctrl+S quick save · Esc menu',
        ),
      ),
    )
    root.querySelector<HTMLButtonElement>('.primary')?.focus()
  }

  let prev = ''
  game.subscribe((s) => {
    if (s.screen !== prev) {
      prev = s.screen
      render()
    }
  })
  prev = game.get().screen
  render()
}

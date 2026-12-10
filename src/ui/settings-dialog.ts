import { defaultSettings, settings, UI_SCALE_RANGE } from '../game/settings.ts'
import { h } from './dom.ts'

let open = false

function toggle(label: string, key: 'showFps' | 'showBrushCursor' | 'sound') {
  const input = h('input', { type: 'checkbox' })
  input.checked = settings.get()[key]
  input.addEventListener('change', () => settings.set({ [key]: input.checked }))
  return h('label', { class: 'row' }, h('span', {}, label), input)
}

export function openSettings(): void {
  if (open) return
  open = true
  const dialog = h('dialog', { class: 'app-dialog settings-dialog', 'aria-label': 'Settings' })

  const scale = h('input', {
    type: 'range',
    min: UI_SCALE_RANGE.min,
    max: UI_SCALE_RANGE.max,
    step: 0.05,
  })
  scale.value = String(settings.get().uiScale)
  const scaleValue = h('output', {}, `${Math.round(settings.get().uiScale * 100)}%`)
  scale.addEventListener('input', () => {
    settings.set({ uiScale: Number(scale.value) })
    scaleValue.textContent = `${Math.round(Number(scale.value) * 100)}%`
  })

  const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05 })
  vol.value = String(settings.get().volume)
  vol.addEventListener('input', () => settings.set({ volume: Number(vol.value) }))

  dialog.append(
    h('h2', {}, 'Settings'),
    toggle('Sound', 'sound'),
    h('label', { class: 'row' }, h('span', {}, 'Volume'), vol),
    toggle('Show FPS', 'showFps'),
    toggle('Show brush outline', 'showBrushCursor'),
    h('label', { class: 'row' }, h('span', {}, 'Interface size'), scale, scaleValue),
    h(
      'div',
      { class: 'app-dialog-actions' },
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            settings.set({ ...defaultSettings })
            dialog.close()
            open = false
            openSettings()
          },
        },
        'Reset',
      ),
      h('button', { type: 'button', class: 'primary', onclick: () => dialog.close() }, 'Done'),
    ),
  )
  dialog.addEventListener('close', () => {
    open = false
    dialog.remove()
  })
  document.body.append(dialog)
  dialog.showModal()
}

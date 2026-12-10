import { exportFile, importFile, loadSlot, removeSlot, saveToSlot, slots } from '../game/persist.ts'
import { game } from '../game/state.ts'
import { h } from './dom.ts'

let open = false

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** Save slots: save the current world, load, delete, export to a file, import from a file. */
export function openSaves(): void {
  if (open) return
  open = true
  const dialog = h('dialog', { class: 'app-dialog saves-dialog', 'aria-label': 'Saves' })
  const list = h('div', { class: 'saves-list' })
  const nameInput = h('input', {
    type: 'text',
    placeholder: 'Name this world',
    maxlength: 40,
    'aria-label': 'Save name',
  })
  const fileInput = h('input', { type: 'file', accept: '.sbx', hidden: true })

  async function refresh() {
    const items = await slots()
    list.replaceChildren(
      ...(items.length
        ? items.map((s) =>
            h(
              'div',
              { class: 'save-row' },
              h(
                'div',
                { class: 'save-meta' },
                h('strong', {}, s.name),
                h(
                  'small',
                  {},
                  `${when(s.created)} · ${Math.max(1, Math.round(s.bytes / 1024))} KB`,
                ),
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'primary',
                  onclick: async () => {
                    await loadSlot(s.name)
                    dialog.close()
                    game.set({ screen: 'playing' })
                  },
                },
                'Load',
              ),
              h(
                'button',
                {
                  type: 'button',
                  onclick: async () => {
                    await removeSlot(s.name)
                    await refresh()
                  },
                },
                'Delete',
              ),
            ),
          )
        : [h('p', { class: 'save-empty' }, 'No saves yet.')]),
    )
  }

  async function save() {
    const name = nameInput.value.trim() || `World ${new Date().toLocaleTimeString()}`
    await saveToSlot(name)
    nameInput.value = ''
    await refresh()
  }
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void save()
  })
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]
    if (f) {
      await importFile(f)
      dialog.close()
      game.set({ screen: 'playing' })
    }
  })

  dialog.append(
    h('h2', {}, 'Saves'),
    h(
      'div',
      { class: 'save-new' },
      nameInput,
      h('button', { type: 'button', class: 'primary', onclick: () => void save() }, 'Save'),
    ),
    list,
    h(
      'div',
      { class: 'app-dialog-actions' },
      h('button', { type: 'button', onclick: () => fileInput.click() }, 'Import file…'),
      h('button', { type: 'button', onclick: () => void exportFile('world') }, 'Export file'),
      fileInput,
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Close'),
    ),
  )
  dialog.addEventListener('close', () => {
    open = false
    dialog.remove()
  })
  document.body.append(dialog)
  dialog.showModal()
  void refresh()
}

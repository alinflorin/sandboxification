import { selectElement } from '../game/state.ts'
import { searchElements } from '../sim/elements.ts'
import { h } from './dom.ts'

let open = false

/** Quick element picker (press /). Type to filter, arrows to move, Enter to pick, Esc to close. */
export function openSearch(): void {
  if (open) return
  open = true
  const dialog = h('dialog', { class: 'app-dialog search-dialog', 'aria-label': 'Find element' })
  const input = h('input', {
    type: 'search',
    placeholder: 'Find an element…',
    autocomplete: 'off',
    spellcheck: 'false',
  })
  const list = h('ul', { class: 'search-list', role: 'listbox' })
  let index = 0
  let results = searchElements('')

  const render = () => {
    list.replaceChildren(
      ...results.map((e, i) =>
        h(
          'li',
          {
            role: 'option',
            'aria-selected': String(i === index),
            style: { '--swatch': e.color },
            onclick: () => pick(i),
          },
          h('span', { class: 'swatch' }),
          h('span', { class: 'chip-name' }, e.name),
          h('small', {}, e.blurb),
        ),
      ),
    )
    list.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  const pick = (i: number) => {
    const e = results[i]
    if (e) selectElement(e.id)
    dialog.close()
  }

  input.addEventListener('input', () => {
    results = searchElements(input.value)
    index = 0
    render()
  })
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') index = Math.min(results.length - 1, index + 1)
    else if (ev.key === 'ArrowUp') index = Math.max(0, index - 1)
    else if (ev.key === 'Enter') return pick(index)
    else return
    ev.preventDefault()
    render()
  })

  dialog.append(input, list)
  dialog.addEventListener('close', () => {
    open = false
    dialog.remove()
  })
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) dialog.close()
  })
  document.body.append(dialog)
  render()
  dialog.showModal()
  input.focus()
}

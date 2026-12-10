type Child = Node | string | null | undefined | false

/** Tiny hyperscript helper: h('button', { class: 'x', onclick }, 'Label'). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false || v === null) continue
    if (k === 'class') el.className = String(v)
    else if (k.startsWith('on') && typeof v === 'function')
      el.addEventListener(k.slice(2), v as EventListener)
    else if (k === 'style' && typeof v === 'object')
      for (const [name, value] of Object.entries(v as Record<string, string>))
        el.style.setProperty(name, value)
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children) if (c) el.append(c)
  return el
}

const ICONS: Record<string, string> = {
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>',
  step: '<path d="M6 5v14l9-7zM17 5h2v14h-2z"/>',
  plus: '<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/>',
  minus: '<path d="M5 11h14v2H5z"/>',
  circle: '<circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/>',
  square:
    '<rect x="5" y="5" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"/>',
  trash: '<path d="M6 7h12l-1 13H7zM9 4h6l1 2H8zM4 6h16v1.5H4z"/>',
  menu: '<path d="M4 6h16v2H4zM4 11h16v2H4zM4 16h16v2H4z"/>',
  search:
    '<circle cx="10.5" cy="10.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m15 15 5 5" stroke="currentColor" stroke-width="2" fill="none"/>',
}

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const wrap = document.createElement('div')
  wrap.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">${ICONS[name]}</svg>`
  return wrap.firstElementChild as SVGSVGElement
}

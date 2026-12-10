export type ToastKind = 'info' | 'success' | 'warning'

export interface ToastOptions {
  kind?: ToastKind
  /** Auto-dismiss after this many ms. 0 keeps it until dismissed. Default 4000. */
  duration?: number
  /** Optional action button. */
  action?: { label: string; onClick: () => void }
}

function container(): HTMLElement {
  let el = document.querySelector<HTMLElement>('#toasts')
  if (!el) {
    el = document.createElement('div')
    el.id = 'toasts'
    el.setAttribute('role', 'status')
    el.setAttribute('aria-live', 'polite')
    document.body.append(el)
  }
  return el
}

/** Show a toast. Returns a function that dismisses it. */
export function toast(message: string, options: ToastOptions = {}): () => void {
  const { kind = 'info', duration = 4000, action } = options
  const el = document.createElement('div')
  el.className = `toast toast-${kind}`

  const text = document.createElement('span')
  text.textContent = message
  el.append(text)

  let timer: number | undefined
  const dismiss = () => {
    window.clearTimeout(timer)
    el.classList.add('toast-out')
    el.addEventListener('animationend', () => el.remove(), { once: true })
    // Safety net if animations are disabled (reduced motion).
    window.setTimeout(() => el.remove(), 400)
  }

  if (action) {
    const btn = document.createElement('button')
    btn.textContent = action.label
    btn.addEventListener('click', () => {
      action.onClick()
      dismiss()
    })
    el.append(btn)
  }

  const close = document.createElement('button')
  close.className = 'toast-close'
  close.setAttribute('aria-label', 'Dismiss')
  close.textContent = '×'
  close.addEventListener('click', dismiss)
  el.append(close)

  container().append(el)
  if (duration > 0) timer = window.setTimeout(dismiss, duration)
  return dismiss
}

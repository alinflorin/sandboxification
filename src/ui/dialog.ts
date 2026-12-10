export interface DialogButton {
  label: string
  /** Visually emphasised primary action. */
  primary?: boolean
  onClick?: () => void
}

export interface DialogOptions {
  title: string
  message: string
  buttons: DialogButton[]
}

/** Modal dialog built on the native <dialog> element. Resolves with the clicked button's index (-1 if dismissed). */
export function showDialog({ title, message, buttons }: DialogOptions): Promise<number> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog')
    dialog.className = 'app-dialog'

    const h = document.createElement('h2')
    h.textContent = title
    const p = document.createElement('p')
    p.textContent = message
    const row = document.createElement('div')
    row.className = 'app-dialog-actions'

    let result = -1
    buttons.forEach((b, i) => {
      const btn = document.createElement('button')
      btn.textContent = b.label
      if (b.primary) btn.className = 'primary'
      btn.addEventListener('click', () => {
        result = i
        dialog.close()
        b.onClick?.()
      })
      row.append(btn)
    })

    dialog.append(h, p, row)
    dialog.addEventListener('close', () => {
      dialog.remove()
      resolve(result)
    })
    document.body.append(dialog)
    dialog.showModal()
  })
}

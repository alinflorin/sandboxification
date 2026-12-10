import type { Scene } from '@babylonjs/core/scene'
import { toast } from './ui/toast.ts'

/**
 * Dev-only Babylon Inspector, toggled with F2. The whole module is tree-shaken
 * out of production builds (guarded by `import.meta.env.DEV` at the call site).
 */
export function setupDebug(scene: Scene): void {
  let token: { dispose(): void } | undefined
  window.addEventListener('keydown', async (e) => {
    if (e.key !== 'F2') return
    e.preventDefault()
    if (token) {
      token.dispose()
      token = undefined
      return
    }
    const { ShowInspector } = await import('@babylonjs/inspector')
    token = ShowInspector(scene)
  })
  toast('Dev: press F2 for the Babylon Inspector.')
}

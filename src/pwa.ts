import { registerSW } from 'virtual:pwa-register'
import { showDialog } from './ui/dialog.ts'
import { toast } from './ui/toast.ts'

/** The (non-standard, Chromium) install prompt event. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Registers the service worker and wires update / offline / install UX. */
export function setupPwa(): void {
  const updateSW = registerSW({
    immediate: true,
    onOfflineReady() {
      toast('Ready to play offline.', { kind: 'success', duration: 6000 })
    },
    onNeedRefresh() {
      void showDialog({
        title: 'Update available',
        message:
          'A new version of the game is ready. Reload now to update? Unsaved changes will be lost.',
        buttons: [
          { label: 'Later' },
          { label: 'Reload', primary: true, onClick: () => void updateSW(true) },
        ],
      })
    },
    onRegisterError(error) {
      console.error('Service worker registration failed', error)
      toast('Offline mode is unavailable.', { kind: 'warning' })
    },
  })

  // Connectivity: the game keeps working offline, so just inform.
  window.addEventListener('offline', () =>
    toast('You are offline. The game keeps working.', { kind: 'warning' }),
  )
  window.addEventListener('online', () => toast('Back online.', { kind: 'success' }))

  // Install prompt.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    const event = e as BeforeInstallPromptEvent
    toast('Install the game for a fullscreen, offline experience.', {
      duration: 12000,
      action: {
        label: 'Install',
        onClick: () => {
          void event.prompt()
        },
      },
    })
  })
  window.addEventListener('appinstalled', () => toast('Installed!', { kind: 'success' }))
}

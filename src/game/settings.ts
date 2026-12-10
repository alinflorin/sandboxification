import { createStore } from './store.ts'

export interface Settings {
  showFps: boolean
  showBrushCursor: boolean
  /** UI scale multiplier. */
  uiScale: number
}

export const defaultSettings: Settings = { showFps: false, showBrushCursor: true, uiScale: 1 }
export const UI_SCALE_RANGE = { min: 0.8, max: 1.5 } as const

const KEY = 'sandboxification:settings:v1'

/** Validates untrusted JSON (e.g. from localStorage); bad fields fall back to defaults. */
export function parseSettings(raw: string | null): Settings {
  if (!raw) return { ...defaultSettings }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ...defaultSettings }
  }
  if (typeof data !== 'object' || data === null) return { ...defaultSettings }
  const d = data as Record<string, unknown>
  const scale = typeof d.uiScale === 'number' && Number.isFinite(d.uiScale) ? d.uiScale : 1
  return {
    showFps: typeof d.showFps === 'boolean' ? d.showFps : defaultSettings.showFps,
    showBrushCursor:
      typeof d.showBrushCursor === 'boolean' ? d.showBrushCursor : defaultSettings.showBrushCursor,
    uiScale: Math.min(UI_SCALE_RANGE.max, Math.max(UI_SCALE_RANGE.min, scale)),
  }
}

function load(): Settings {
  try {
    return parseSettings(localStorage.getItem(KEY))
  } catch {
    return { ...defaultSettings }
  }
}

export const settings = createStore<Settings>(load())

settings.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // Storage unavailable (private mode / quota): settings just won't persist.
  }
})

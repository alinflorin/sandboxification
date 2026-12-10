import type { CategoryId } from '../sim/elements.ts'
import { getElement } from '../sim/elements.ts'
import { createStore } from './store.ts'

export type Screen = 'menu' | 'playing' | 'paused'
export type BrushShape = 'circle' | 'square'

export const SPEEDS = [0.5, 1, 2, 4] as const
export const MIN_BRUSH = 1
export const MAX_BRUSH = 64

export interface GameState {
  screen: Screen
  /** Simulation paused by the player (separate from the pause menu). */
  simPaused: boolean
  speed: (typeof SPEEDS)[number]
  brushSize: number
  brushShape: BrushShape
  category: CategoryId
  element: string
  /** Incremented to request one single simulation step while paused. */
  stepToken: number
  /** Incremented to request clearing the world. */
  clearToken: number
}

export const initialGameState: GameState = {
  screen: 'menu',
  simPaused: false,
  speed: 1,
  brushSize: 8,
  brushShape: 'circle',
  category: 'powder',
  element: 'sand',
  stepToken: 0,
  clearToken: 0,
}

export const game = createStore<GameState>({ ...initialGameState })

export function clampBrush(size: number): number {
  return Math.min(MAX_BRUSH, Math.max(MIN_BRUSH, Math.round(size)))
}

export function nextSpeed(speed: GameState['speed']): GameState['speed'] {
  return SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!
}

export function selectElement(id: string): void {
  const el = getElement(id)
  if (el) game.set({ element: el.id, category: el.category })
}

export function adjustBrush(delta: number): void {
  game.set({ brushSize: clampBrush(game.get().brushSize + delta) })
}

export function toggleSimPause(): void {
  game.set({ simPaused: !game.get().simPaused })
}

export function stepOnce(): void {
  const s = game.get()
  game.set({ simPaused: true, stepToken: s.stepToken + 1 })
}

export function clearWorld(): void {
  game.set({ clearToken: game.get().clearToken + 1 })
}

/** Minimal typed observable store. No dependencies; used for game and settings state. */
export interface Store<T extends object> {
  get(): Readonly<T>
  set(patch: Partial<T>): void
  subscribe(fn: (state: Readonly<T>, prev: Readonly<T>) => void): () => void
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial
  const subs = new Set<(s: Readonly<T>, p: Readonly<T>) => void>()
  return {
    get: () => state,
    set(patch) {
      const prev = state
      const next = { ...state, ...patch }
      if ((Object.keys(patch) as (keyof T)[]).every((k) => Object.is(prev[k], next[k]))) return
      state = next
      for (const fn of subs) fn(state, prev)
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

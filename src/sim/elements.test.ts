import { describe, expect, it } from 'vitest'
import { CATEGORIES, ELEMENTS, elementsIn, getElement, searchElements } from './elements.ts'

describe('elements', () => {
  it('has unique ids and valid categories', () => {
    expect(new Set(ELEMENTS.map((e) => e.id)).size).toBe(ELEMENTS.length)
    const cats = new Set(CATEGORIES.map((c) => c.id))
    for (const e of ELEMENTS) expect(cats.has(e.category)).toBe(true)
  })

  it('every category has at least one element', () => {
    for (const c of CATEGORIES) expect(elementsIn(c.id).length).toBeGreaterThan(0)
  })

  it('looks up by id', () => {
    expect(getElement('sand')?.name).toBe('Sand')
    expect(getElement('nope')).toBeUndefined()
  })

  it('searches with prefix matches first', () => {
    expect(
      searchElements('sa')
        .map((e) => e.id)
        .slice(0, 2),
    ).toEqual(['sand', 'salt'])
    expect(searchElements('zzzz')).toEqual([])
    expect(searchElements('').length).toBe(ELEMENTS.length)
  })
})

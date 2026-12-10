/**
 * Element catalogue: UI data plus the physical properties the GPU simulation uses.
 * Temperatures are in Kelvin. Densities are signed and relative to air (0): positive sinks,
 * negative rises. `air` is an implicit element with sim id 0 and is never listed here.
 */

export type CategoryId = 'powder' | 'liquid' | 'gas' | 'solid' | 'energy' | 'rigid' | 'tool'
export type SimKind = 'powder' | 'liquid' | 'gas' | 'solid'

export interface Category {
  id: CategoryId
  name: string
}

export interface SimProps {
  kind: SimKind
  /** Signed density relative to air (-8..+16). Heavier things sink through lighter ones. */
  density: number
  /** Chance per step (0..1) that the particle may move at all. Low = viscous. Default 1. */
  mobility?: number
  /** Heat conductivity 0..1. */
  conduct: number
  /** Thermal mass relative to sand (default 1): high = slow to heat up or cool down. */
  heatCap?: number
  /** Temperature in K when painted. */
  temp: number
  /** Above this temperature, turn into the target element id ('air' = vanish). */
  hot?: readonly [kelvin: number, target: string]
  /** Below this temperature, turn into the target element id. */
  cold?: readonly [kelvin: number, target: string]
  /** Per-step chance (0..1, resolution 1/4096) of turning into the target. */
  decay?: readonly [target: string, chance: number]
  /** Keep the temperature at or above `min` / at or below `max` (heaters, flames). */
  hold?: { min?: number; max?: number }
  /** Light emission 0..1: drives the glow halo. */
  glow?: number
  /** Chance a brush stroke fills a cell (spray feel for loose matter). Default depends on kind. */
  fill?: number
}

export interface ElementDef {
  id: string
  name: string
  category: CategoryId
  /** CSS colour, also the simulation colour. */
  color: string
  blurb: string
  /** Absent for tools that are not simulated (box, eraser). */
  sim?: SimProps
}

export const CATEGORIES: readonly Category[] = [
  { id: 'powder', name: 'Powders' },
  { id: 'liquid', name: 'Liquids' },
  { id: 'gas', name: 'Gases' },
  { id: 'solid', name: 'Solids' },
  { id: 'energy', name: 'Energy' },
  { id: 'rigid', name: 'Rigid' },
  { id: 'tool', name: 'Tools' },
]

export const ELEMENTS: readonly ElementDef[] = [
  // --- powders ---
  {
    id: 'sand',
    name: 'Sand',
    category: 'powder',
    color: '#e3bb68',
    blurb: 'Piles up. Fuses to glass in extreme heat.',
    sim: {
      kind: 'powder',
      heatCap: 1.2,

      density: 10,
      conduct: 0.3,
      temp: 293,
      hot: [1650, 'glass'],
      fill: 0.5,
    },
  },
  {
    id: 'gravel',
    name: 'Gravel',
    category: 'powder',
    color: '#8b8882',
    blurb: 'Heavy grit that sinks through sand.',
    sim: { kind: 'powder', heatCap: 1.4, density: 11, conduct: 0.35, temp: 293, fill: 0.5 },
  },
  {
    id: 'ash',
    name: 'Ash',
    category: 'powder',
    color: '#9c9a98',
    blurb: 'Light dust. Floats on water.',
    sim: { kind: 'powder', density: 5, mobility: 0.9, conduct: 0.15, temp: 293, fill: 0.5 },
  },
  {
    id: 'salt',
    name: 'Salt',
    category: 'powder',
    color: '#f3eee6',
    blurb: 'Dissolves into water, making brine.',
    sim: { kind: 'powder', density: 9, conduct: 0.3, temp: 293, fill: 0.5 },
  },
  {
    id: 'lumen',
    name: 'Lumen',
    category: 'powder',
    color: '#6dffd2',
    blurb: 'Glowing dust that lights up its surroundings.',
    sim: {
      kind: 'powder',
      density: 7,
      mobility: 0.9,
      conduct: 0.2,
      temp: 293,
      glow: 0.85,
      fill: 0.5,
    },
  },
  {
    id: 'frost',
    name: 'Frost',
    category: 'powder',
    color: '#d9f3ff',
    blurb: 'Ice-cold crystals. Chills whatever they touch.',
    sim: {
      kind: 'powder',
      heatCap: 1.2,

      density: 4,
      mobility: 0.9,
      conduct: 0.8,
      temp: 200,
      hot: [278, 'water'],
      glow: 0.18,
      fill: 0.5,
    },
  },
  {
    id: 'ember',
    name: 'Ember',
    category: 'powder',
    color: '#ff7a2a',
    blurb: 'Glowing coals. Ignite fuel, then crumble to ash.',
    sim: {
      kind: 'powder',
      heatCap: 1.5,

      density: 6,
      conduct: 0.45,
      temp: 950,
      decay: ['ash', 14 / 4096],
      glow: 0.9,
      fill: 0.5,
    },
  },
  // --- liquids ---
  {
    id: 'water',
    name: 'Water',
    category: 'liquid',
    color: '#3b82f0',
    blurb: 'Flows, freezes and boils.',
    sim: {
      kind: 'liquid',
      heatCap: 3,

      density: 6,
      conduct: 0.55,
      temp: 290,
      hot: [373, 'steam'],
      cold: [273, 'ice'],
      fill: 0.8,
    },
  },
  {
    id: 'saltwater',
    name: 'Brine',
    category: 'liquid',
    color: '#4d9fcf',
    blurb: 'Salty water. Freezes later than fresh water.',
    sim: {
      kind: 'liquid',
      heatCap: 2.8,

      density: 7,
      conduct: 0.55,
      temp: 290,
      hot: [376, 'steam'],
      cold: [262, 'ice'],
      fill: 0.8,
    },
  },
  {
    id: 'oil',
    name: 'Oil',
    category: 'liquid',
    color: '#5b4630',
    blurb: 'Floats on water. Very flammable.',
    sim: {
      kind: 'liquid',
      heatCap: 1.6,

      density: 4,
      mobility: 0.85,
      conduct: 0.3,
      temp: 293,
      hot: [460, 'fire'],
      fill: 0.8,
    },
  },
  {
    id: 'lava',
    name: 'Lava',
    category: 'liquid',
    color: '#ff5a1f',
    blurb: 'Molten rock. Cools to stone and boils water.',
    sim: {
      kind: 'liquid',
      heatCap: 8,

      density: 12,
      mobility: 0.18,
      conduct: 0.7,
      temp: 1900,
      cold: [1000, 'stone'],
      glow: 1,
      fill: 1,
    },
  },
  {
    id: 'acid',
    name: 'Acid',
    category: 'liquid',
    color: '#a3e635',
    blurb: 'Eats most solids and powders.',
    sim: {
      kind: 'liquid',
      heatCap: 1.5,

      density: 7,
      conduct: 0.5,
      temp: 293,
      glow: 0.25,
      fill: 0.8,
    },
  },
  {
    id: 'gel',
    name: 'Gel',
    category: 'liquid',
    color: '#b36bff',
    blurb: 'Thick, wobbly goo that barely flows.',
    sim: {
      kind: 'liquid',
      heatCap: 2,

      density: 6,
      mobility: 0.1,
      conduct: 0.2,
      temp: 293,
      hot: [450, 'smoke'],
      glow: 0.22,
      fill: 0.8,
    },
  },
  {
    id: 'argent',
    name: 'Argent',
    category: 'liquid',
    color: '#cfd8e6',
    blurb: 'Liquid metal. Extremely dense, spreads heat fast.',
    sim: {
      kind: 'liquid',
      heatCap: 0.6,

      density: 15,
      mobility: 0.8,
      conduct: 1,
      temp: 293,
      fill: 0.8,
    },
  },
  // --- gases ---
  {
    id: 'steam',
    name: 'Steam',
    category: 'gas',
    color: '#d4e3f0',
    blurb: 'Rises, cools and condenses back to water.',
    sim: {
      kind: 'gas',
      heatCap: 0.5,

      density: -3,
      mobility: 0.7,
      conduct: 0.15,
      temp: 380,
      cold: [372, 'water'],
      fill: 0.35,
    },
  },
  {
    id: 'smoke',
    name: 'Smoke',
    category: 'gas',
    color: '#4e535c',
    blurb: 'Drifts up and slowly fades.',
    sim: {
      kind: 'gas',
      heatCap: 0.4,

      density: -2,
      mobility: 0.6,
      conduct: 0.08,
      temp: 330,
      decay: ['air', 8 / 4096],
      fill: 0.35,
    },
  },
  {
    id: 'aether',
    name: 'Aether',
    category: 'gas',
    color: '#c58cff',
    blurb: 'Weightless, glowing vapour that climbs fast.',
    sim: {
      kind: 'gas',
      heatCap: 0.4,

      density: -7,
      mobility: 0.55,
      conduct: 0.1,
      temp: 293,
      decay: ['air', 5 / 4096],
      glow: 0.7,
      fill: 0.35,
    },
  },
  // --- solids ---
  {
    id: 'stone',
    name: 'Stone',
    category: 'solid',
    color: '#6a6d75',
    blurb: 'Immovable wall. Melts at extreme heat.',
    sim: {
      kind: 'solid',
      heatCap: 2,

      density: 20,
      conduct: 0.6,
      temp: 293,
      hot: [1800, 'lava'],
      fill: 1,
    },
  },
  {
    id: 'wood',
    name: 'Wood',
    category: 'solid',
    color: '#8c5a2b',
    blurb: 'Sturdy but flammable.',
    sim: {
      kind: 'solid',
      heatCap: 1.6,

      density: 20,
      conduct: 0.35,
      temp: 293,
      hot: [570, 'fire'],
      fill: 1,
    },
  },
  {
    id: 'glass',
    name: 'Glass',
    category: 'solid',
    color: '#9fd9e8',
    blurb: 'Clear and brittle. Melts only in extreme heat.',
    sim: {
      kind: 'solid',
      heatCap: 1.5,

      density: 20,
      conduct: 0.4,
      temp: 293,
      hot: [2200, 'lava'],
      glow: 0.05,
      fill: 1,
    },
  },
  {
    id: 'ice',
    name: 'Ice',
    category: 'solid',
    color: '#b5e3ff',
    blurb: 'Melts into water above freezing.',
    sim: {
      kind: 'solid',
      heatCap: 2.2,

      density: 20,
      conduct: 0.5,
      temp: 255,
      hot: [274, 'water'],
      glow: 0.1,
      fill: 1,
    },
  },
  {
    id: 'moss',
    name: 'Moss',
    category: 'solid',
    color: '#4fae5b',
    blurb: 'Alive. Spreads by soaking up water.',
    sim: {
      kind: 'solid',
      heatCap: 1.4,

      density: 20,
      conduct: 0.25,
      temp: 293,
      hot: [520, 'fire'],
      fill: 0.9,
    },
  },
  {
    id: 'void',
    name: 'Void',
    category: 'solid',
    color: '#1a0f2e',
    blurb: 'Erases anything that touches it.',
    sim: { kind: 'solid', density: 20, conduct: 0, temp: 293, glow: 0.3, fill: 1 },
  },
  // --- energy ---
  {
    id: 'fire',
    name: 'Fire',
    category: 'energy',
    color: '#ffb02e',
    blurb: 'Hot flames. Spreads to anything flammable.',
    sim: {
      kind: 'gas',
      heatCap: 0.6,

      density: -4,
      mobility: 0.35,
      conduct: 0.9,
      temp: 900,
      decay: ['smoke', 20 / 4096],
      hold: { min: 850 },
      glow: 1,
      fill: 0.5,
    },
  },
  {
    id: 'spark',
    name: 'Spark',
    category: 'energy',
    color: '#fff27a',
    blurb: 'A brief, searing flash of heat.',
    sim: {
      kind: 'solid',
      heatCap: 0.5,

      density: 20,
      conduct: 0.9,
      temp: 1200,
      decay: ['air', 100 / 4096],
      hold: { min: 1100 },
      glow: 1,
      fill: 0.5,
    },
  },
  {
    id: 'heater',
    name: 'Heater',
    category: 'energy',
    color: '#e5533d',
    blurb: 'A block that stays red hot.',
    sim: {
      kind: 'solid',
      heatCap: 8,

      density: 20,
      conduct: 1,
      temp: 1200,
      hold: { min: 1200 },
      glow: 0.6,
      fill: 1,
    },
  },
  {
    id: 'freezer',
    name: 'Freezer',
    category: 'energy',
    color: '#4cc9f0',
    blurb: 'A block that stays deep-freeze cold.',
    sim: {
      kind: 'solid',
      heatCap: 8,

      density: 20,
      conduct: 1,
      temp: 170,
      hold: { max: 170 },
      glow: 0.3,
      fill: 1,
    },
  },
  // --- rigid / tools ---
  {
    id: 'box',
    name: 'Box',
    category: 'rigid',
    color: '#c77dff',
    blurb: 'A physics crate (Havok).',
  },
  {
    id: 'eraser',
    name: 'Eraser',
    category: 'tool',
    color: '#ff4d6d',
    blurb: 'Removes everything.',
  },
]

const BY_ID = new Map(ELEMENTS.map((e) => [e.id, e]))

export function getElement(id: string): ElementDef | undefined {
  return BY_ID.get(id)
}

export function elementsIn(category: CategoryId): ElementDef[] {
  return ELEMENTS.filter((e) => e.category === category)
}

/** Case-insensitive search by name, id or category; prefix matches rank first. */
export function searchElements(query: string): ElementDef[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...ELEMENTS]
  const score = (e: ElementDef): number => {
    const name = e.name.toLowerCase()
    if (name.startsWith(q) || e.id.startsWith(q)) return 0
    if (name.includes(q)) return 1
    if (e.category.startsWith(q)) return 2
    if (e.blurb.toLowerCase().includes(q)) return 3
    return -1
  }
  return ELEMENTS.map((e) => ({ e, s: score(e) }))
    .filter((x) => x.s >= 0)
    .toSorted((a, b) => a.s - b.s)
    .map((x) => x.e)
}

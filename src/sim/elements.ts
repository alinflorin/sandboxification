import { TPT_ELEMENTS, WALL_ELEMENTS } from './elements-tpt.ts'

/**
 * Element catalogue: UI data plus the physical properties the GPU simulation uses.
 * Temperatures are in Kelvin. Densities are signed and relative to air (0): positive sinks,
 * negative rises. `air` is an implicit element with sim id 0 and is never listed here.
 */

export type CategoryId =
  | 'powder'
  | 'liquid'
  | 'gas'
  | 'solid'
  | 'energy'
  | 'circuit'
  | 'force'
  | 'rigid'
  | 'wall'
  | 'tool'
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
  /** Pressure emitted into the air each step (-1..1). Positive pushes air out, negative sucks in. */
  pressure?: number
  /** Wind blown into the air each step as [x, y] (-1..1; y is up in the UI sense). */
  wind?: readonly [x: number, y: number]
  /** Above this air pressure the cell turns into the target element (shatter, detonate). */
  burst?: readonly [pressure: number, target: string]
  /** Solid that still lets air and wind through (grates, fans). */
  porous?: boolean
  /** Electricity. `wire` passes sparks on, `source` emits them forever, `load` takes them and
   * glows without passing them on (lamps). */
  electric?: 'wire' | 'source' | 'load'
  /** Kelvin added every step while a spark runs through this element (resistive heating). */
  joule?: number
  /** Next to a live wire, this element turns into the target with the given chance per step. */
  shock?: readonly [target: string, chance: number]
  /** A wire that only conducts while at least this hot (thermal switch). */
  gate?: number
  /** Diode: only passes sparks in this direction (it takes them from the opposite side). */
  diode?: 'up' | 'down' | 'left' | 'right'
  /** Control wire: its sparks flip neighbouring switches (see `flip`). */
  ctrl?: boolean
  /** Becomes this element when a control wire next to it sparks (stateful switch). */
  flip?: string
  /** Air next to this element turns into it with this chance per step, biased downwards (lightning). */
  grow?: number
  /** Photons bend when they enter or leave this element (glass, prisms). */
  refract?: boolean
  /** Photons bounce off this element. */
  mirror?: boolean
  /** Stores an element id (its "ctype") in the colour-seed byte; see `behave`. */
  ctype?: boolean
  /** Photon colour filter: only the colours in this mask pass (1 red, 2 green, 4 blue). */
  filter?: number
  /** Emits particles. `powered` emitters only fire while a spark runs through them. */
  emit?: {
    kind: ParticleKind
    /** Chance per step (0..1). */
    rate: number
    dir?: 'random' | 'right' | 'left' | 'up' | 'down'
    powered?: boolean
    /** Cells per step (default 1). */
    speed?: number
    /** Photon colour mask (1 red, 2 green, 4 blue; default white). */
    color?: number
  }
  /** Special behaviour (clone, portal, sensor...). */
  behave?: Behave
  /** Only acts while a spark runs through it (powered clone, converter...). */
  powered?: boolean
  /** Sensor threshold (K or pressure) or other per-behaviour number. */
  param?: number
  /** Gravity source strength for Newtonian gravity (signed; 0 = from density). */
  mass?: number
  /** What a neutron does here: chance for fast and slow neutrons, neutrons released, heat. */
  fission?: { fast: number; slow: number; neutrons: number; heat: number; to?: string }
  /** Particles that touch this element are absorbed. */
  absorbs?: boolean
}

export type ParticleKind = 'photon' | 'neutron' | 'electron' | 'proton'
export type Behave =
  | 'clone'
  | 'convert'
  | 'portal-in'
  | 'portal-out'
  | 'wifi'
  | 'delay'
  | 'detect'
  | 'temp-sense'
  | 'pressure-sense'
  | 'light-sense'
  | 'tesla'
  | 'pump'
  | 'power-void'
  | 'accel'
  | 'decel'

export interface ElementDef {
  id: string
  name: string
  category: CategoryId
  /** CSS colour, also the simulation colour. */
  color: string
  blurb: string
  /** Absent for tools that are not simulated (box, eraser). */
  sim?: SimProps
  /** Not listed in the dock (still searchable by id): the second state of a switch. */
  hidden?: boolean
  /** A wall type (see `walls.ts`): painted into the wall layer, not the cell grid. */
  wall?: number
  /** Painting spawns fast particles of this kind. */
  particle?: ParticleKind
}

export const CATEGORIES: readonly Category[] = [
  { id: 'powder', name: 'Powders' },
  { id: 'liquid', name: 'Liquids' },
  { id: 'gas', name: 'Gases' },
  { id: 'solid', name: 'Solids' },
  { id: 'energy', name: 'Energy' },
  { id: 'circuit', name: 'Circuits' },
  { id: 'force', name: 'Forces' },
  { id: 'rigid', name: 'Rigid' },
  { id: 'wall', name: 'Walls' },
  { id: 'tool', name: 'Tools' },
]

const BASE_ELEMENTS: readonly ElementDef[] = [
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
      shock: ['hydrogen', 0.012],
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
      shock: ['hydrogen', 0.04],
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
      shock: ['fire', 0.2],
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
      burst: [110, 'gravel'],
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
      refract: true,
      burst: [26, 'shards'],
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
      refract: true,
      fill: 1,
      burst: [20, 'frost'],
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
  {
    id: 'shards',
    name: 'Shards',
    category: 'powder',
    color: '#bfe9f2',
    blurb: 'Sharp glass fragments. Melts back into glass.',
    sim: {
      kind: 'powder',
      density: 11,
      conduct: 0.35,
      temp: 293,
      hot: [1500, 'glass'],
      glow: 0.04,
      fill: 0.5,
    },
  },
  {
    id: 'boomdust',
    name: 'Boomdust',
    category: 'powder',
    color: '#5c4a3a',
    blurb: 'Volatile grit. Detonates when hot or squeezed.',
    sim: {
      shock: ['blast', 1],
      kind: 'powder',
      density: 9,
      conduct: 0.25,
      temp: 293,
      hot: [520, 'blast'],
      burst: [14, 'blast'],
      fill: 0.5,
    },
  },
  {
    id: 'nitrogel',
    name: 'Nitrogel',
    category: 'liquid',
    color: '#d9f26b',
    blurb: 'Shock-sensitive liquid. A pressure wave sets it off, so blasts chain.',
    sim: {
      shock: ['blast', 1],
      kind: 'liquid',
      density: 7,
      mobility: 0.6,
      conduct: 0.3,
      temp: 293,
      hot: [430, 'blast'],
      burst: [7, 'blast'],
      glow: 0.08,
      fill: 0.6,
    },
  },
  {
    id: 'bedrock',
    name: 'Bedrock',
    category: 'solid',
    color: '#2f3038',
    blurb: 'Indestructible wall. Nothing dissolves, melts or bursts it.',
    sim: { kind: 'solid', heatCap: 40, density: 30, conduct: 0.02, temp: 293, fill: 1 },
  },
  {
    id: 'steel',
    name: 'Steel',
    category: 'solid',
    color: '#aeb7c4',
    blurb: 'Conducts heat superbly and holds against blasts.',
    sim: {
      kind: 'solid',
      heatCap: 2.5,
      density: 24,
      conduct: 0.95,
      temp: 293,
      hot: [1750, 'lava'],
      burst: [220, 'gravel'],
      electric: 'wire',
      fill: 1,
    },
  },
  {
    id: 'brick',
    name: 'Brick',
    category: 'solid',
    color: '#b5573e',
    blurb: 'Sturdy wall that cracks to gravel under extreme pressure.',
    sim: {
      kind: 'solid',
      heatCap: 2.5,
      density: 21,
      conduct: 0.25,
      temp: 293,
      hot: [1900, 'lava'],
      burst: [150, 'gravel'],
      fill: 1,
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    category: 'solid',
    color: '#241a33',
    blurb: 'Volcanic glass, born when lava meets water.',
    sim: {
      kind: 'solid',
      heatCap: 2,
      density: 21,
      conduct: 0.3,
      temp: 293,
      hot: [1700, 'lava'],
      burst: [60, 'shards'],
      glow: 0.03,
      fill: 1,
    },
  },
  {
    id: 'grate',
    name: 'Grate',
    category: 'solid',
    color: '#7d8590',
    blurb: 'A mesh wall: holds back matter but lets air and wind through.',
    sim: {
      kind: 'solid',
      heatCap: 1.5,
      density: 22,
      conduct: 0.7,
      temp: 293,
      hot: [1700, 'lava'],
      porous: true,
      fill: 1,
    },
  },
  // --- circuits ---
  {
    id: 'wire',
    name: 'Copper',
    category: 'circuit',
    color: '#c9773e',
    blurb: 'Conducts sparks. A pulse runs along it, then it needs a moment to recover.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.9,
      temp: 293,
      hot: [1350, 'lava'],
      electric: 'wire',
      fill: 1,
    },
  },
  {
    id: 'battery',
    name: 'Battery',
    category: 'circuit',
    color: '#3b9c63',
    blurb: 'Pulses sparks into any wire it touches, again and again.',
    sim: {
      kind: 'solid',
      heatCap: 3,
      density: 23,
      conduct: 0.2,
      temp: 293,
      electric: 'source',
      glow: 0.12,
      fill: 1,
    },
  },
  {
    id: 'lamp',
    name: 'Lamp',
    category: 'circuit',
    color: '#9a8f6a',
    blurb: 'Lights up while sparks reach it.',
    sim: {
      kind: 'solid',
      heatCap: 1,
      density: 21,
      conduct: 0.3,
      temp: 293,
      electric: 'load',
      emit: { kind: 'photon', rate: 0.06, powered: true, speed: 1.2 },
      hot: [1400, 'glass'],
      fill: 1,
    },
  },
  {
    id: 'filament',
    name: 'Filament',
    category: 'circuit',
    color: '#8a6f5e',
    blurb: 'A resistive wire: it heats up fast when current passes. Lights fires, boils water.',
    sim: {
      kind: 'solid',
      heatCap: 0.5,
      density: 23,
      conduct: 0.5,
      temp: 293,
      electric: 'wire',
      joule: 60,
      hot: [2400, 'smoke'],
      fill: 1,
    },
  },
  {
    id: 'thermoswitch',
    name: 'Thermal switch',
    category: 'circuit',
    color: '#8a6fc4',
    blurb: 'A wire that only conducts once it is warm (above about 360 K).',
    sim: {
      kind: 'solid',
      heatCap: 0.8,
      density: 23,
      conduct: 0.8,
      temp: 293,
      electric: 'wire',
      gate: 360,
      hot: [1500, 'lava'],
      fill: 1,
    },
  },
  {
    id: 'ctrlwire',
    name: 'Signal wire',
    category: 'circuit',
    color: '#4fb3c9',
    blurb: 'Carries sparks like copper, and each pulse flips any Switch it touches.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.9,
      temp: 293,
      hot: [1350, 'lava'],
      electric: 'wire',
      ctrl: true,
      fill: 1,
    },
  },
  {
    id: 'switch',
    name: 'Switch',
    category: 'circuit',
    color: '#8c4a4a',
    blurb:
      'A latch. Off: blocks current. A pulse from a Signal wire flips it; again flips it back.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.5,
      temp: 293,
      hot: [1400, 'lava'],
      flip: 'switch-on',
      fill: 1,
    },
  },
  {
    id: 'switch-on',
    name: 'Switch (on)',
    category: 'circuit',
    hidden: true,
    color: '#4ac26b',
    blurb: 'A latched-on switch: conducts like copper until flipped back.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.5,
      temp: 293,
      hot: [1400, 'lava'],
      electric: 'wire',
      flip: 'switch',
      glow: 0.06,
      fill: 1,
    },
  },
  {
    id: 'diode-right',
    name: 'Diode →',
    category: 'circuit',
    color: '#d8b04a',
    blurb: 'One-way wire: sparks enter on the left and leave on the right, never back.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.7,
      temp: 293,
      hot: [1400, 'lava'],
      electric: 'wire',
      diode: 'right',
      fill: 1,
    },
  },
  {
    id: 'diode-left',
    name: 'Diode ←',
    category: 'circuit',
    color: '#d8b04a',
    blurb: 'One-way wire pointing left.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.7,
      temp: 293,
      hot: [1400, 'lava'],
      electric: 'wire',
      diode: 'left',
      fill: 1,
    },
  },
  {
    id: 'diode-up',
    name: 'Diode ↑',
    category: 'circuit',
    color: '#d8b04a',
    blurb: 'One-way wire pointing up.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.7,
      temp: 293,
      hot: [1400, 'lava'],
      electric: 'wire',
      diode: 'up',
      fill: 1,
    },
  },
  {
    id: 'diode-down',
    name: 'Diode ↓',
    category: 'circuit',
    color: '#d8b04a',
    blurb: 'One-way wire pointing down.',
    sim: {
      kind: 'solid',
      heatCap: 1.2,
      density: 23,
      conduct: 0.7,
      temp: 293,
      hot: [1400, 'lava'],
      electric: 'wire',
      diode: 'down',
      fill: 1,
    },
  },
  {
    id: 'bolt',
    name: 'Lightning',
    category: 'circuit',
    color: '#dfe9ff',
    blurb:
      'Paint a dot high up: a branching bolt strikes downwards, sparking wires and igniting things.',
    sim: {
      kind: 'solid',
      heatCap: 0.3,
      density: 23,
      conduct: 0.9,
      temp: 3000,
      electric: 'source',
      hold: { min: 2600 },
      decay: ['air', 80 / 4096],
      grow: 0.95,
      pressure: 0.3,
      glow: 1,
      fill: 1,
    },
  },
  {
    id: 'hydrogen',
    name: 'Hydrogen',
    category: 'gas',
    color: '#bfe6ff',
    blurb: 'Very light gas from splitting water with current. Burns fiercely.',
    sim: {
      kind: 'gas',
      heatCap: 0.4,
      density: -9,
      mobility: 0.9,
      conduct: 0.15,
      temp: 293,
      hot: [820, 'fire'],
      fill: 0.4,
    },
  },
  // --- forces ---
  {
    id: 'blast',
    name: 'Blast',
    category: 'force',
    color: '#fff1b8',
    blurb: 'A burst of expanding gas. Flings everything outward.',
    sim: {
      kind: 'gas',
      heatCap: 0.5,
      density: -6,
      mobility: 0.6,
      conduct: 0.9,
      temp: 1500,
      decay: ['fire', 420 / 4096],
      hold: { min: 1200 },
      pressure: 0.6,
      glow: 1,
      fill: 0.6,
    },
  },
  {
    id: 'compressor',
    name: 'Compressor',
    category: 'force',
    color: '#d8742f',
    blurb: 'Pumps pressure into the air around it.',
    sim: {
      kind: 'solid',
      heatCap: 6,
      density: 24,
      conduct: 0.3,
      temp: 293,
      pressure: 0.35,
      fill: 1,
    },
  },
  {
    id: 'intake',
    name: 'Intake',
    category: 'force',
    color: '#4a7fd0',
    blurb: 'Draws air in and drops the pressure around it.',
    sim: {
      kind: 'solid',
      heatCap: 6,
      density: 24,
      conduct: 0.3,
      temp: 293,
      pressure: -0.35,
      fill: 1,
    },
  },
  {
    id: 'fan-up',
    name: 'Fan ↑',
    category: 'force',
    color: '#58c4a0',
    blurb: 'Blows a steady wind upward.',
    sim: {
      kind: 'solid',
      heatCap: 4,
      density: 22,
      conduct: 0.3,
      temp: 293,
      wind: [0, 1],
      porous: true,
      fill: 1,
    },
  },
  {
    id: 'fan-down',
    name: 'Fan ↓',
    category: 'force',
    color: '#58b0c4',
    blurb: 'Blows a steady wind downward.',
    sim: {
      kind: 'solid',
      heatCap: 4,
      density: 22,
      conduct: 0.3,
      temp: 293,
      wind: [0, -1],
      porous: true,
      fill: 1,
    },
  },
  {
    id: 'fan-left',
    name: 'Fan ←',
    category: 'force',
    color: '#8fc458',
    blurb: 'Blows a steady wind to the left.',
    sim: {
      kind: 'solid',
      heatCap: 4,
      density: 22,
      conduct: 0.3,
      temp: 293,
      wind: [-1, 0],
      porous: true,
      fill: 1,
    },
  },
  {
    id: 'fan-right',
    name: 'Fan →',
    category: 'force',
    color: '#c4b458',
    blurb: 'Blows a steady wind to the right.',
    sim: {
      kind: 'solid',
      heatCap: 4,
      density: 22,
      conduct: 0.3,
      temp: 293,
      wind: [1, 0],
      porous: true,
      fill: 1,
    },
  },
  // --- rigid / tools ---
  {
    id: 'coal',
    name: 'Coal',
    category: 'powder',
    color: '#2b2b32',
    blurb: 'Black fuel. Smoulders into embers once it gets hot enough.',
    sim: {
      kind: 'powder',
      heatCap: 1.4,
      density: 8,
      conduct: 0.25,
      temp: 293,
      hot: [640, 'ember'],
      fill: 0.6,
    },
  },
  {
    id: 'thermite',
    name: 'Thermite',
    category: 'powder',
    color: '#a2573a',
    blurb: 'Grey-red grit that, once lit, burns hotter than anything. Leaves lava.',
    sim: {
      kind: 'powder',
      density: 11,
      conduct: 0.3,
      temp: 293,
      hot: [720, 'slag'],
      fill: 0.5,
    },
  },
  {
    id: 'slag',
    name: 'Slag',
    category: 'liquid',
    color: '#ffb347',
    blurb:
      'The white-hot flash of burning thermite. Melts through almost everything, then settles as lava.',
    sim: {
      kind: 'liquid',
      heatCap: 1,
      density: 13,
      mobility: 0.5,
      conduct: 0.9,
      temp: 2400,
      hold: { min: 2400 },
      decay: ['lava', 45 / 4096],
      glow: 1,
      fill: 0.6,
    },
  },
  {
    id: 'dryice',
    name: 'Dry ice',
    category: 'powder',
    color: '#cfe8f2',
    blurb: 'Bitterly cold. Sublimates into heavy CO2 gas as it warms.',
    sim: {
      kind: 'powder',
      heatCap: 0.8,
      density: 4,
      conduct: 0.3,
      temp: 195,
      hot: [210, 'co2'],
      fill: 0.5,
    },
  },
  {
    id: 'co2',
    name: 'CO2',
    category: 'gas',
    color: '#9fb0b8',
    blurb: 'Heavy gas that pools in low places and smothers flames.',
    sim: {
      kind: 'gas',
      heatCap: 0.4,
      density: 3,
      mobility: 0.6,
      conduct: 0.05,
      temp: 250,
      decay: ['air', 3 / 4096],
      fill: 0.35,
    },
  },
  {
    id: 'clay',
    name: 'Clay',
    category: 'powder',
    color: '#b7795a',
    blurb: 'Turns to mud when wet.',
    sim: {
      kind: 'powder',
      heatCap: 1.2,
      density: 7,
      conduct: 0.3,
      temp: 293,
      fill: 0.6,
    },
  },
  {
    id: 'mud',
    name: 'Mud',
    category: 'liquid',
    color: '#6b4a32',
    blurb: 'Thick and slow. Bake it hot and it becomes brick.',
    sim: {
      kind: 'liquid',
      heatCap: 1.4,
      density: 9,
      mobility: 0.2,
      conduct: 0.4,
      temp: 293,
      hot: [430, 'brick'],
      fill: 0.7,
    },
  },
  {
    id: 'mercury',
    name: 'Quicksilver',
    category: 'liquid',
    color: '#c3cbd6',
    blurb: 'Very heavy, very conductive liquid metal. Things float on it.',
    sim: {
      kind: 'liquid',
      heatCap: 0.6,
      density: 15,
      mobility: 0.9,
      conduct: 0.85,
      temp: 293,
      hot: [630, 'smoke'],
      fill: 0.8,
    },
  },
  {
    id: 'rust',
    name: 'Rust',
    category: 'powder',
    color: '#9a4a24',
    blurb: 'What steel crumbles into when brine eats it.',
    sim: {
      kind: 'powder',
      density: 8,
      conduct: 0.2,
      temp: 293,
      fill: 0.5,
    },
  },
  {
    id: 'neon',
    name: 'Neon',
    category: 'gas',
    color: '#7d5a8c',
    blurb: 'Inert gas. It glows pink wherever a live wire touches it.',
    sim: {
      kind: 'gas',
      heatCap: 0.4,
      density: -3,
      mobility: 0.7,
      conduct: 0.1,
      temp: 293,
      shock: ['neon-lit', 0.5],
      fill: 0.35,
    },
  },
  {
    id: 'neon-lit',
    name: 'Lit neon',
    category: 'gas',
    color: '#ff5fa8',
    blurb: 'Excited neon, fading back to dark.',
    hidden: true,
    sim: {
      kind: 'gas',
      heatCap: 0.4,
      density: -3,
      mobility: 0.7,
      conduct: 0.1,
      temp: 293,
      decay: ['neon', 280 / 4096],
      shock: ['neon-lit', 0.5],
      glow: 0.95,
      fill: 0.35,
    },
  },
  {
    id: 'fuse',
    name: 'Fuse',
    category: 'solid',
    color: '#a68a5b',
    blurb: 'Slow-burning cord. Light one end and a flame crawls along it.',
    sim: {
      kind: 'solid',
      density: 18,
      conduct: 0.1,
      temp: 293,
      hot: [560, 'fire'],
      fill: 1,
    },
  },
  {
    id: 'cement',
    name: 'Cement',
    category: 'powder',
    color: '#9c9c95',
    blurb: 'Sets into concrete when it meets water.',
    sim: {
      kind: 'powder',
      density: 6,
      conduct: 0.3,
      temp: 293,
      fill: 0.6,
    },
  },
  {
    id: 'concrete',
    name: 'Concrete',
    category: 'solid',
    color: '#7d7f86',
    blurb: 'Heavy, hard and blast-resistant.',
    sim: {
      kind: 'solid',
      heatCap: 2,
      density: 21,
      conduct: 0.35,
      temp: 293,
      hot: [1800, 'lava'],
      burst: [180, 'gravel'],
      fill: 1,
    },
  },
  {
    id: 'uranite',
    name: 'Uranite',
    category: 'powder',
    color: '#7ee05a',
    blurb: 'Glowing ore that keeps itself warm. Boils water, wakes up ice.',
    sim: {
      kind: 'powder',
      heatCap: 1.5,
      density: 16,
      conduct: 0.3,
      temp: 293,
      hold: { min: 520 },
      glow: 0.35,
      emit: { kind: 'neutron', rate: 0.0008, speed: 1 },
      fission: { fast: 0.04, slow: 0.3, neutrons: 2, heat: 450, to: 'ash' },
      fill: 0.5,
    },
  },
  {
    id: 'snow',
    name: 'Snow',
    category: 'powder',
    color: '#eef6ff',
    blurb: 'Light and cold. Melts into water above freezing.',
    sim: {
      kind: 'powder',
      density: 2,
      conduct: 0.2,
      temp: 262,
      hot: [274, 'water'],
      fill: 0.5,
    },
  },
  {
    id: 'diamond',
    name: 'Diamond',
    category: 'solid',
    color: '#a8f0ff',
    blurb: 'Coal squeezed hot under huge pressure. Nothing dissolves it.',
    sim: {
      kind: 'solid',
      heatCap: 3,
      density: 30,
      conduct: 0.9,
      temp: 293,
      glow: 0.12,
      fill: 1,
    },
  },
  {
    id: 'box',
    name: 'Box',
    category: 'rigid',
    color: '#c77dff',
    blurb: 'A wooden crate (Havok). Floats in water, rides the wind.',
  },
  {
    id: 'ironbox',
    name: 'Iron box',
    category: 'rigid',
    color: '#8d93a8',
    blurb: 'A heavy crate. Sinks through water and sand.',
  },
  {
    id: 'ball',
    name: 'Ball',
    category: 'rigid',
    color: '#e64d5a',
    blurb: 'A bouncy rubber ball that floats on water.',
  },
  {
    id: 'plank',
    name: 'Plank',
    category: 'rigid',
    color: '#9e6b38',
    blurb: 'A long wooden board. Bridges gaps, burns, and breaks in blasts.',
  },
  {
    id: 'rope',
    name: 'Rope',
    category: 'rigid',
    color: '#b8a070',
    blurb: 'A chain of jointed links (Havok constraints). Drape it over anything.',
  },
  {
    id: 'motor',
    name: 'Motor',
    category: 'rigid',
    color: '#6f9bd0',
    blurb: 'A paddle on a motorised hinge. Stirs liquids, flings sand, drives air.',
  },
  {
    id: 'seesaw',
    name: 'See-saw',
    category: 'rigid',
    color: '#b5803f',
    blurb: 'A beam balanced on a free hinge. Load one end and watch it tip.',
  },
  {
    id: 'eraser',
    name: 'Eraser',
    category: 'tool',
    color: '#ff4d6d',
    blurb: 'Removes everything.',
  },
]

/** Sim elements first (ids stay stable), then walls and particles, then tools. */
export const ELEMENTS: readonly ElementDef[] = [
  ...BASE_ELEMENTS.filter((x) => x.sim),
  ...TPT_ELEMENTS,
  ...WALL_ELEMENTS,
  ...BASE_ELEMENTS.filter((x) => !x.sim),
]

const BY_ID = new Map(ELEMENTS.map((e) => [e.id, e]))

export function getElement(id: string): ElementDef | undefined {
  return BY_ID.get(id)
}

export function elementsIn(category: CategoryId): ElementDef[] {
  return ELEMENTS.filter((e) => e.category === category && !e.hidden)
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

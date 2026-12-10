import { ELEMENTS } from './elements.ts'

/** Words per element in the GPU element table. Keep in sync with the WGSL (`ES`). */
export const ELEMENT_STRIDE = 20
export const AMBIENT_K = 293
export const MAX_K = 4095

/** Field offsets inside one element record. */
export const F = {
  kind: 0,
  density: 1,
  mobility: 2,
  conduct: 3,
  color: 4,
  hotK: 5,
  hotTo: 6,
  coldK: 7,
  coldTo: 8,
  decayTo: 9,
  decayP: 10,
  holdMin: 11,
  holdMax: 12,
  glow: 13,
  initTemp: 14,
  fill: 15,
  /** Inverse thermal mass, 0..255 (255 = changes temperature fastest). */
  invCap: 16,
} as const

const KIND_ID = { powder: 1, liquid: 2, gas: 3, solid: 4 } as const

/** Elements that exist in the simulation, in sim-id order (id 0 is air). */
export const SIM_ELEMENTS = ELEMENTS.filter((e) => e.sim)

const SIM_ID = new Map(SIM_ELEMENTS.map((e, i) => [e.id, i + 1]))

/** Simulation id for painting: air/eraser = 0, rigid-only elements = undefined. */
export function simIdOf(elementId: string): number | undefined {
  if (elementId === 'eraser' || elementId === 'air') return 0
  return SIM_ID.get(elementId)
}

function resolve(target: string): number {
  const id = simIdOf(target)
  if (id === undefined) throw new Error(`Unknown element target "${target}"`)
  return id
}

export function parseColor(css: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(css)
  if (!m) throw new Error(`Bad colour "${css}"`)
  const n = Number.parseInt(m[1]!, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const pack = (r: number, g: number, b: number) => (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0
const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255)

/** Flat Uint32Array of ELEMENT_STRIDE words per element, index = sim id. */
export function buildElementTable(): Uint32Array {
  const count = SIM_ELEMENTS.length + 1
  const t = new Uint32Array(count * ELEMENT_STRIDE)

  // Air (id 0).
  t[F.kind] = 0
  t[F.density] = 128
  t[F.mobility] = 255
  t[F.conduct] = byte(0.008)
  t[F.invCap] = 255
  t[F.color] = pack(13, 13, 20)
  t[F.initTemp] = AMBIENT_K
  t[F.fill] = 255

  SIM_ELEMENTS.forEach((e, i) => {
    const s = e.sim!
    const o = (i + 1) * ELEMENT_STRIDE
    t[o + F.kind] = KIND_ID[s.kind]
    t[o + F.density] = s.density + 128
    t[o + F.mobility] = byte(s.mobility ?? 1)
    t[o + F.conduct] = byte(s.conduct)
    t[o + F.color] = pack(...parseColor(e.color))
    if (s.hot) {
      t[o + F.hotK] = s.hot[0]
      t[o + F.hotTo] = resolve(s.hot[1])
    }
    if (s.cold) {
      t[o + F.coldK] = s.cold[0]
      t[o + F.coldTo] = resolve(s.cold[1])
    }
    if (s.decay) {
      t[o + F.decayTo] = resolve(s.decay[0])
      t[o + F.decayP] = Math.round(s.decay[1] * 4096)
    }
    t[o + F.holdMin] = s.hold?.min ?? 0
    t[o + F.holdMax] = s.hold?.max ?? 0
    t[o + F.glow] = byte(s.glow ?? 0)
    t[o + F.initTemp] = s.temp
    t[o + F.invCap] = byte(1 / (s.heatCap ?? 1))
    t[o + F.fill] = byte(s.fill ?? (s.kind === 'solid' ? 1 : 0.6))
  })
  return t
}

export interface Rule {
  /** A cell of this element... */
  a: string
  /** ...that has a random neighbour of this element... */
  b: string
  /** ...turns into this... */
  to: string
  /** ...with this chance per step (0..1, resolution 1/256 applied to a 1-in-4 neighbour pick). */
  p: number
}

const DISSOLVABLE = ['stone', 'wood', 'sand', 'gravel', 'salt', 'ice', 'moss', 'ash', 'frost']

/** Pairwise reactions that heat and density alone don't cover. */
export function buildRules(): Rule[] {
  const rules: Rule[] = []
  // Acid eats things and is used up doing it.
  for (const d of DISSOLVABLE) {
    rules.push({ a: d, b: 'acid', to: 'air', p: 0.16 })
    rules.push({ a: 'acid', b: d, to: 'air', p: 0.08 })
  }
  // Salt dissolves into brine.
  rules.push({ a: 'salt', b: 'water', to: 'air', p: 0.1 })
  rules.push({ a: 'water', b: 'salt', to: 'saltwater', p: 0.1 })
  // Water puts out flames and embers.
  for (const w of ['water', 'saltwater', 'ice', 'frost']) {
    rules.push({ a: 'fire', b: w, to: 'smoke', p: 0.35 })
    rules.push({ a: 'ember', b: w, to: 'ash', p: 0.3 })
  }
  // Flammables catch fire next to flames, embers and lava (on top of ordinary heat conduction).
  const fuel: Record<string, number> = { oil: 0.4, wood: 0.05, moss: 0.07, gel: 0.04 }
  const igniter: Record<string, number> = { fire: 1, ember: 0.5, lava: 0.6 }
  for (const [f, pf] of Object.entries(fuel)) {
    for (const [i, pi] of Object.entries(igniter)) {
      rules.push({ a: f, b: i, to: 'fire', p: Math.min(1, pf * pi) })
    }
  }
  // Moss spreads by turning adjacent water into more moss.
  rules.push({ a: 'water', b: 'moss', to: 'moss', p: 0.02 })
  // Frost freezes water on contact.
  rules.push({ a: 'water', b: 'frost', to: 'ice', p: 0.12 })
  // Lumen lights up when it meets aether and burns the vapour off.
  rules.push({ a: 'aether', b: 'lumen', to: 'air', p: 0.05 })
  // Void erases anything that touches it.
  for (const e of SIM_ELEMENTS) {
    if (e.id !== 'void') rules.push({ a: e.id, b: 'void', to: 'air', p: 1 })
  }
  return rules
}

export function buildRuleTable(rules: Rule[] = buildRules()): Uint32Array {
  const t = new Uint32Array(Math.max(1, rules.length) * 4)
  rules.forEach((r, i) => {
    t[i * 4] = resolve(r.a)
    t[i * 4 + 1] = resolve(r.b)
    t[i * 4 + 2] = resolve(r.to)
    t[i * 4 + 3] = Math.round(Math.min(1, r.p) * 255)
  })
  return t
}

import { ELEMENTS } from './elements.ts'

/** Words per element in the GPU element table. Keep in sync with the WGSL (`ES`). */
export const ELEMENT_STRIDE = 30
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
  /** Pressure emitted per step, signed byte (128 = none). */
  pressure: 17,
  /** Wind emitted: x and y, signed bytes (128 = none). Y is in grid orientation (+ = down). */
  windX: 18,
  windY: 19,
  /** Air pressure above which the cell turns into `burstTo` (0 = never). */
  burstP: 20,
  burstTo: 21,
  /** Bit 0: porous. Bit 1: electric. Bit 2: source. Bit 3: load. Bits 4-6: diode direction + 1 (up, down, left, right). Bit 7: control wire. */
  flags: 22,
  /** How strongly wind pushes this element, 0..255. */
  windK: 23,
  /** Resistive heating in K per step while a spark passes. */
  joule: 24,
  /** Electric shock: turns into `shockTo` next to a live wire with chance `shockP` (0..255). */
  shockTo: 25,
  shockP: 26,
  /** Thermal switch: only conducts at or above this temperature (0 = always). */
  gateK: 27,
  /** Becomes this element when a control wire next to it sparks (0 = never). */
  flipTo: 28,
  /** Air next to this element turns into it with this chance (0..255) per step. */
  grow: 29,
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
  t[F.pressure] = 128
  t[F.windX] = 128
  t[F.windY] = 128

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
    t[o + F.pressure] = Math.round(Math.min(1, Math.max(-1, s.pressure ?? 0)) * 127) + 128
    t[o + F.windX] = Math.round(Math.min(1, Math.max(-1, s.wind?.[0] ?? 0)) * 127) + 128
    // UI wind y is up; the grid's y axis points down.
    t[o + F.windY] = Math.round(Math.min(1, Math.max(-1, -(s.wind?.[1] ?? 0))) * 127) + 128
    if (s.burst) {
      t[o + F.burstP] = Math.min(255, Math.round(s.burst[0]))
      t[o + F.burstTo] = resolve(s.burst[1])
    }
    t[o + F.flags] =
      (s.porous ? 1 : 0) |
      (s.electric ? 2 : 0) |
      (s.electric === 'source' ? 4 : 0) |
      (s.electric === 'load' ? 8 : 0) |
      (s.diode ? (['up', 'down', 'left', 'right'].indexOf(s.diode) + 1) << 4 : 0) |
      (s.ctrl ? 128 : 0)
    t[o + F.joule] = Math.min(255, Math.round(s.joule ?? 0))
    if (s.shock) {
      t[o + F.shockTo] = resolve(s.shock[0])
      t[o + F.shockP] = byte(s.shock[1])
    }
    t[o + F.gateK] = s.gate ?? 0
    if (s.flip) t[o + F.flipTo] = resolve(s.flip)
    t[o + F.grow] = byte(s.grow ?? 0)
    // Light things (gases) are shoved around easily, heavy things barely at all.
    t[o + F.windK] =
      s.kind === 'solid' ? 0 : byte(Math.min(1, 1.6 / (1 + Math.max(0, s.density) / 3)))
  })
  return t
}

export interface Rule {
  /** A cell of this element ('*' = any)... */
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
  const fuel: Record<string, number> = {
    oil: 0.4,
    wood: 0.05,
    moss: 0.07,
    gel: 0.04,
    fuse: 0.5,
    coal: 0.03,
  }
  const igniter: Record<string, number> = { fire: 1, ember: 0.5, lava: 0.6 }
  for (const [f, pf] of Object.entries(fuel)) {
    for (const [i, pi] of Object.entries(igniter)) {
      rules.push({ a: f, b: i, to: 'fire', p: Math.min(1, pf * pi) })
    }
  }
  // Lava quenched by water cools straight into obsidian.
  rules.push({ a: 'lava', b: 'water', to: 'obsidian', p: 0.35 })
  rules.push({ a: 'lava', b: 'saltwater', to: 'obsidian', p: 0.35 })
  // Explosives detonate on contact with flame, embers, lava, sparks, or a neighbouring blast.
  for (const x of ['boomdust', 'nitrogel']) {
    for (const [i, pi] of Object.entries({
      fire: 0.6,
      ember: 0.4,
      lava: 0.8,
      spark: 1,
      blast: 1,
    })) {
      rules.push({ a: x, b: i, to: 'blast', p: pi })
    }
  }
  // Thermite lights from flame, lava, sparks, and from burning thermite next to it (a burn front).
  for (const [i, pi] of Object.entries({ fire: 0.6, ember: 0.5, lava: 1, spark: 1, slag: 1 })) {
    rules.push({ a: 'thermite', b: i, to: 'slag', p: pi })
  }
  // Clay slumps to mud in water, cement sets to concrete, steel rusts in brine, CO2 smothers fire.
  rules.push({ a: 'clay', b: 'water', to: 'mud', p: 0.08 })
  rules.push({ a: 'water', b: 'clay', to: 'air', p: 0.04 })
  rules.push({ a: 'cement', b: 'water', to: 'concrete', p: 0.03 })
  rules.push({ a: 'water', b: 'cement', to: 'air', p: 0.03 })
  rules.push({ a: 'steel', b: 'saltwater', to: 'rust', p: 0.01 })
  rules.push({ a: 'steel', b: 'water', to: 'rust', p: 0.004 })
  rules.push({ a: 'fire', b: 'co2', to: 'smoke', p: 0.5 })
  rules.push({ a: 'ember', b: 'co2', to: 'ash', p: 0.3 })
  // Hydrogen burns the moment it meets a flame, a spark or hot lava.
  for (const [i, pi] of Object.entries({ fire: 0.9, ember: 0.6, lava: 0.9, spark: 1, blast: 1 })) {
    rules.push({ a: 'hydrogen', b: i, to: 'fire', p: pi })
  }
  // Moss spreads by turning adjacent water into more moss.
  rules.push({ a: 'water', b: 'moss', to: 'moss', p: 0.02 })
  // Frost freezes water on contact.
  rules.push({ a: 'water', b: 'frost', to: 'ice', p: 0.12 })
  // Lumen lights up when it meets aether and burns the vapour off.
  rules.push({ a: 'aether', b: 'lumen', to: 'air', p: 0.05 })
  // Void erases anything that touches it.
  rules.push({ a: '*', b: 'void', to: 'air', p: 1 })
  return rules
}

export function buildRuleTable(rules: Rule[] = buildRules()): Uint32Array {
  const t = new Uint32Array(Math.max(1, rules.length) * 4)
  rules.forEach((r, i) => {
    t[i * 4] = r.a === '*' ? 255 : resolve(r.a)
    t[i * 4 + 1] = resolve(r.b)
    t[i * 4 + 2] = resolve(r.to)
    t[i * 4 + 3] = Math.round(Math.min(1, r.p) * 255)
  })
  return t
}

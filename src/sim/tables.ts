import { ELEMENTS } from './elements.ts'

/** Words per element in the GPU element table. Keep in sync with the WGSL (`ES`). */
export const ELEMENT_STRIDE = 36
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
  /** Extension flags: bit 0 refracts light, 1 mirror, 2 ctype holder, 3 powered only, 4 absorbs particles, bits 8-10 photon filter mask. */
  xflags: 30,
  /** Emission: kind (bits 0-3), direction (4-6), powered (7), rate/4096 (8-19), speed x2 (20-23), colour mask (24-26). */
  emit: 31,
  /** Special behaviour id (see BEHAVE). */
  behave: 32,
  /** Sensor threshold. */
  param: 33,
  /** Neutron response: fast chance (0-7), slow chance (8-15), neutrons (16-19), heat x150 K (20-23), product element (24-31). */
  fission: 34,
  /** Gravity source mass, signed byte (128 = none). */
  mass: 35,
} as const

export const BEHAVE = {
  clone: 1,
  convert: 2,
  'portal-in': 3,
  'portal-out': 4,
  wifi: 5,
  delay: 6,
  detect: 7,
  'temp-sense': 8,
  'pressure-sense': 9,
  'light-sense': 10,
  tesla: 11,
  pump: 12,
  'power-void': 13,
  accel: 14,
  decel: 15,
} as const

export const PARTICLE_ID = { photon: 1, neutron: 2, electron: 3, proton: 4 } as const

const KIND_ID = { powder: 1, liquid: 2, gas: 3, solid: 4 } as const

/** Elements that exist in the simulation, in sim-id order (id 0 is air). */
export const SIM_ELEMENTS = ELEMENTS.filter((e) => e.sim)

const SIM_ID = new Map(SIM_ELEMENTS.map((e, i) => [e.id, i + 1]))

/** Simulation id for painting: air/eraser = 0, rigid-only elements = undefined. */
export function simIdOf(elementId: string): number | undefined {
  if (elementId === 'eraser' || elementId === 'air') return 0
  return SIM_ID.get(elementId)
}

/** Wall type of a wall element (see `walls` in the paint shader), or 0. */
export function wallIdOf(elementId: string): number {
  return ELEMENTS.find((e) => e.id === elementId)?.wall ?? 0
}

/** Particle kind (1 photon .. 4 proton) a particle element spawns, or 0. */
export function particleIdOf(elementId: string): number {
  const k = ELEMENTS.find((e) => e.id === elementId)?.particle
  return k ? PARTICLE_ID[k] : 0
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
  t[F.mass] = 128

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
    t[o + F.xflags] =
      (s.refract ? 1 : 0) |
      (s.mirror ? 2 : 0) |
      (s.ctype ? 4 : 0) |
      (s.powered ? 8 : 0) |
      (s.absorbs ? 16 : 0) |
      ((s.filter ?? 0) << 8)
    if (s.emit) {
      const dirs = ['random', 'right', 'left', 'up', 'down']
      t[o + F.emit] =
        (PARTICLE_ID[s.emit.kind] |
          (dirs.indexOf(s.emit.dir ?? 'random') << 4) |
          ((s.emit.powered ? 1 : 0) << 7) |
          (Math.min(4095, Math.round(s.emit.rate * 4096)) << 8) |
          (Math.min(15, Math.round((s.emit.speed ?? 1) * 2)) << 20) |
          ((s.emit.color ?? 7) << 24)) >>>
        0
    }
    t[o + F.behave] = s.behave ? BEHAVE[s.behave] : 0
    // A tesla coil's parameter is the lightning element it throws.
    t[o + F.param] = s.behave === 'tesla' ? resolve('bolt') : (s.param ?? 0)
    if (s.fission) {
      t[o + F.fission] =
        (byte(s.fission.fast) |
          (byte(s.fission.slow) << 8) |
          (Math.min(15, s.fission.neutrons) << 16) |
          (Math.min(15, Math.round(s.fission.heat / 150)) << 20) |
          ((s.fission.to ? resolve(s.fission.to) : 0) << 24)) >>>
        0
    }
    t[o + F.mass] = Math.round(Math.min(120, Math.max(-120, s.mass ?? 0))) + 128
    // Light things (gases) are shoved around easily, heavy things barely at all.
    t[o + F.windK] =
      s.kind === 'solid' ? 0 : byte(Math.min(1, 1.6 / (1 + Math.max(0, s.density) / 3)))
  })
  return t
}

/**
 * The GPU's single read-only table: element records first, then the rule table, so shaders stay
 * inside the 8 storage buffers per stage WebGPU guarantees. Returns the word offset of the rules.
 */
export function buildGpuTable(rules: Rule[] = buildRules()): {
  table: Uint32Array
  ruleBase: number
  wildGroup: number
} {
  const el = buildElementTable()
  const n = SIM_ELEMENTS.length + 1
  // Group the rules by the element they apply to (stable, so first-match order is kept inside a
  // group); rules with a wildcard subject form one extra group that every cell also scans.
  const key = (r: Rule) => (r.a === '*' || r.a === '+' ? n : resolve(r.a))
  const sorted = rules
    .map((r, i) => ({ r, i, k: key(r) }))
    .toSorted((x, y) => x.k - y.k || x.i - y.i)
  const ru = buildRuleTable(sorted.map((x) => x.r))
  const index = new Uint32Array((n + 1) * 2)
  sorted.forEach((x, i) => {
    if (index[x.k * 2 + 1] === 0) index[x.k * 2] = i
    index[x.k * 2 + 1]++
  })
  const table = new Uint32Array(el.length + ru.length + index.length)
  table.set(el, 0)
  table.set(ru, el.length)
  table.set(index, el.length + ru.length)
  return { table, ruleBase: el.length, wildGroup: n }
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
  /** Environment conditions: the cell's own temperature (K) and the local air pressure. */
  minT?: number
  maxT?: number
  minP?: number
  maxP?: number
  /** Heat released (+) or absorbed (-) by the reaction, in K for the reacting cell. */
  heat?: number
}

/** Words per rule in the GPU rule table: a, b, to, p, minT, maxT, pressure range, heat. */
export const RULE_STRIDE = 8
const penc = (v: number | undefined) =>
  v === undefined ? 0 : Math.round(Math.min(127, Math.max(-127, v))) + 128

const DISSOLVABLE = [
  'stone',
  'wood',
  'sand',
  'gravel',
  'salt',
  'ice',
  'moss',
  'ash',
  'frost',
  'sawdust',
  'dust',
  'wax',
  'gunpowder',
  'quartzdust',
]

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
  // Flammables catch fire next to flames, embers, lava, sparks, lightning and blasts (on top of
  // ordinary heat conduction). Burning releases heat.
  const fuel: Record<string, number> = {
    oil: 0.4,
    wood: 0.05,
    moss: 0.07,
    gel: 0.04,
    fuse: 0.5,
    coal: 0.03,
    gunpowder: 0.5,
    sawdust: 0.12,
    dust: 0.1,
    fusepowder: 0.25,
    diesel: 0.12,
    naturalgas: 0.6,
    oxygen: 0.5,
    moltenwax: 0.05,
    wax: 0.02,
    firework: 0.4,
  }
  const igniter: Record<string, number> = {
    fire: 1,
    ember: 0.5,
    lava: 0.6,
    spark: 0.5,
    bolt: 0.9,
    blast: 0.8,
    plasma: 1,
  }
  for (const [f, pf] of Object.entries(fuel)) {
    for (const [i, pi] of Object.entries(igniter)) {
      rules.push({ a: f, b: i, to: 'fire', p: Math.min(1, pf * pi), heat: 25 })
    }
  }
  // Lava quenched by water cools straight into obsidian.
  rules.push({ a: 'lava', b: 'water', to: 'obsidian', p: 0.35 })
  rules.push({ a: 'lava', b: 'saltwater', to: 'obsidian', p: 0.35 })
  // Explosives detonate on contact with flame, embers, lava, sparks, or a neighbouring blast.
  for (const x of ['boomdust', 'nitrogel', 'tnt', 'plastic']) {
    rules.push({ a: x, b: 'bolt', to: 'blast', p: 1 })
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
  environmentRules(rules)
  tptRules(rules)
  return rules
}

/**
 * Reactions that depend on the environment (temperature, air pressure) or that trade heat, in the
 * spirit of The Powder Toy: acid eats metals, salt melts ice, plants only grow in mild weather,
 * pressure turns steam to water and coal to diamond, flames die in a vacuum.
 */
function environmentRules(rules: Rule[]): void {
  const add = (r: Rule) => rules.push(r)
  // Acid corrodes metals and masonry (faster when warm), bubbling off hydrogen and warming up.
  for (const m of [
    'steel',
    'wire',
    'rust',
    'brick',
    'concrete',
    'clay',
    'cement',
    'coal',
    'thermite',
  ]) {
    add({
      a: m,
      b: 'acid',
      to: m === 'steel' || m === 'wire' ? 'hydrogen' : 'air',
      p: 0.05,
      heat: 15,
    })
    add({
      a: m,
      b: 'acid',
      to: m === 'steel' || m === 'wire' ? 'hydrogen' : 'air',
      p: 0.12,
      minT: 340,
      heat: 15,
    })
    add({ a: 'acid', b: m, to: 'air', p: 0.04 })
  }
  // Acid is diluted by water.
  add({ a: 'acid', b: 'water', to: 'water', p: 0.01, heat: 10 })
  // Salt melts ice and snow (and takes the heat for it): the classic freezing mixture.
  for (const c of ['ice', 'snow', 'frost']) {
    add({ a: c, b: 'salt', to: 'water', p: 0.06, heat: -30 })
    add({ a: 'salt', b: c, to: 'air', p: 0.03 })
  }
  // Dry ice flash-freezes water and boils off into CO2.
  add({ a: 'water', b: 'dryice', to: 'ice', p: 0.08, heat: -30 })
  add({ a: 'dryice', b: 'water', to: 'co2', p: 0.1 })
  // Rust and cement set faster in the warm.
  add({ a: 'steel', b: 'water', to: 'rust', p: 0.02, minT: 320 })
  add({ a: 'cement', b: 'water', to: 'concrete', p: 0.1, minT: 320, heat: 12 })
  // Moss only grows in mild weather; it eats CO2.
  add({ a: 'moss', b: 'moss', to: 'frost', p: 0.01, maxT: 255 })
  add({ a: 'co2', b: 'moss', to: 'air', p: 0.03 })
  // Warm mud dries back into clay.
  add({ a: 'mud', b: 'air', to: 'clay', p: 0.01, minT: 315 })
  // Pressure: steam squeezed hard condenses; coal squeezed hot becomes diamond; flames and
  // embers go out in a vacuum, and a pressure wave blows a small flame out.
  add({ a: 'steam', b: 'steam', to: 'water', p: 0.2, minP: 30, heat: 15 })
  add({ a: 'coal', b: 'coal', to: 'diamond', p: 0.05, minP: 60, minT: 700 })
  add({ a: 'fire', b: '*', to: 'smoke', p: 0.25, maxP: -12 })
  add({ a: 'fire', b: '*', to: 'smoke', p: 0.15, minP: 90 })
  add({ a: 'ember', b: '*', to: 'ash', p: 0.2, maxP: -12 })
  // Lava cooks sand into glass.
  add({ a: 'sand', b: 'lava', to: 'glass', p: 0.02 })
}

/** Interactions for the extended element set: cryogenics, oxygen, lithium, nuclear, black holes. */
function tptRules(rules: Rule[]): void {
  const add = (r: Rule) => rules.push(r)
  // Caustic gas eats the same things acid does, more slowly.
  for (const d of DISSOLVABLE) add({ a: d, b: 'caustic', to: 'air', p: 0.05 })
  // Lithium and water: hydrogen, heat, and a lot of fizz.
  add({ a: 'lithium', b: 'water', to: 'hydrogen', p: 0.4, heat: 100 })
  add({ a: 'lithium', b: 'saltwater', to: 'hydrogen', p: 0.4, heat: 100 })
  add({ a: 'water', b: 'lithium', to: 'air', p: 0.15 })
  // Flames in pure oxygen flare up; oxygen and hydrogen make water in a flame.
  add({ a: 'oxygen', b: 'fire', to: 'fire', p: 0.7, heat: 60 })
  add({ a: 'hydrogen', b: 'oxygen', to: 'water', p: 0.02, heat: 40 })
  // Freezing agents.
  add({ a: 'water', b: 'freezewater', to: 'ice', p: 0.15, heat: -20 })
  add({ a: 'freezewater', b: 'water', to: 'ice', p: 0.05 })
  add({ a: 'water', b: 'frzpowder', to: 'ice', p: 0.2, heat: -20 })
  add({ a: 'frzpowder', b: 'water', to: 'ice', p: 0.1 })
  add({ a: 'water', b: 'coldflame', to: 'ice', p: 0.3 })
  add({ a: 'water', b: 'liqnitrogen', to: 'ice', p: 0.4 })
  add({ a: 'fire', b: 'coldflame', to: 'smoke', p: 0.4 })
  // Distilled water takes salt; soda water bubbles CO2 into the air above it.
  add({ a: 'distilled', b: 'salt', to: 'saltwater', p: 0.1 })
  add({ a: 'salt', b: 'distilled', to: 'air', p: 0.1 })
  add({ a: 'air', b: 'sodawater', to: 'co2', p: 0.003 })
  // Iron rusts faster than steel; sponges soak up water.
  add({ a: 'iron', b: 'water', to: 'rust', p: 0.012 })
  add({ a: 'iron', b: 'saltwater', to: 'rust', p: 0.04 })
  add({ a: 'sponge', b: 'water', to: 'wetsponge', p: 0.15 })
  add({ a: 'water', b: 'sponge', to: 'air', p: 0.15 })
  // Mud dries, wax burns slowly, cold flame freezes metal edges: handled by heat. Antimatter
  // annihilates everything, a black hole erases everything.
  add({ a: '+', b: 'antimatter', to: 'air', p: 0.9 })
  add({ a: 'antimatter', b: '+', to: 'air', p: 0.6 })
  add({ a: '+', b: 'blackhole', to: 'air', p: 0.7 })
  // Gunpowder and firework burn into flame and sparks; powder-on-powder fuses.
  add({ a: 'quartzdust', b: 'lava', to: 'glass', p: 0.05 })
  add({ a: 'silicon', b: 'lava', to: 'glass', p: 0.02 })
}

export function buildRuleTable(rules: Rule[] = buildRules()): Uint32Array {
  const t = new Uint32Array(Math.max(1, rules.length) * RULE_STRIDE)
  rules.forEach((r, i) => {
    const o = i * RULE_STRIDE
    // '*' matches anything (255), '+' any matter (254).
    t[o] = r.a === '*' ? 255 : r.a === '+' ? 254 : resolve(r.a)
    t[o + 1] = r.b === '*' ? 255 : r.b === '+' ? 254 : resolve(r.b)
    t[o + 2] = resolve(r.to)
    t[o + 3] = Math.round(Math.min(1, r.p) * 255)
    t[o + 4] = r.minT ?? 0
    t[o + 5] = r.maxT ?? 0
    t[o + 6] = penc(r.minP) | (penc(r.maxP) << 8)
    t[o + 7] = Math.round(Math.min(100, Math.max(-100, r.heat ?? 0))) + 128
  })
  return t
}

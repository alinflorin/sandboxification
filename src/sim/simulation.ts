import '@babylonjs/core/Engines/WebGPU/Extensions/engine.computeShader'
import { ComputeShader } from '@babylonjs/core/Compute/computeShader'
import { StorageBuffer } from '@babylonjs/core/Buffers/storageBuffer'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine'
import type { Scene } from '@babylonjs/core/scene'
import {
  AIRPREP_WGSL,
  AIRSTEP_WGSL,
  MOVE_WGSL,
  NGFIELD_WGSL,
  NGMASS_WGSL,
  PAINT_WGSL,
  PARTICLES_WGSL,
  REACT_WGSL,
  RENDER_WGSL,
  SENSE_WGSL,
  STATS_WGSL,
  TICK_WGSL,
} from './shaders.ts'
import {
  AMBIENT_K,
  ELEMENT_STRIDE,
  F,
  buildElementTable,
  buildGpuTable,
  buildRules,
} from './tables.ts'

export interface PaintRequest {
  /** Stroke segment in cell coordinates. */
  x0: number
  y0: number
  x1: number
  y1: number
  radius: number
  shape: 'circle' | 'square'
  /** Simulation element id (0 = erase). */
  simId: number
  /** Wall type to paint into the wall layer instead (see walls.ts), 0 = none. */
  wall?: number
  /** Particle kind to spawn instead (1 photon, 2 neutron, 3 electron, 4 proton), 0 = none. */
  particle?: number
}

export interface FrameInput {
  paint: PaintRequest | null
  /** Number of simulation steps to run this frame. */
  steps: number
  clear: boolean
  /** Monotonic frame counter (drives glow flicker). */
  frame: number
  /** Debug view: 0 none, 1 pressure, 2 wind, 3 temperature. */
  overlay: number
  /** Gravity mode: 0 down, 1 up, 2 left, 3 right, 4 inward (radial), 5 outward, 6 Newtonian. */
  gravity: number
}

/** A rigid body as the grid sees it: a rotated rectangle in cell coordinates (y down). */
export interface BodyState {
  x: number
  y: number
  halfW: number
  /** Negative marks a circle of radius `halfW`. */
  halfH: number
  angle: number
  /** Velocity in cells per simulation step. */
  vx: number
  vy: number
  /** Angular velocity in radians per simulation step. */
  omega: number
}

/** What the grid did to a body, summed over a 16x16 sample lattice inside it. */
export interface BodySense {
  /** Fraction (0..1) of samples lying in liquid or powder. */
  submerged: number
  /** Mean positive density of the sampled cells (0 = in air). */
  meanDensity: number
  /** Density-weighted centre of the displaced matter, relative to the body centre (cells, y down). */
  centroidX: number
  centroidY: number
  /** Mean air velocity over the body, cells per step (y down). */
  airVx: number
  airVy: number
  /** Pressure gradient across the body (per cell, y down). */
  gradX: number
  gradY: number
  meanPressure: number
  /** Mean temperature (K) and fraction of very hot samples. */
  temperature: number
  hotFraction: number
  /** Fraction (0..1) of the body's lowest third that rests in loose powder. */
  bearing: number
}

/** Cheap world statistics for the sound engine. */
export interface WorldStats {
  /** Cells per sim element id (index = sim id, capped at 128). */
  counts: Uint32Array
  peakPressure: number
  peakWind: number
  /** Electric parts currently carrying a spark. */
  live: number
}

export const MAX_BODIES = 32
const SENSE_STRIDE = 16
/** Words in the particle state buffer: 256 header words (ring counter, portals, wifi) + 4096 particles x 8. */
const PSTATE_WORDS = 256 + 4096 * 8

function pair<T>(f: (p: 0 | 1) => T): [T, T] {
  return [f(0), f(1)]
}

const GROUP = (binding: number) => ({ group: 0, binding })

/** GPU cellular-automaton world: owns the cell buffers, compute pipelines and the output texture. */
export class Simulation {
  readonly texture: RawTexture
  private readonly cells: [StorageBuffer, StorageBuffer]
  private readonly params: StorageBuffer
  private readonly paramsU32 = new Uint32Array(32)
  private readonly paramsF32 = new Float32Array(this.paramsU32.buffer)
  private readonly move: [ComputeShader, ComputeShader]
  private readonly react: [ComputeShader, ComputeShader]
  private readonly paint: [ComputeShader, ComputeShader]
  private readonly render: [ComputeShader, ComputeShader]
  private readonly tick: ComputeShader
  private readonly walls: StorageBuffer
  private readonly pstate: StorageBuffer
  private readonly particles: [ComputeShader, ComputeShader]
  private readonly ngMass: [ComputeShader, ComputeShader]
  private readonly ngField: ComputeShader
  private readonly airs: [StorageBuffer, StorageBuffer]
  private readonly airSrc: StorageBuffer
  private readonly airPrep: [ComputeShader, ComputeShader]
  private readonly airStep: [ComputeShader, ComputeShader]
  private readonly sense: [ComputeShader, ComputeShader]
  private readonly stats: [ComputeShader, ComputeShader]
  private readonly bodiesBuf: StorageBuffer
  private readonly bodiesF32 = new Float32Array(MAX_BODIES * 8)
  private bodyCount = 0
  private readonly senseBuf: StorageBuffer
  private senseBusy = false
  private senseOut: BodySense[] = []
  private readonly statsBuf: StorageBuffer
  private statsBusy = false
  private statsOut: WorldStats = {
    counts: new Uint32Array(128),
    peakPressure: 0,
    peakWind: 0,
    live: 0,
  }
  private readonly initCells: Uint32Array
  private cur = 0
  private readonly fillByElement: Uint32Array
  private clearPending = true

  readonly width: number
  readonly height: number

  constructor(engine: WebGPUEngine, scene: Scene, width: number, height: number) {
    this.width = width
    this.height = height
    if (width % 2 || height % 2) throw new Error('Grid dimensions must be even.')
    const bytes = width * height * 4
    this.cells = [new StorageBuffer(engine, bytes), new StorageBuffer(engine, bytes)]
    this.initCells = new Uint32Array(width * height).fill(AMBIENT_K << 8)

    const elemTable = buildElementTable()
    this.fillByElement = elemTable
    // One read-only table: element records, then the rules (WebGPU allows 8 storage buffers).
    const rules = buildRules()
    const gpu = buildGpuTable(rules)
    const elems = new StorageBuffer(engine, gpu.table.byteLength)
    elems.update(gpu.table)
    this.paramsU32[0] = width
    this.paramsU32[1] = height
    this.paramsU32[3] = rules.length
    this.paramsU32[20] = gpu.ruleBase
    this.paramsU32[21] = gpu.wildGroup

    this.walls = new StorageBuffer(engine, bytes)
    this.walls.update(new Uint32Array(width * height))
    this.pstate = new StorageBuffer(engine, PSTATE_WORDS * 4)
    this.pstate.update(new Uint32Array(PSTATE_WORDS))
    const plight = new StorageBuffer(engine, bytes)
    plight.update(new Uint32Array(width * height))
    const ngMass = new StorageBuffer(engine, (width / 16) * (height / 16) * 4)
    const ngf = new StorageBuffer(engine, (width / 4) * (height / 4) * 8)
    ngf.update(new Float32Array((width / 4) * (height / 4) * 2))

    this.params = new StorageBuffer(engine, 128)
    const airBytes = (width / 4) * (height / 4) * 16
    this.airs = [new StorageBuffer(engine, airBytes), new StorageBuffer(engine, airBytes)]
    this.airSrc = new StorageBuffer(engine, airBytes * 2)
    this.bodiesBuf = new StorageBuffer(engine, MAX_BODIES * 32)
    this.senseBuf = new StorageBuffer(engine, MAX_BODIES * SENSE_STRIDE * 4)
    this.statsBuf = new StorageBuffer(engine, 136 * 4)
    const counter = new StorageBuffer(engine, 16)
    counter.update(new Uint32Array(4))

    this.texture = RawTexture.CreateRGBAStorageTexture(
      null,
      width,
      height,
      scene,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
    )

    const make = (name: string, src: string, mapping: Record<string, number>) =>
      new ComputeShader(
        name,
        engine,
        { computeSource: src },
        {
          bindingsMapping: Object.fromEntries(
            Object.entries(mapping).map(([k, b]) => [k, GROUP(b)]),
          ),
        },
      )

    this.move = pair((p) => {
      const cs = make(`move${p}`, MOVE_WGSL, {
        cells: 0,
        elems: 1,
        params: 2,
        counter: 3,
        air: 4,
        bodies: 5,
        walls: 6,
        ngf: 7,
      })
      cs.setStorageBuffer('walls', this.walls)
      cs.setStorageBuffer('ngf', ngf)
      cs.setStorageBuffer('air', this.airs[1 - p])
      cs.setStorageBuffer('bodies', this.bodiesBuf)
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('counter', counter)
      return cs
    })
    this.react = pair((p) => {
      const cs = make(`react${p}`, REACT_WGSL, {
        src: 0,
        dst: 1,
        elems: 2,
        params: 3,
        counter: 4,
        air: 5,
        walls: 6,
        pstate: 7,
      })
      cs.setStorageBuffer('walls', this.walls)
      cs.setStorageBuffer('pstate', this.pstate)
      cs.setStorageBuffer('air', this.airs[1 - p])
      cs.setStorageBuffer('src', this.cells[p])
      cs.setStorageBuffer('dst', this.cells[1 - p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('counter', counter)
      return cs
    })
    this.paint = pair((p) => {
      const cs = make(`paint${p}`, PAINT_WGSL, {
        cells: 0,
        elems: 1,
        params: 2,
        walls: 3,
        pstate: 4,
      })
      cs.setStorageBuffer('walls', this.walls)
      cs.setStorageBuffer('pstate', this.pstate)
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      return cs
    })
    this.render = pair((p) => {
      const cs = make(`render${p}`, RENDER_WGSL, {
        cells: 0,
        elems: 1,
        params: 2,
        tex: 3,
        air: 4,
        walls: 5,
        plight: 6,
      })
      cs.setStorageBuffer('walls', this.walls)
      cs.setStorageBuffer('plight', plight)
      cs.setStorageBuffer('air', this.airs[p])
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageTexture('tex', this.texture)
      return cs
    })
    this.airPrep = pair((p) => {
      const cs = make(`airprep${p}`, AIRPREP_WGSL, {
        cells: 0,
        elems: 1,
        params: 2,
        bodies: 3,
        src: 4,
        walls: 5,
      })
      cs.setStorageBuffer('walls', this.walls)
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('bodies', this.bodiesBuf)
      cs.setStorageBuffer('src', this.airSrc)
      return cs
    })
    this.airStep = pair((p) => {
      const cs = make(`airstep${p}`, AIRSTEP_WGSL, { ain: 0, aout: 1, src: 2, params: 3 })
      cs.setStorageBuffer('ain', this.airs[p])
      cs.setStorageBuffer('aout', this.airs[1 - p])
      cs.setStorageBuffer('src', this.airSrc)
      cs.setStorageBuffer('params', this.params)
      return cs
    })
    this.sense = pair((p) => {
      const cs = make(`sense${p}`, SENSE_WGSL, {
        cells: 0,
        elems: 1,
        params: 2,
        bodies: 3,
        air: 4,
        sense: 5,
      })
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('bodies', this.bodiesBuf)
      cs.setStorageBuffer('air', this.airs[p])
      cs.setStorageBuffer('sense', this.senseBuf)
      return cs
    })
    this.stats = pair((p) => {
      const cs = make(`stats${p}`, STATS_WGSL, { cells: 0, params: 1, air: 2, stats: 3, elems: 4 })
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('air', this.airs[p])
      cs.setStorageBuffer('stats', this.statsBuf)
      cs.setStorageBuffer('elems', elems)
      return cs
    })
    this.particles = pair((p) => {
      const cs = make(`particles${p}`, PARTICLES_WGSL, {
        cells: 0,
        elems: 1,
        params: 2,
        counter: 3,
        walls: 4,
        pstate: 5,
        plight: 6,
      })
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('counter', counter)
      cs.setStorageBuffer('walls', this.walls)
      cs.setStorageBuffer('pstate', this.pstate)
      cs.setStorageBuffer('plight', plight)
      return cs
    })
    this.ngMass = pair((p) => {
      const cs = make(`ngmass${p}`, NGMASS_WGSL, { cells: 0, elems: 1, params: 2, mass: 3 })
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('mass', ngMass)
      return cs
    })
    this.ngField = make('ngfield', NGFIELD_WGSL, { mass: 0, params: 1, ngf: 2 })
    this.ngField.setStorageBuffer('mass', ngMass)
    this.ngField.setStorageBuffer('params', this.params)
    this.ngField.setStorageBuffer('ngf', ngf)
    this.tick = make('tick', TICK_WGSL, { counter: 0 })
    this.tick.setStorageBuffer('counter', counter)
  }

  /** Paint strength (0..255) for an element: how many cells of a brush stroke get filled. */
  fillFor(simId: number): number {
    return this.fillByElement[simId * ELEMENT_STRIDE + F.fill] ?? 255
  }

  private all(): ComputeShader[] {
    return [
      ...this.move,
      ...this.react,
      ...this.paint,
      ...this.render,
      ...this.airPrep,
      ...this.airStep,
      ...this.sense,
      ...this.stats,
      ...this.particles,
      ...this.ngMass,
      this.ngField,
      this.tick,
    ]
  }

  /** Replaces the rigid bodies the grid reacts to (at most MAX_BODIES). */
  setBodies(bodies: readonly BodyState[]): void {
    const n = Math.min(bodies.length, MAX_BODIES)
    this.bodyCount = n
    const f = this.bodiesF32
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!
      f.set([b.x, b.y, b.halfW, b.halfH, b.angle, b.vx, b.vy, b.omega], i * 8)
    }
  }

  /** The most recent (a few frames old) feedback for each body passed to `setBodies`. */
  bodySense(): readonly BodySense[] {
    return this.senseOut
  }

  worldStats(): WorldStats {
    return this.statsOut
  }

  /** Which coarse (4x4-cell) air blocks are solid walls, for building rigid-body colliders. */
  async readSolidMask(): Promise<{ mask: Uint8Array; cols: number; rows: number }> {
    const cols = this.width / 4
    const rows = this.height / 4
    const raw = await this.airSrc.read(0, cols * rows * 32)
    const f = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
    const mask = new Uint8Array(cols * rows)
    for (let i = 0; i < mask.length; i++) mask[i] = f[i * 8 + 3]! > 0.5 ? 1 : 0
    return { mask, cols, rows }
  }

  /** Reads the whole cell grid back (for saving). */
  async readCells(): Promise<Uint32Array> {
    const data = await this.cells[this.cur]!.read(undefined, undefined, undefined, true)
    return new Uint32Array(
      data.buffer.slice(data.byteOffset, data.byteOffset + this.width * this.height * 4),
    )
  }

  /** Reads the wall layer back (for saving), one byte per cell. */
  async readWalls(): Promise<Uint8Array> {
    const data = await this.walls.read(undefined, undefined, undefined, true)
    const u = new Uint32Array(
      data.buffer.slice(data.byteOffset, data.byteOffset + this.width * this.height * 4),
    )
    return Uint8Array.from(u, (v) => v & 255)
  }

  /** Replaces the wall layer (loading a save). */
  writeWalls(bytes: Uint8Array | undefined): void {
    const u = new Uint32Array(this.width * this.height)
    if (bytes) for (let i = 0; i < u.length; i++) u[i] = bytes[i] ?? 0
    this.walls.update(u)
  }

  /** Replaces the whole world (loading a save). Air is reset to calm. */
  writeCells(data: Uint32Array): void {
    if (data.length !== this.width * this.height) throw new Error('Save does not match the grid.')
    this.cells[0].update(data)
    this.cells[1].update(data)
    const calm = new Float32Array((this.width / 4) * (this.height / 4) * 4)
    this.airs[0].update(calm)
    this.airs[1].update(calm)
    this.cur = 0
    this.clearPending = false
  }

  /** Dev/debug only: reads the current cell grid back to the CPU (slow). */
  async debugRead(): Promise<Uint32Array> {
    const data = await this.cells[this.cur]!.read()
    return new Uint32Array(data.buffer, data.byteOffset, this.width * this.height)
  }

  isReady(): boolean {
    return this.all().every((c) => c.isReady())
  }

  /** Dev profiling: set a flag from the console to drop a pass and compare fps. */
  skip = { air: false, move: false, react: false, render: false }

  private dispatchGrid(cs: ComputeShader): void {
    cs.dispatch(Math.ceil(this.width / 8), Math.ceil(this.height / 8))
  }

  /** Records one frame of compute work. Call before the scene renders. */
  frame(input: FrameInput): void {
    if (!this.isReady()) return

    if (input.clear || this.clearPending) {
      this.clearPending = false
      this.cells[0].update(this.initCells)
      this.cells[1].update(this.initCells)
      this.walls.update(new Uint32Array(this.width * this.height))
      this.pstate.update(new Uint32Array(PSTATE_WORDS))
      const calm = new Float32Array((this.width / 4) * (this.height / 4) * 4)
      this.airs[0].update(calm)
      this.airs[1].update(calm)
      this.cur = 0
    }

    const u = this.paramsU32
    const f = this.paramsF32
    const p = input.paint
    u[4] = p ? 1 : 0
    if (p) {
      u[5] = p.simId
      u[6] = p.shape === 'circle' ? 0 : 1
      u[7] = p.wall || p.particle ? 255 : this.fillFor(p.simId)
      u[17] = p.wall ?? 0
      u[18] = p.particle ?? 0
      f[8] = p.x0
      f[9] = p.y0
      f[10] = p.x1
      f[11] = p.y1
      f[12] = p.radius
    }
    u[2] = this.bodyCount
    u[13] = input.frame
    u[14] = input.frame
    u[15] = input.overlay
    u[16] = input.gravity
    this.params.update(u)
    this.bodiesBuf.update(this.bodiesF32)

    if (p) this.dispatchGrid(this.paint[this.cur]!)

    const mx = Math.ceil(this.width / 16)
    const my = Math.ceil(this.height / 16)
    const ax = Math.ceil(this.width / 4 / 8)
    const ay = Math.ceil(this.height / 4 / 8)
    if (input.gravity === 6) {
      this.ngMass[this.cur]!.dispatch(
        Math.ceil(this.width / 16 / 8),
        Math.ceil(this.height / 16 / 8),
      )
      this.ngField.dispatch(ax, ay)
    }
    for (let i = 0; i < input.steps; i++) {
      const sk = this.skip
      if (!sk.air) {
        this.airPrep[this.cur]!.dispatch(ax, ay)
        this.airStep[this.cur]!.dispatch(ax, ay)
      }
      if (!sk.move) this.move[this.cur]!.dispatch(mx, my)
      this.particles[this.cur]!.dispatch(64)
      if (!sk.react)
        this.react[this.cur]!.dispatch(Math.ceil(this.width / 8), Math.ceil(this.height / 8))
      this.tick.dispatch(1)
      this.cur = 1 - this.cur
    }
    if (!this.skip.render) this.dispatchGrid(this.render[this.cur]!)
    if (this.bodyCount > 0) this.sampleBodies()
    if (input.frame % 6 === 0) this.sampleStats()
  }

  private sampleBodies(): void {
    this.sense[this.cur]!.dispatch(this.bodyCount)
    if (this.senseBusy) return
    this.senseBusy = true
    const n = this.bodyCount
    this.senseBuf
      .read(0, n * SENSE_STRIDE * 4)
      .then((raw) => {
        const f = new Float32Array(
          raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
        )
        const out: BodySense[] = []
        for (let b = 0; b < n; b++) {
          const o = b * SENSE_STRIDE
          const rho = f[o]!
          const cnt = f[o + 1]!
          const SAMPLES = Math.max(1, f[o + 11]!)
          const gx = this.sampleVar(b, 'x')
          const gy = this.sampleVar(b, 'y')
          out.push({
            submerged: cnt / SAMPLES,
            meanDensity: rho / SAMPLES,
            centroidX: rho > 0 ? f[o + 2]! / rho : 0,
            centroidY: rho > 0 ? f[o + 3]! / rho : 0,
            airVx: f[o + 4]! / SAMPLES,
            airVy: f[o + 5]! / SAMPLES,
            meanPressure: f[o + 6]! / SAMPLES,
            gradX: f[o + 7]! / gx,
            gradY: f[o + 8]! / gy,
            temperature: f[o + 9]! / SAMPLES,
            hotFraction: f[o + 10]! / SAMPLES,
            bearing: f[o + 12]! > 0 ? f[o + 13]! / f[o + 12]! : 0,
          })
        }
        this.senseOut = out
      })
      .catch(() => {})
      .finally(() => {
        this.senseBusy = false
      })
  }

  /** Σ d² over the sample lattice along one axis (normalises the pressure gradient). */
  private sampleVar(b: number, axis: 'x' | 'y'): number {
    const hw = this.bodiesF32[b * 8 + 2]!
    const hh = this.bodiesF32[b * 8 + 3]!
    const half = axis === 'x' || hh < 0 ? hw : hh
    // Lattice offsets are ((k + 0.5) / 8 - 1) * half for k in 0..15; rotation is ignored here
    // (an acceptable approximation for a pressure gradient estimate).
    let sum = 0
    for (let k = 0; k < 16; k++) {
      const d = ((k + 0.5) / 8 - 1) * half
      sum += d * d
    }
    return Math.max(1e-3, sum * 16)
  }

  private sampleStats(): void {
    if (this.statsBusy) return
    this.statsBusy = true
    this.statsBuf.update(new Uint32Array(136))
    this.stats[this.cur]!.dispatch(Math.ceil(this.width / 8), Math.ceil(this.height / 8))
    this.statsBuf
      .read(0, 136 * 4)
      .then((raw) => {
        const u = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
        const f = new Float32Array(u.buffer)
        this.statsOut = {
          counts: u.slice(0, 128),
          peakPressure: f[128]!,
          peakWind: f[129]!,
          live: u[130]!,
        }
      })
      .catch(() => {})
      .finally(() => {
        this.statsBusy = false
      })
  }
}

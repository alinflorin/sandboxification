import '@babylonjs/core/Engines/WebGPU/Extensions/engine.computeShader'
import { ComputeShader } from '@babylonjs/core/Compute/computeShader'
import { StorageBuffer } from '@babylonjs/core/Buffers/storageBuffer'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine'
import type { Scene } from '@babylonjs/core/scene'
import { MOVE_WGSL, PAINT_WGSL, REACT_WGSL, RENDER_WGSL, TICK_WGSL } from './shaders.ts'
import {
  AMBIENT_K,
  ELEMENT_STRIDE,
  F,
  buildElementTable,
  buildRuleTable,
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
}

export interface FrameInput {
  paint: PaintRequest | null
  /** Number of simulation steps to run this frame. */
  steps: number
  clear: boolean
  /** Monotonic frame counter (drives glow flicker). */
  frame: number
}

function pair<T>(f: (p: 0 | 1) => T): [T, T] {
  return [f(0), f(1)]
}

const GROUP = (binding: number) => ({ group: 0, binding })

/** GPU cellular-automaton world: owns the cell buffers, compute pipelines and the output texture. */
export class Simulation {
  readonly texture: RawTexture
  private readonly cells: [StorageBuffer, StorageBuffer]
  private readonly params: StorageBuffer
  private readonly paramsU32 = new Uint32Array(16)
  private readonly paramsF32 = new Float32Array(this.paramsU32.buffer)
  private readonly move: [ComputeShader, ComputeShader]
  private readonly react: [ComputeShader, ComputeShader]
  private readonly paint: [ComputeShader, ComputeShader]
  private readonly render: [ComputeShader, ComputeShader]
  private readonly tick: ComputeShader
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
    const elems = new StorageBuffer(engine, elemTable.byteLength)
    elems.update(elemTable)

    const rules = buildRuleTable(buildRules())
    const ruleBuf = new StorageBuffer(engine, rules.byteLength)
    ruleBuf.update(rules)
    this.paramsU32[0] = width
    this.paramsU32[1] = height
    this.paramsU32[3] = rules.length / 4

    this.params = new StorageBuffer(engine, 64)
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
      const cs = make(`move${p}`, MOVE_WGSL, { cells: 0, elems: 1, params: 2, counter: 3 })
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
        rules: 5,
      })
      cs.setStorageBuffer('src', this.cells[p])
      cs.setStorageBuffer('dst', this.cells[1 - p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageBuffer('counter', counter)
      cs.setStorageBuffer('rules', ruleBuf)
      return cs
    })
    this.paint = pair((p) => {
      const cs = make(`paint${p}`, PAINT_WGSL, { cells: 0, elems: 1, params: 2 })
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      return cs
    })
    this.render = pair((p) => {
      const cs = make(`render${p}`, RENDER_WGSL, { cells: 0, elems: 1, params: 2, tex: 3 })
      cs.setStorageBuffer('cells', this.cells[p])
      cs.setStorageBuffer('elems', elems)
      cs.setStorageBuffer('params', this.params)
      cs.setStorageTexture('tex', this.texture)
      return cs
    })
    this.tick = make('tick', TICK_WGSL, { counter: 0 })
    this.tick.setStorageBuffer('counter', counter)
  }

  /** Paint strength (0..255) for an element: how many cells of a brush stroke get filled. */
  fillFor(simId: number): number {
    return this.fillByElement[simId * ELEMENT_STRIDE + F.fill] ?? 255
  }

  private all(): ComputeShader[] {
    return [...this.move, ...this.react, ...this.paint, ...this.render, this.tick]
  }

  /** Dev/debug only: reads the current cell grid back to the CPU (slow). */
  async debugRead(): Promise<Uint32Array> {
    const data = await this.cells[this.cur]!.read()
    return new Uint32Array(data.buffer, data.byteOffset, this.width * this.height)
  }

  isReady(): boolean {
    return this.all().every((c) => c.isReady())
  }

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
      this.cur = 0
    }

    const u = this.paramsU32
    const f = this.paramsF32
    const p = input.paint
    u[4] = p ? 1 : 0
    if (p) {
      u[5] = p.simId
      u[6] = p.shape === 'circle' ? 0 : 1
      u[7] = this.fillFor(p.simId)
      f[8] = p.x0
      f[9] = p.y0
      f[10] = p.x1
      f[11] = p.y1
      f[12] = p.radius
    }
    u[13] = input.frame
    u[14] = input.frame
    this.params.update(u)

    if (p) this.dispatchGrid(this.paint[this.cur]!)

    const mx = Math.ceil(this.width / 16)
    const my = Math.ceil(this.height / 16)
    for (let i = 0; i < input.steps; i++) {
      this.move[this.cur]!.dispatch(mx, my)
      this.react[this.cur]!.dispatch(Math.ceil(this.width / 8), Math.ceil(this.height / 8))
      this.tick.dispatch(1)
      this.cur = 1 - this.cur
    }
    this.dispatchGrid(this.render[this.cur]!)
  }
}

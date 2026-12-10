import HavokPhysics from '@babylonjs/havok'
// Importing the WASM as a URL makes Vite emit it as a hashed asset, which the PWA precache picks up.
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url'
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin'
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate'
import {
  PhysicsConstraintAxis,
  PhysicsConstraintMotorType,
  PhysicsShapeType,
} from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin'
// Side-effect import: defines Scene.enablePhysics / getPhysicsEngine (not pulled in by the v2 component alone).
import '@babylonjs/core/Physics/joinedPhysicsEngineComponent'
import '@babylonjs/core/Physics/v2/physicsEngineComponent'
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody'
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin'
import { PhysicsShapeBox, PhysicsShapeContainer } from '@babylonjs/core/Physics/v2/physicsShape'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import {
  BallAndSocketConstraint,
  Physics6DoFConstraint,
} from '@babylonjs/core/Physics/v2/physicsConstraint'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { Scene } from '@babylonjs/core/scene'
import { CELL } from './world.ts'
import type { BodySense, BodyState } from './sim/simulation.ts'

let worldHeight = 0
let worldWidth = 0

/** Sand bearing capacity in crate-density units: lighter bodies rest on sand, heavier ones sink. */
const BEARING_CAPACITY = 11

/** World gravity in world units/s². The world is 2D, so only Y matters. */
const GRAVITY = -30

/** 0 down, 1 up, 2 left, 3 right, 4 toward the world centre, 5 away from it. */
let gravityMode = 0
const FALL_DIRS: readonly [number, number][] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
]

/** Unit vector (world, y up) that things fall along at `pos`. */
function fallDir(pos: Vector3): Vector3 {
  if (gravityMode < 4) {
    const [x, y] = FALL_DIRS[gravityMode]!
    return new Vector3(x, y, 0)
  }
  const d = new Vector3(worldWidth / 2 - pos.x, worldHeight / 2 - pos.y, 0)
  if (gravityMode === 5) d.scaleInPlace(-1)
  const l = d.length()
  return l < 1e-3 ? new Vector3(0, -1, 0) : d.scaleInPlace(1 / l)
}

/** Switches gravity for the rigid bodies, matching the grid's mode. */
export function setGravityMode(scene: Scene, simMode: number): void {
  // Newtonian mode (6) pulls matter in the grid; bodies just fall down.
  const mode = simMode === 6 ? 0 : simMode
  gravityMode = mode
  const engine = scene.getPhysicsEngine()
  if (!engine) return
  if (mode < 4) {
    const [x, y] = FALL_DIRS[mode]!
    engine.setGravity(new Vector3(x * -GRAVITY, y * -GRAVITY, 0))
  } else {
    engine.setGravity(Vector3.Zero())
  }
  for (const c of crates) c.body.setLinearVelocity(c.body.getLinearVelocity().scale(0.98))
}

/** Radial gravity has no engine-wide vector, so pull every body toward (or away from) the centre. */
export function applyRadialGravity(): void {
  if (gravityMode < 4) return
  for (const c of crates) {
    c.body.applyForce(fallDir(c.node.position).scale(c.def.mass * -GRAVITY), c.node.position)
  }
}

/** Loads the Havok WASM and enables physics on the scene. */
export async function enablePhysics(scene: Scene): Promise<void> {
  const havok = await HavokPhysics({ locateFile: () => havokWasmUrl })
  const ok = scene.enablePhysics(new Vector3(0, GRAVITY, 0), new HavokPlugin(true, havok))
  if (!ok || !scene.getPhysicsEngine()) throw new Error('Failed to enable Havok physics.')
}

function staticBox(scene: Scene, name: string, size: Vector3, position: Vector3): void {
  const box = MeshBuilder.CreateBox(name, { width: size.x, height: size.y, depth: size.z }, scene)
  box.position.copyFrom(position)
  box.isVisible = false
  new PhysicsAggregate(
    box,
    PhysicsShapeType.BOX,
    { mass: 0, restitution: 0.2, friction: 0.7 },
    scene,
  )
}

/** Invisible floor, walls and ceiling around a world spanning (0,0)..(width,height). */
export function createBounds(scene: Scene, width: number, height: number): void {
  worldHeight = height
  worldWidth = width
  const t = 4
  const depth = 8
  staticBox(scene, 'floor', new Vector3(width + 2 * t, t, depth), new Vector3(width / 2, -t / 2, 0))
  staticBox(
    scene,
    'ceiling',
    new Vector3(width + 2 * t, t, depth),
    new Vector3(width / 2, height + 8 + t / 2, 0),
  )
  staticBox(scene, 'wallL', new Vector3(t, height * 4, depth), new Vector3(-t / 2, height, 0))
  staticBox(
    scene,
    'wallR',
    new Vector3(t, height * 4, depth),
    new Vector3(width + t / 2, height, 0),
  )
}

export const MAX_BOXES = 32
const BOX_DEPTH = 2.4
/** Simulation steps per frame at 1x (keeps per-step velocities consistent with the grid). */
const STEPS_PER_FRAME = 3

/** Everything Havok owns. `rope` is a spawner (a chain of `link`s); `chunk` is debris. */
export type BoxKind =
  | 'box'
  | 'ironbox'
  | 'ball'
  | 'plank'
  | 'rope'
  | 'motor'
  | 'seesaw'
  | 'paddle'
  | 'beam'
  | 'link'
  | 'chunk'
export const RIGID_KINDS: readonly BoxKind[] = [
  'box',
  'ironbox',
  'ball',
  'plank',
  'rope',
  'motor',
  'seesaw',
]
/** Spawners: they build several parts and joints instead of one body. */
type Spawner = 'rope' | 'motor' | 'seesaw'

interface KindDef {
  shape: 'box' | 'ball'
  /** World size: width and height of a box, or the diameter of a ball (w). */
  w: number
  h: number
  mass: number
  /** Density in the grid's units: floats where the surrounding matter is denser. */
  density: number
  color: [number, number, number]
  restitution: number
  friction: number
  flammable: boolean
  /** Can a blast break it into chunks? */
  brittle: boolean
}

const KINDS: Record<Exclude<BoxKind, Spawner>, KindDef> = {
  box: {
    shape: 'box',
    w: 2.4,
    h: 2.4,
    mass: 1,
    density: 4,
    color: [0.78, 0.55, 0.3],
    restitution: 0.25,
    friction: 0.7,
    flammable: true,
    brittle: true,
  },
  ironbox: {
    shape: 'box',
    w: 2.4,
    h: 2.4,
    mass: 3.6,
    density: 14,
    color: [0.55, 0.58, 0.68],
    restitution: 0.1,
    friction: 0.7,
    flammable: false,
    brittle: false,
  },
  ball: {
    shape: 'ball',
    w: 2.4,
    h: 2.4,
    mass: 0.8,
    density: 2.5,
    color: [0.9, 0.3, 0.35],
    restitution: 0.75,
    friction: 0.5,
    flammable: false,
    brittle: false,
  },
  plank: {
    shape: 'box',
    w: 7.2,
    h: 0.7,
    mass: 1.2,
    density: 4,
    color: [0.62, 0.42, 0.22],
    restitution: 0.15,
    friction: 0.8,
    flammable: true,
    brittle: true,
  },
  paddle: {
    shape: 'box',
    w: 9,
    h: 0.8,
    mass: 2,
    density: 6,
    color: [0.45, 0.6, 0.78],
    restitution: 0.1,
    friction: 0.5,
    flammable: false,
    brittle: false,
  },
  beam: {
    shape: 'box',
    w: 11,
    h: 0.9,
    mass: 2.4,
    density: 4,
    color: [0.7, 0.5, 0.26],
    restitution: 0.1,
    friction: 0.9,
    flammable: true,
    brittle: false,
  },
  link: {
    shape: 'box',
    w: 0.9,
    h: 0.5,
    mass: 0.12,
    density: 4.5,
    color: [0.72, 0.62, 0.42],
    restitution: 0.1,
    friction: 0.6,
    flammable: true,
    brittle: false,
  },
  chunk: {
    shape: 'box',
    w: 0.9,
    h: 0.9,
    mass: 0.2,
    density: 4,
    color: [0.7, 0.5, 0.28],
    restitution: 0.3,
    friction: 0.7,
    flammable: true,
    brittle: false,
  },
}

type Solid = Exclude<BoxKind, Spawner>

interface Crate {
  kind: Solid
  def: KindDef
  body: PhysicsBody
  node: TransformNode
  lastVy: number
  lastVx: number
  wasSubmerged: boolean
  /** Seconds spent in flames: burns up past a threshold. */
  burn: number
  /** Fixed pivot this body hangs from (rope end, motor hub, see-saw fulcrum). */
  hub?: TransformNode
}

const crates: Crate[] = []
/** Frames to ignore grid feedback after the crate list changed (readback is a few frames old). */
let settle = 0

export interface PhysicsEvents {
  /** A crate hit something hard: strength is the speed change (world units/s). */
  impact?(strength: number, kind: BoxKind): void
  /** A crate plunged into liquid or powder at this speed. */
  splash?(speed: number, kind: BoxKind): void
  /** A crate was blown apart by a pressure wave. */
  shatter?(strength: number): void
  /** A crate burnt up (world position): the grid should get flames and ash there. */
  burnt?(x: number, y: number): void
}
let events: PhysicsEvents = {}
export function setPhysicsEvents(e: PhysicsEvents): void {
  events = e
}

export function boxCount(): number {
  return crates.length
}

function makeCrate(
  scene: Scene,
  kind: Solid,
  position: Vector3,
  angle: number,
  velocity?: Vector3,
): Crate {
  const d = KINDS[kind]
  const mesh =
    d.shape === 'ball'
      ? MeshBuilder.CreateSphere('ball', { diameter: d.w, segments: 16 }, scene)
      : MeshBuilder.CreateBox(
          kind,
          { width: d.w, height: d.h, depth: Math.min(BOX_DEPTH, Math.max(d.h, 0.9)) },
          scene,
        )
  mesh.position.set(position.x, position.y, 0)
  mesh.rotation.z = angle
  const mat = new StandardMaterial(`${kind}Mat`, scene)
  mat.diffuseColor = new Color3(...d.color).scale(0.85 + Math.random() * 0.3)
  mat.emissiveColor = mat.diffuseColor.scale(0.25)
  mesh.material = mat
  const agg = new PhysicsAggregate(
    mesh,
    d.shape === 'ball' ? PhysicsShapeType.SPHERE : PhysicsShapeType.BOX,
    { mass: d.mass, restitution: d.restitution, friction: d.friction },
    scene,
  )
  // Only rotation about Z is allowed; X/Y inertia of 0 locks the other axes.
  const inertia =
    d.shape === 'ball' ? (d.mass * (d.w / 2) ** 2) / 2 : (d.mass * (d.w * d.w + d.h * d.h)) / 12
  agg.body.setMassProperties({ mass: d.mass, inertia: new Vector3(0, 0, inertia) })
  if (velocity) agg.body.setLinearVelocity(velocity)
  const c: Crate = {
    kind,
    def: d,
    body: agg.body,
    node: mesh,
    lastVy: 0,
    lastVx: 0,
    wasSubmerged: false,
    burn: 0,
  }
  crates.push(c)
  settle = 8
  return c
}

/** A fixed pin in the world with a joint to `c` at `local` (an anchor, a hub, a fulcrum). */
function makeHub(
  scene: Scene,
  at: Vector3,
  c: Crate,
  local: Vector3,
  hinge?: Physics6DoFConstraint,
): TransformNode {
  const mesh = MeshBuilder.CreateSphere('hub', { diameter: 0.7, segments: 8 }, scene)
  mesh.position.copyFrom(at)
  const mat = new StandardMaterial('hubMat', scene)
  mat.diffuseColor = new Color3(0.8, 0.8, 0.85)
  mat.emissiveColor = new Color3(0.25, 0.25, 0.3)
  mesh.material = mat
  const agg = new PhysicsAggregate(mesh, PhysicsShapeType.SPHERE, { mass: 0 }, scene)
  const joint =
    hinge ??
    new BallAndSocketConstraint(
      Vector3.Zero(),
      local,
      new Vector3(0, 0, 1),
      new Vector3(0, 0, 1),
      scene,
    )
  agg.body.addConstraint(c.body, joint)
  return mesh
}

/** A paddle on a motorised hinge (a Havok angular motor), or a free see-saw beam on a fulcrum. */
function spawnHinged(scene: Scene, position: Vector3, motor: boolean): boolean {
  if (crates.length + 1 > MAX_BOXES) return false
  const c = makeCrate(scene, motor ? 'paddle' : 'beam', position, 0)
  // A hinge is a 6-DoF joint with every axis locked except rotation about Z, which can be motorised.
  const lock = [
    PhysicsConstraintAxis.LINEAR_X,
    PhysicsConstraintAxis.LINEAR_Y,
    PhysicsConstraintAxis.LINEAR_Z,
    PhysicsConstraintAxis.ANGULAR_X,
    PhysicsConstraintAxis.ANGULAR_Y,
  ].map((axis) => ({ axis, minLimit: 0, maxLimit: 0 }))
  const hinge = new Physics6DoFConstraint(
    {
      pivotA: Vector3.Zero(),
      pivotB: Vector3.Zero(),
      axisA: new Vector3(1, 0, 0),
      axisB: new Vector3(1, 0, 0),
      perpAxisA: new Vector3(0, 1, 0),
      perpAxisB: new Vector3(0, 1, 0),
    },
    lock,
    scene,
  )
  if (motor) {
    hinge.setAxisMotorType(PhysicsConstraintAxis.ANGULAR_Z, PhysicsConstraintMotorType.VELOCITY)
    hinge.setAxisMotorTarget(PhysicsConstraintAxis.ANGULAR_Z, 2.2)
    hinge.setAxisMotorMaxForce(PhysicsConstraintAxis.ANGULAR_Z, 400)
  }
  c.hub = makeHub(scene, position.clone(), c, Vector3.Zero(), hinge)
  return true
}

/** A chain of links joined by ball-and-socket constraints (Havok joints). */
function spawnRope(scene: Scene, position: Vector3): boolean {
  const links = 9
  const d = KINDS.link
  if (crates.length + links > MAX_BOXES) return false
  let prev: Crate | null = null
  for (let i = 0; i < links; i++) {
    const c = makeCrate(
      scene,
      'link',
      new Vector3(position.x + (i - links / 2) * (d.w + 0.04), position.y, 0),
      0,
    )
    if (i === 0)
      c.hub = makeHub(
        scene,
        c.node.position.add(new Vector3(-d.w / 2 - 0.02, 0, 0)),
        c,
        new Vector3(-d.w / 2 - 0.02, 0, 0),
      )
    if (prev) {
      const joint = new BallAndSocketConstraint(
        new Vector3(d.w / 2 + 0.02, 0, 0),
        new Vector3(-d.w / 2 - 0.02, 0, 0),
        new Vector3(0, 0, 1),
        new Vector3(0, 0, 1),
        scene,
      )
      prev.body.addConstraint(c.body, joint)
    }
    prev = c
  }
  return true
}

/** Drops a dynamic body at the given position. Motion is locked to the XY plane (2D). */
export function spawnBox(
  scene: Scene,
  position: Vector3,
  kind: BoxKind = 'box',
  angle = (Math.random() - 0.5) * 0.6,
): boolean {
  if (kind === 'rope') return spawnRope(scene, position)
  if (kind === 'motor' || kind === 'seesaw') return spawnHinged(scene, position, kind === 'motor')
  if (crates.length >= MAX_BOXES) return false
  makeCrate(scene, kind, position, kind === 'plank' ? angle * 0.3 : angle)
  return true
}

/** Call every frame: keeps bodies in the 2D plane and reports impacts. */
export function constrainTo2D(): void {
  for (const c of crates) {
    const b = c.body
    const v = b.getLinearVelocity()
    if (v.z !== 0) b.setLinearVelocity(new Vector3(v.x, v.y, 0))
    const w = b.getAngularVelocity()
    if (w.x !== 0 || w.y !== 0) b.setAngularVelocity(new Vector3(0, 0, w.z))
    const dv = Math.hypot(v.x - c.lastVx, v.y - c.lastVy)
    if (dv > 6 && !c.wasSubmerged && c.kind !== 'link' && c.kind !== 'chunk') {
      events.impact?.(dv, c.kind)
    }
    c.lastVx = v.x
    c.lastVy = v.y
  }
}

/** The bodies as the grid sees them (cell coordinates, y down; per-step velocities). */
export function bodyStates(): BodyState[] {
  const k = 1 / (60 * STEPS_PER_FRAME)
  return crates.map((c) => {
    const p = c.node.position
    const v = c.body.getLinearVelocity()
    const w = c.body.getAngularVelocity()
    const ball = c.def.shape === 'ball'
    return {
      x: p.x / CELL,
      y: (worldHeight - p.y) / CELL,
      halfW: c.def.w / 2 / CELL,
      halfH: ball ? -1 : c.def.h / 2 / CELL,
      // The grid's y axis is flipped, so rotation flips sign too.
      angle: -c.node.rotation.z,
      vx: (v.x / CELL) * k,
      vy: (-v.y / CELL) * k,
      omega: -w.z * k,
    }
  })
}

function removeCrate(c: Crate): void {
  const i = crates.indexOf(c)
  if (i >= 0) crates.splice(i, 1)
  c.node.dispose()
  c.hub?.dispose()
  settle = 8
}

/**
 * Applies what the grid did to each body: buoyancy and drag from liquids and powders, wind
 * push, pressure-wave force, and heat (wood burns, brittle things break into chunks).
 * `sense[i]` belongs to body `i`.
 */
export function applyGridForces(sense: readonly BodySense[], dt: number): void {
  if (settle > 0) {
    settle--
    return
  }
  const g = -GRAVITY
  const toWorld = CELL * 60 * STEPS_PER_FRAME // cells/step -> world units/s
  const toRemove: { c: Crate; burn: boolean; blast: boolean }[] = []
  for (let i = 0; i < crates.length && i < sense.length; i++) {
    const c = crates[i]!
    const s = sense[i]!
    const body = c.body
    const pos = c.node.position
    const v = body.getLinearVelocity()
    const w = body.getAngularVelocity()
    const m = c.def.mass

    // Buoyancy: weight of the displaced matter, applied at its centre.
    const up = (m * g * s.meanDensity) / c.def.density
    if (up > 0) {
      const at = new Vector3(pos.x + s.centroidX * CELL, pos.y - s.centroidY * CELL, 0)
      body.applyForce(fallDir(pos).scale(-up), at)
    }

    // Bearing: loose sand under the body's lowest third carries its weight (grains lock up under
    // load), up to a capacity. Light bodies come to rest on a pile; very dense ones, like iron,
    // exceed it and keep sinking slowly. Only the part buoyancy has not already supplied is added,
    // so a body never rises out of sand just because it touches it.
    if (s.bearing > 0) {
      const support = Math.min(1, (s.bearing * BEARING_CAPACITY) / c.def.density)
      const extra = Math.max(0, m * g * support - Math.max(0, up))
      if (extra > 0) body.applyForce(fallDir(pos).scale(-extra), pos)
      // Dry friction against the grains: sliding sideways on a pile is slow.
      const along = fallDir(pos)
      const lat = new Vector3(
        v.x - along.x * (v.x * along.x + v.y * along.y),
        v.y - along.y * (v.x * along.x + v.y * along.y),
        0,
      )
      body.applyForce(lat.scale(-m * 5 * s.bearing), pos)
    }

    // Drag: thick media (sand) resist more than water.
    const medium = s.submerged > 0 ? s.meanDensity / s.submerged : 0
    const thick = 1 + Math.max(0, medium - 6) * 0.35
    const speed = Math.hypot(v.x, v.y)
    const drag = s.submerged * thick * (2.2 + 0.25 * speed)
    body.applyForce(new Vector3(-v.x * drag * m, -v.y * drag * m, 0), pos)
    if (s.submerged > 0) {
      body.setAngularVelocity(
        new Vector3(0, 0, w.z * (1 - Math.min(0.25, 0.08 * s.submerged * thick))),
      )
    }

    // Wind: relative air speed pushes lightweight bodies around.
    const free = 1 - s.submerged
    const wvx = s.airVx * toWorld
    const wvy = -s.airVy * toWorld
    const wind = 1.4 * free
    body.applyForce(new Vector3((wvx - v.x) * wind * m, (wvy - v.y) * wind * m, 0), pos)

    // Pressure gradient (blasts): force points down the gradient.
    const K = 60 * m
    body.applyForce(new Vector3(-s.gradX * K, s.gradY * K, 0), pos)

    // Heat: wood catches fire in flames and burns up; a hard enough blast breaks brittle things.
    const hot = s.hotFraction > 0.1 || s.temperature > 520
    c.burn = hot && c.def.flammable ? c.burn + dt : Math.max(0, c.burn - dt * 0.5)
    if (c.burn > 2.2) toRemove.push({ c, burn: true, blast: false })
    else if (c.def.brittle && Math.hypot(s.gradX, s.gradY) > 3) {
      toRemove.push({ c, burn: false, blast: true })
    }

    // Splash feedback for the sound engine.
    const nowIn = s.submerged > 0.25
    if (nowIn && !c.wasSubmerged && v.y < -3 && c.kind !== 'link') events.splash?.(-v.y, c.kind)
    c.wasSubmerged = nowIn
  }

  for (const r of toRemove) {
    const scene = r.c.node.getScene()
    const p = r.c.node.position.clone()
    const v = r.c.body.getLinearVelocity().clone()
    removeCrate(r.c)
    if (r.burn) events.burnt?.(p.x, p.y)
    else {
      events.shatter?.(1)
      // Break into four chunks flung outwards, so a blast leaves real debris Havok keeps simulating.
      for (let k = 0; k < 4 && crates.length < MAX_BOXES; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.random()
        const dir = new Vector3(Math.cos(a), Math.sin(a), 0)
        makeCrate(
          scene,
          'chunk',
          p.add(dir.scale(0.6)),
          Math.random() * 3,
          v.add(dir.scale(6 + Math.random() * 5)),
        )
      }
    }
  }
}

export interface BoxSnapshot {
  kind: string
  x: number
  y: number
  angle: number
}

export function snapshotBoxes(): BoxSnapshot[] {
  return crates.map((c) => ({
    kind: c.kind,
    x: c.node.position.x,
    y: c.node.position.y,
    angle: c.node.rotation.z,
  }))
}

/** Restores saved bodies. Rope links come back loose (joints are not saved). */
export function restoreBoxes(scene: Scene, list: readonly BoxSnapshot[]): void {
  clearBoxes()
  for (const b of list) {
    if (b.kind === 'paddle' || b.kind === 'beam' || !(b.kind in KINDS)) continue
    if (crates.length < MAX_BOXES)
      makeCrate(scene, b.kind as Solid, new Vector3(b.x, b.y, 0), b.angle)
  }
}

/** Removes every body. */
export function clearBoxes(): void {
  for (const c of crates) {
    c.node.dispose()
    c.hub?.dispose()
  }
  crates.length = 0
  settle = 8
}

let terrain: { body: PhysicsBody; node: TransformNode } | null = null
let terrainHash = 0

/** Merges solid cells into as few rectangles as possible (rows of runs, extended downwards). */
export function mergeRects(
  mask: Uint8Array,
  cols: number,
  rows: number,
): { x0: number; x1: number; y0: number; y1: number }[] {
  const done: { x0: number; x1: number; y0: number; y1: number }[] = []
  let open = new Map<string, { x0: number; x1: number; y0: number; y1: number }>()
  for (let y = 0; y < rows; y++) {
    const next = new Map<string, { x0: number; x1: number; y0: number; y1: number }>()
    let x = 0
    while (x < cols) {
      if (!mask[y * cols + x]) {
        x++
        continue
      }
      const x0 = x
      while (x < cols && mask[y * cols + x]) x++
      const key = `${x0}-${x}`
      const r = open.get(key)
      if (r) {
        r.y1 = y + 1
        next.set(key, r)
        open.delete(key)
      } else next.set(key, { x0, x1: x, y0: y, y1: y + 1 })
    }
    for (const r of open.values()) done.push(r)
    open = next
  }
  for (const r of open.values()) done.push(r)
  return done
}

/**
 * Rebuilds the static collider for the grid's solid walls so crates rest on and bump into them.
 * `mask` is the coarse solid map (one entry per 4x4 cells). Skipped when nothing changed.
 */
export function updateTerrain(scene: Scene, mask: Uint8Array, cols: number, rows: number): void {
  let hash = 2166136261
  for (let i = 0; i < mask.length; i++) hash = Math.imul(hash ^ mask[i]!, 16777619)
  hash >>>= 0
  if (hash === terrainHash) return
  terrainHash = hash
  if (terrain) {
    terrain.body.shape?.dispose()
    terrain.body.dispose()
    terrain.node.dispose()
    terrain = null
  }
  const rects = mergeRects(mask, cols, rows)
  if (rects.length === 0) return
  const unit = CELL * 4
  const container = new PhysicsShapeContainer(scene)
  for (const r of rects) {
    const w = (r.x1 - r.x0) * unit
    const hh = (r.y1 - r.y0) * unit
    const box = new PhysicsShapeBox(
      Vector3.Zero(),
      Quaternion.Identity(),
      new Vector3(w, hh, 8),
      scene,
    )
    box.material = { friction: 0.7, restitution: 0.15 }
    container.addChild(
      box,
      new Vector3(((r.x0 + r.x1) / 2) * unit, worldHeight - ((r.y0 + r.y1) / 2) * unit, 0),
    )
  }
  const node = new TransformNode('terrain', scene)
  const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, scene)
  body.shape = container
  body.setMassProperties({ mass: 0 })
  terrain = { body, node }
}

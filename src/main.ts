import './ui/ui.css'
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine'
import { Scene } from '@babylonjs/core/scene'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color4 } from '@babylonjs/core/Maths/math.color'
import {
  applyGridForces,
  bodyStates,
  boxCount,
  clearBoxes,
  constrainTo2D,
  createBounds,
  enablePhysics,
  setPhysicsEvents,
  setGravityMode,
  applyRadialGravity,
  spawnBox,
  updateTerrain,
} from './physics.ts'
import { audio } from './audio/audio.ts'
import { initPersistence } from './game/persist.ts'
import { particleIdOf, simIdOf, wallIdOf } from './sim/tables.ts'
import { getElement } from './sim/elements.ts'
import { setupPwa } from './pwa.ts'
import { game } from './game/state.ts'
import { settings } from './game/settings.ts'
import { Painter } from './game/painter.ts'
import { Simulation, type PaintRequest } from './sim/simulation.ts'
import { World } from './world.ts'
import { toast } from './ui/toast.ts'
import { createHud } from './ui/hud.ts'
import { createMenu } from './ui/menu.ts'
import { createBrushCursor } from './ui/brush-cursor.ts'
import { setupShortcuts } from './ui/shortcuts.ts'

/** Simulation grid. Even dimensions are required by the 2x2 block update. */
const GRID_W = 768
const GRID_H = 432
/** Simulation steps per rendered frame at 1x speed. */
const BASE_STEPS = 3

function unlockAudio() {
  audio.unlock()
}

function applyAudio() {
  audio.setEnabled(settings.get().sound)
  audio.setVolume(settings.get().volume)
}

function applyScale() {
  document.documentElement.style.setProperty('--ui-scale', String(settings.get().uiScale))
}

async function main() {
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!

  if (!(await WebGPUEngine.IsSupportedAsync)) {
    document.body.textContent = 'WebGPU is not supported in this browser.'
    return
  }

  const engine = new WebGPUEngine(canvas, { antialias: false })
  await engine.initAsync()

  const scene = new Scene(engine)
  scene.clearColor = new Color4(0.04, 0.04, 0.07, 1)
  new HemisphericLight('light', new Vector3(0.3, 1, -0.7), scene)

  const sim = new Simulation(engine, scene, GRID_W, GRID_H)
  const world = new World(scene, canvas, GRID_W, GRID_H, sim.texture)
  await enablePhysics(scene)
  createBounds(scene, world.worldW, world.worldH)

  // Game shell: HUD, menus, shortcuts. The simulation reads `game` state every frame.
  const hud = createHud({ onMenu: () => game.set({ screen: 'paused' }) })
  createMenu()
  createBrushCursor(canvas, () => world.pxPerCell())
  setupShortcuts()
  settings.subscribe(applyScale)
  applyScale()

  const painter = new Painter(canvas, world, (kind, x, y) => {
    const p = world.worldFromCell(x, y)
    const spawn = () => {
      if (!spawnBox(scene, p, kind))
        toast('Too many crates: clear some first.', { kind: 'warning' })
    }
    // The first crate would otherwise fall through walls the collider has not been built for yet.
    if (boxCount() > 0) return spawn()
    terrainBusy = true
    sim
      .readSolidMask()
      .then(({ mask, cols, rows }) => updateTerrain(scene, mask, cols, rows))
      .catch(() => {})
      .finally(() => {
        terrainBusy = false
        spawn()
      })
  })
  initPersistence(sim, scene)

  // Sound: browsers need a user gesture first. UI clicks get a blip; picking an element chimes.
  window.addEventListener('pointerdown', unlockAudio)
  window.addEventListener('keydown', unlockAudio)
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button:not(.chip)')) audio.click()
  })
  let lastEl = game.get().element
  game.subscribe((s) => {
    if (s.element !== lastEl) {
      lastEl = s.element
      audio.pick(s.category)
    }
  })
  settings.subscribe(applyAudio)
  applyAudio()
  setPhysicsEvents({
    impact: (strength, kind) => audio.thud(strength, kind),
    splash: (speed) => audio.splash(speed),
    shatter: (strength) => {
      audio.shatter()
      audio.boom(strength * 0.25)
    },
    burnt: (x, y) => {
      const c = world.cellFromWorld(x, y)
      pendingPaints.push({
        x0: c.x,
        y0: c.y,
        x1: c.x,
        y1: c.y,
        radius: 6,
        shape: 'circle',
        simId: simIdOf('fire')!,
      })
      pendingPaints.push({
        x0: c.x,
        y0: c.y + 3,
        x1: c.x,
        y1: c.y + 3,
        radius: 5,
        shape: 'circle',
        simId: simIdOf('ash')!,
      })
    },
  })

  const pendingPaints: PaintRequest[] = []
  let frame = 0
  let terrainBusy = false
  let lastGravity = 0
  let lastBoxes = 0
  let accumulator = 0
  let lastStep = game.get().stepToken
  let lastClear = game.get().clearToken
  scene.onBeforeRenderObservable.add(() => {
    const s = game.get()
    frame++

    // Steps this frame: speed multiplier, a single step on request while paused.
    let steps = 0
    if (s.screen !== 'paused' && !s.simPaused) {
      accumulator += BASE_STEPS * s.speed
      steps = Math.floor(accumulator)
      accumulator -= steps
    }
    if (s.stepToken !== lastStep) {
      lastStep = s.stepToken
      steps += 1
    }
    const clear = s.clearToken !== lastClear
    if (clear) {
      lastClear = s.clearToken
      clearBoxes()
    }

    const paint = painter.consume() ?? pendingPaints.shift() ?? null
    sim.setBodies(bodyStates())
    sim.frame({ paint, steps, clear, frame, overlay: s.overlay, gravity: s.gravity })
    if (s.gravity !== lastGravity) {
      lastGravity = s.gravity
      setGravityMode(scene, s.gravity)
    }
    if (steps > 0) applyRadialGravity()
    constrainTo2D()
    if (boxCount() > 0 && steps > 0) {
      applyGridForces(sim.bodySense(), engine.getDeltaTime() / 1000)
    }

    // Keep the rigid-body colliders in step with the grid's walls (a few times a second).
    const boxes = boxCount()
    const boxesChanged = boxes !== lastBoxes
    lastBoxes = boxes
    if (boxes > 0 && (frame % 12 === 0 || boxesChanged) && !terrainBusy) {
      terrainBusy = true
      sim
        .readSolidMask()
        .then(({ mask, cols, rows }) => updateTerrain(scene, mask, cols, rows))
        .catch(() => {})
        .finally(() => {
          terrainBusy = false
        })
    }

    // Sound that follows the world.
    const active = s.screen === 'playing' && !s.simPaused
    const cat = paint ? getElement(s.element)?.category : undefined
    audio.brushing(
      cat && (simIdOf(s.element) !== undefined || wallIdOf(s.element) || particleIdOf(s.element))
        ? cat
        : null,
      s.brushSize / 24,
    )
    audio.ambient(sim.worldStats(), active)
  })

  if (import.meta.env.DEV) (window as unknown as { sim: Simulation }).sim = sim
  if (import.meta.env.DEV) {
    // Dev helper: window.draw('wire', x0, y0, x1, y1, radius) paints a line of cells.
    ;(window as unknown as { draw: unknown }).draw = (
      id: string,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      radius = 0,
    ) =>
      pendingPaints.push({
        x0,
        y0,
        x1,
        y1,
        radius,
        shape: 'circle',
        simId: simIdOf(id) ?? 0,
        wall: wallIdOf(id),
        particle: particleIdOf(id),
      })
  }
  if (import.meta.env.DEV) void import('./debug.ts').then((m) => m.setupDebug(scene))
  engine.runRenderLoop(() => {
    scene.render()
    hud.fps(engine.getFps())
  })
  window.addEventListener('resize', () => {
    engine.resize()
    world.resize()
  })
}

setupPwa()
void main()

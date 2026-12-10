import './ui/ui.css'
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine'
import { Scene } from '@babylonjs/core/scene'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color4 } from '@babylonjs/core/Maths/math.color'
import { clearBoxes, constrainTo2D, createBounds, enablePhysics, spawnBox } from './physics.ts'
import { setupPwa } from './pwa.ts'
import { game } from './game/state.ts'
import { settings } from './game/settings.ts'
import { Painter } from './game/painter.ts'
import { Simulation } from './sim/simulation.ts'
import { World } from './world.ts'
import { createHud } from './ui/hud.ts'
import { createMenu } from './ui/menu.ts'
import { createBrushCursor } from './ui/brush-cursor.ts'
import { setupShortcuts } from './ui/shortcuts.ts'

/** Simulation grid. Even dimensions are required by the 2x2 block update. */
const GRID_W = 768
const GRID_H = 432
/** Simulation steps per rendered frame at 1x speed. */
const BASE_STEPS = 3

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

  const painter = new Painter(canvas, world, (x, y) => {
    const p = world.worldFromCell(x, y)
    spawnBox(scene, p)
  })

  let frame = 0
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

    sim.frame({ paint: painter.consume(), steps, clear, frame })
    constrainTo2D()
  })

  if (import.meta.env.DEV) (window as unknown as { sim: Simulation }).sim = sim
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

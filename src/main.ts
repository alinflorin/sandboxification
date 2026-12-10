import './ui/ui.css'
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine'
import { Scene } from '@babylonjs/core/scene'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color4 } from '@babylonjs/core/Maths/math.color'
import { createGround, enablePhysics, spawnBox } from './physics.ts'
import { setupPwa } from './pwa.ts'
import { toast } from './ui/toast.ts'

async function main() {
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!

  if (!(await WebGPUEngine.IsSupportedAsync)) {
    document.body.textContent = 'WebGPU is not supported in this browser.'
    return
  }

  const engine = new WebGPUEngine(canvas, { antialias: false })
  await engine.initAsync()

  const scene = new Scene(engine)
  scene.clearColor = new Color4(0.05, 0.05, 0.08, 1)
  const camera = new FreeCamera('camera', new Vector3(0, 4, -14), scene)
  camera.setTarget(new Vector3(0, 2, 0))
  new HemisphericLight('light', new Vector3(0.3, 1, -0.5), scene)

  await enablePhysics(scene)
  createGround(scene)
  spawnBox(scene, new Vector3(0, 6, 0))

  // Dummy Havok demo: click / tap to drop a box.
  canvas.addEventListener('pointerdown', () => {
    spawnBox(scene, new Vector3((Math.random() - 0.5) * 8, 7, 0))
  })
  toast('Click or tap to drop a box.', { duration: 5000 })

  if (import.meta.env.DEV) void import('./debug.ts').then((m) => m.setupDebug(scene))
  engine.runRenderLoop(() => scene.render())
  window.addEventListener('resize', () => engine.resize())
}

setupPwa()
void main()

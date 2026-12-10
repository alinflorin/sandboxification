import HavokPhysics from '@babylonjs/havok'
// Importing the WASM as a URL makes Vite emit it as a hashed asset, which the PWA precache picks up.
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url'
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin'
import { PhysicsAggregate } from '@babylonjs/core/Physics/v2/physicsAggregate'
import { PhysicsShapeType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin'
// Side-effect import: defines Scene.enablePhysics / getPhysicsEngine (not pulled in by the v2 component alone).
import '@babylonjs/core/Physics/joinedPhysicsEngineComponent'
import '@babylonjs/core/Physics/v2/physicsEngineComponent'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { Scene } from '@babylonjs/core/scene'

/** Loads the Havok WASM and enables physics on the scene. */
export async function enablePhysics(scene: Scene): Promise<void> {
  const havok = await HavokPhysics({ locateFile: () => havokWasmUrl })
  const ok = scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(true, havok))
  if (!ok || !scene.getPhysicsEngine()) throw new Error('Failed to enable Havok physics.')
}

/** Static ground plane. */
export function createGround(scene: Scene): void {
  const ground = MeshBuilder.CreateBox('ground', { width: 20, height: 0.5, depth: 6 }, scene)
  ground.position.y = -0.25
  const mat = new StandardMaterial('groundMat', scene)
  mat.diffuseColor = new Color3(0.25, 0.25, 0.3)
  ground.material = mat
  new PhysicsAggregate(ground, PhysicsShapeType.BOX, { mass: 0, restitution: 0.2 }, scene)
}

/** Drops a dynamic box at the given position. */
export function spawnBox(scene: Scene, position: Vector3): void {
  const box = MeshBuilder.CreateBox('box', { size: 1 }, scene)
  box.position.copyFrom(position)
  box.rotation.set(Math.random(), Math.random(), Math.random())
  const mat = new StandardMaterial('boxMat', scene)
  mat.diffuseColor = Color3.FromHSV(Math.random() * 360, 0.6, 0.95)
  box.material = mat
  new PhysicsAggregate(
    box,
    PhysicsShapeType.BOX,
    { mass: 1, restitution: 0.3, friction: 0.6 },
    scene,
  )
}

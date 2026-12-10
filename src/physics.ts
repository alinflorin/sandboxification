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
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody'

/** World gravity in world units/s². The world is 2D, so only Y matters. */
const GRAVITY = -30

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
  const t = 4
  const depth = 8
  staticBox(scene, 'floor', new Vector3(width + 2 * t, t, depth), new Vector3(width / 2, -t / 2, 0))
  staticBox(
    scene,
    'ceiling',
    new Vector3(width + 2 * t, t, depth),
    new Vector3(width / 2, height * 2 + t / 2, 0),
  )
  staticBox(scene, 'wallL', new Vector3(t, height * 4, depth), new Vector3(-t / 2, height, 0))
  staticBox(
    scene,
    'wallR',
    new Vector3(t, height * 4, depth),
    new Vector3(width + t / 2, height, 0),
  )
}

const BOX_SIZE = 3
const bodies: PhysicsBody[] = []

/** Drops a dynamic crate at the given position. Motion is locked to the XY plane (2D). */
export function spawnBox(scene: Scene, position: Vector3): void {
  const box = MeshBuilder.CreateBox('box', { size: BOX_SIZE }, scene)
  box.position.set(position.x, position.y, 0)
  box.rotation.z = (Math.random() - 0.5) * 0.6
  const mat = new StandardMaterial('boxMat', scene)
  mat.diffuseColor = Color3.FromHSV(Math.random() * 360, 0.55, 0.95)
  mat.emissiveColor = mat.diffuseColor.scale(0.25)
  box.material = mat
  const agg = new PhysicsAggregate(
    box,
    PhysicsShapeType.BOX,
    { mass: 1, restitution: 0.25, friction: 0.7 },
    scene,
  )
  // Only rotation about Z is allowed; X/Y inertia of 0 locks the other axes.
  const inertia = (BOX_SIZE * BOX_SIZE * 2) / 12
  agg.body.setMassProperties({ mass: 1, inertia: new Vector3(0, 0, inertia) })
  bodies.push(agg.body)
}

/** Call every frame: keeps crates in the 2D plane. */
export function constrainTo2D(): void {
  for (const b of bodies) {
    const v = b.getLinearVelocity()
    if (v.z !== 0) b.setLinearVelocity(new Vector3(v.x, v.y, 0))
    const w = b.getAngularVelocity()
    if (w.x !== 0 || w.y !== 0) b.setAngularVelocity(new Vector3(0, 0, w.z))
  }
}

/** Removes every crate. */
export function clearBoxes(): void {
  for (const b of bodies) b.transformNode?.dispose()
  bodies.length = 0
}

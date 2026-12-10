import { Camera } from '@babylonjs/core/Cameras/camera'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { Viewport } from '@babylonjs/core/Maths/math.viewport'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import type { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { settings } from './game/settings.ts'

/** World units per grid cell. */
export const CELL = 0.1

/** Screen space (CSS px, before UI scale) reserved for the HUD above and below the world. */
const TOP_INSET = 64
const BOTTOM_INSET = 150

/** The 2D world as seen by an orthographic camera, plus pointer ↔ cell mapping. */
export class World {
  readonly camera: FreeCamera
  readonly worldW: number
  readonly worldH: number
  private halfW = 1
  private halfH = 1
  private vpW = 1
  private vpH = 1
  private topPx = 0
  private readonly canvas: HTMLCanvasElement

  constructor(
    scene: Scene,
    canvas: HTMLCanvasElement,
    cols: number,
    rows: number,
    texture: RawTexture,
  ) {
    this.canvas = canvas
    this.worldW = cols * CELL
    this.worldH = rows * CELL
    const cx = this.worldW / 2
    const cy = this.worldH / 2

    this.camera = new FreeCamera('camera', new Vector3(cx, cy, -30), scene)
    this.camera.setTarget(new Vector3(cx, cy, 0))
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA
    this.camera.minZ = 0.1
    this.camera.maxZ = 100
    scene.activeCamera = this.camera

    // The simulation texture on a quad behind the rigid bodies.
    const plane = MeshBuilder.CreatePlane(
      'world',
      { width: this.worldW, height: this.worldH, sideOrientation: Mesh.DOUBLESIDE },
      scene,
    )
    plane.position.set(cx, cy, 4)
    const mat = new StandardMaterial('worldMat', scene)
    mat.disableLighting = true
    mat.emissiveTexture = texture
    mat.diffuseColor = Color3.Black()
    mat.specularColor = Color3.Black()
    mat.backFaceCulling = false
    plane.material = mat
    plane.isPickable = false

    settings.subscribe(() => this.resize())
    this.resize()
  }

  /** Recomputes the viewport and ortho bounds. Call on window resize. */
  resize(): void {
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    const scale = settings.get().uiScale
    const top = TOP_INSET * scale
    const bottom = BOTTOM_INSET * scale
    this.topPx = top
    this.vpW = w
    this.vpH = Math.max(50, h - top - bottom)
    this.camera.viewport = new Viewport(0, bottom / h, 1, this.vpH / h)

    const aspect = this.vpW / this.vpH
    const worldAspect = this.worldW / this.worldH
    if (aspect > worldAspect) {
      this.halfH = this.worldH / 2
      this.halfW = this.halfH * aspect
    } else {
      this.halfW = this.worldW / 2
      this.halfH = this.halfW / aspect
    }
    this.camera.orthoLeft = -this.halfW
    this.camera.orthoRight = this.halfW
    this.camera.orthoTop = this.halfH
    this.camera.orthoBottom = -this.halfH
  }

  /** CSS pixels covered by one grid cell. */
  pxPerCell(): number {
    return (this.vpW / (2 * this.halfW)) * CELL
  }

  /** Pointer position (CSS px relative to the canvas) → fractional cell coordinates (row 0 = top). */
  cellFromPointer(px: number, py: number): { x: number; y: number } {
    const nx = px / this.vpW
    const ny = (py - this.topPx) / this.vpH
    const wx = this.worldW / 2 + (nx - 0.5) * 2 * this.halfW
    const wy = this.worldH / 2 + (0.5 - ny) * 2 * this.halfH
    return { x: wx / CELL, y: (this.worldH - wy) / CELL }
  }

  /** World position in physics units → cell coordinates. */
  cellFromWorld(x: number, y: number): { x: number; y: number } {
    return { x: x / CELL, y: (this.worldH - y) / CELL }
  }

  /** Cell coordinates → world position in physics units. */
  worldFromCell(x: number, y: number): Vector3 {
    return new Vector3(x * CELL, this.worldH - y * CELL, 0)
  }
}

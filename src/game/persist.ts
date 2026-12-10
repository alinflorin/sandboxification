import type { Scene } from '@babylonjs/core/scene'
import type { Simulation } from '../sim/simulation.ts'
import { restoreBoxes, snapshotBoxes } from '../physics.ts'
import { audio } from '../audio/audio.ts'
import { toast } from '../ui/toast.ts'
import { currentPalette, decodeSave, encodeSave, remapCells, type SaveData } from './save.ts'
import { deleteSlot, getSlot, listSlots, putSlot, type SlotInfo } from './save-db.ts'

let sim: Simulation | null = null
let scene: Scene | null = null

export function initPersistence(s: Simulation, sc: Scene): void {
  sim = s
  scene = sc
}

async function snapshot(name: string): Promise<Uint8Array> {
  if (!sim) throw new Error('The game is still loading.')
  const cells = await sim.readCells()
  const walls = await sim.readWalls()
  const data: SaveData = {
    header: {
      w: sim.width,
      h: sim.height,
      palette: currentPalette(),
      boxes: snapshotBoxes(),
      created: Date.now(),
      name,
      hasWalls: true,
    },
    cells,
    walls,
  }
  return encodeSave(data)
}

function fail(e: unknown): void {
  audio.chime('error')
  toast(e instanceof Error ? e.message : 'Something went wrong.', { kind: 'warning' })
}

export async function saveToSlot(name: string): Promise<void> {
  try {
    await putSlot(name, await snapshot(name))
    audio.chime('save')
    toast(`Saved “${name}”.`, { kind: 'success' })
  } catch (e) {
    fail(e)
  }
}

export async function loadBytes(bytes: Uint8Array, label: string): Promise<void> {
  try {
    if (!sim || !scene) throw new Error('The game is still loading.')
    const { header, cells, walls } = await decodeSave(bytes)
    if (header.w !== sim.width || header.h !== sim.height) {
      throw new Error('This save was made with a different world size.')
    }
    remapCells(cells, header.palette)
    sim.writeCells(cells)
    sim.writeWalls(walls)
    restoreBoxes(scene, header.boxes)
    audio.chime('load')
    toast(`Loaded “${label}”.`, { kind: 'success' })
  } catch (e) {
    fail(e)
  }
}

export async function loadSlot(name: string): Promise<void> {
  try {
    const bytes = await getSlot(name)
    if (!bytes) throw new Error(`No save called “${name}”.`)
    await loadBytes(bytes, name)
  } catch (e) {
    fail(e)
  }
}

export const QUICK_SLOT = 'Quick save'
export const quickSave = () => saveToSlot(QUICK_SLOT)
export const quickLoad = () => loadSlot(QUICK_SLOT)

export async function removeSlot(name: string): Promise<void> {
  try {
    await deleteSlot(name)
  } catch (e) {
    fail(e)
  }
}

export async function slots(): Promise<SlotInfo[]> {
  try {
    return await listSlots()
  } catch (e) {
    fail(e)
    return []
  }
}

/** Downloads the current world as a .sbx file. */
export async function exportFile(name: string): Promise<void> {
  try {
    const bytes = await snapshot(name)
    const url = URL.createObjectURL(
      new Blob([bytes as BlobPart], { type: 'application/octet-stream' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = `${name.replace(/[^\w.-]+/g, '_') || 'world'}.sbx`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  } catch (e) {
    fail(e)
  }
}

export async function importFile(file: File): Promise<void> {
  await loadBytes(new Uint8Array(await file.arrayBuffer()), file.name)
}

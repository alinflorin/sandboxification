/**
 * Save files. Layout (then gzip-compressed): "SBX1", u32 header length, JSON header, raw cells.
 * The header stores the element palette by name, so saves keep working when elements are
 * added or reordered: ids are remapped on load and unknown elements become air.
 */
import { getElement } from '../sim/elements.ts'
import { SIM_ELEMENTS } from '../sim/tables.ts'
import { AMBIENT_K } from '../sim/tables.ts'

const MAGIC = [0x53, 0x42, 0x58, 0x31] // "SBX1"

export interface SaveBox {
  kind: string
  x: number
  y: number
  angle: number
}

export interface SaveHeader {
  w: number
  h: number
  /** Element ids by sim id (index 0 is air). */
  palette: string[]
  boxes: SaveBox[]
  created: number
  name: string
  /** The wall layer (one byte per cell) follows the cells. */
  hasWalls?: boolean
}

export interface SaveData {
  header: SaveHeader
  cells: Uint32Array
  walls?: Uint8Array
}

/** Current sim id -> element id table. */
export function currentPalette(): string[] {
  return ['air', ...SIM_ELEMENTS.map((e) => e.id)]
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const blob = new Blob([bytes as BlobPart]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(blob).arrayBuffer())
}

export async function encodeSave(data: SaveData): Promise<Uint8Array> {
  const head = new TextEncoder().encode(JSON.stringify(data.header))
  const body = new Uint8Array(data.cells.buffer, data.cells.byteOffset, data.cells.byteLength)
  const wb = data.walls && data.header.hasWalls ? data.walls : new Uint8Array(0)
  const out = new Uint8Array(8 + head.length + body.length + wb.length)
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(4, head.length, true)
  out.set(head, 8)
  out.set(body, 8 + head.length)
  out.set(wb, 8 + head.length + body.length)
  return pipe(out, new CompressionStream('gzip'))
}

export async function decodeSave(bytes: Uint8Array): Promise<SaveData> {
  let raw: Uint8Array
  try {
    raw = await pipe(bytes, new DecompressionStream('gzip'))
  } catch {
    throw new Error('This file is not a sandboxification save.')
  }
  if (raw.length < 8 || MAGIC.some((m, i) => raw[i] !== m)) {
    throw new Error('This file is not a sandboxification save.')
  }
  const hl = new DataView(raw.buffer, raw.byteOffset).getUint32(4, true)
  if (hl > raw.length - 8 || hl > 1_000_000) throw new Error('The save file is damaged.')
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(8, 8 + hl))) as SaveHeader
  if (
    !Number.isInteger(header.w) ||
    !Number.isInteger(header.h) ||
    !Array.isArray(header.palette) ||
    raw.length - 8 - hl !== header.w * header.h * (header.hasWalls ? 5 : 4)
  ) {
    throw new Error('The save file is damaged.')
  }
  const cells = new Uint32Array(header.w * header.h)
  new Uint8Array(cells.buffer).set(raw.subarray(8 + hl, 8 + hl + cells.byteLength))
  const walls = header.hasWalls ? raw.slice(8 + hl + cells.byteLength) : undefined
  return { header: { ...header, boxes: header.boxes ?? [] }, cells, walls }
}

/** Remaps element ids in `cells` from the save's palette to the current one (in place). */
export function remapCells(cells: Uint32Array, palette: readonly string[]): void {
  const now = currentPalette()
  const byName = new Map(now.map((id, i) => [id, i]))
  const map = new Uint8Array(256)
  let same = true
  for (let i = 0; i < Math.min(256, palette.length); i++) {
    const to = byName.get(palette[i]!) ?? 0
    map[i] = to
    if (to !== i) same = false
  }
  if (same && palette.length === now.length) return
  const ambient = (AMBIENT_K << 8) >>> 0
  // Cloners and converters keep an element id in the colour-seed byte: remap that too.
  const holder = new Uint8Array(256)
  for (let i = 0; i < Math.min(256, palette.length); i++) {
    if (getElement(palette[i]!)?.sim?.ctype) holder[i] = 1
  }
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!
    const to = map[c & 255]!
    if ((c & 255) !== 0 && to === 0) {
      cells[i] = ambient
    } else {
      let n = ((c & ~255) | to) >>> 0
      if (holder[c & 255]) n = ((n & 0x00ffffff) | (map[(c >>> 24) & 255]! << 24)) >>> 0
      cells[i] = n
    }
  }
}

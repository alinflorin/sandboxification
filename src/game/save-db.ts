/** Save slots in IndexedDB (falls back to errors the UI can show; nothing is sent anywhere). */
export interface SlotInfo {
  name: string
  created: number
  bytes: number
}

const DB = 'sandboxification'
const STORE = 'saves'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.addEventListener('upgradeneeded', () => req.result.createObjectStore(STORE))
    req.addEventListener('success', () => resolve(req.result))
    req.addEventListener('error', () => reject(req.error ?? new Error('Storage is unavailable.')))
  })
}

async function tx<T>(
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const r = f(t.objectStore(STORE))
    t.addEventListener('complete', () => {
      db.close()
      resolve(r.result)
    })
    t.addEventListener('error', () => {
      db.close()
      reject(t.error ?? new Error('Storage failed.'))
    })
  })
}

interface Row {
  created: number
  data: Uint8Array
}

export async function putSlot(name: string, data: Uint8Array): Promise<void> {
  await tx('readwrite', (s) => s.put({ created: Date.now(), data } satisfies Row, name))
  // Ask the browser not to evict saves under storage pressure (best effort).
  void navigator.storage?.persist?.()
}

export async function getSlot(name: string): Promise<Uint8Array | undefined> {
  const row = await tx<Row | undefined>('readonly', (s) => s.get(name))
  return row?.data
}

export async function deleteSlot(name: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(name))
}

export async function listSlots(): Promise<SlotInfo[]> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const out: SlotInfo[] = []
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor()
    req.addEventListener('success', () => {
      const c = req.result
      if (c) {
        const row = c.value as Row
        out.push({ name: String(c.key), created: row.created, bytes: row.data.length })
        c.continue()
      } else {
        db.close()
        resolve(out.toSorted((a, b) => b.created - a.created))
      }
    })
    req.addEventListener('error', () => {
      db.close()
      reject(req.error ?? new Error('Storage failed.'))
    })
  })
}

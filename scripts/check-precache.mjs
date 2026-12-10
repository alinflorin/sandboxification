// Fails the build if any shipped file is missing from the service worker's precache.
// Guarantees full offline play: everything is downloaded at install time, nothing is lazy-cached.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const dist = new URL('../dist', import.meta.url).pathname

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [relative(dist, full)]
  })
}

const sw = readFileSync(join(dist, 'sw.js'), 'utf8')
const precached = new Set([...sw.matchAll(/url:\s*"([^"]+)"/g)].map((m) => m[1]))

// The service worker itself, its runtime, and sourcemaps are not precached.
const isExempt = (f) => f === 'sw.js' || /^workbox-.*\.js$/.test(f) || f.endsWith('.map')
const shipped = walk(dist).filter((f) => !isExempt(f))

const missing = shipped.filter((f) => !precached.has(f))
const hasWasm = [...precached].some((f) => f.endsWith('.wasm'))

if (missing.length > 0 || !hasWasm) {
  if (missing.length > 0) console.error('Not in precache:\n  ' + missing.join('\n  '))
  if (!hasWasm) console.error('No .wasm in precache: is Havok bundled?')
  process.exit(1)
}
console.log(`Precache OK: all ${shipped.length} shipped files precached (including WASM).`)

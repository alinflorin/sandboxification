/**
 * Procedural sound: every sound is synthesised with the Web Audio API (no audio files, so it works
 * offline and adds nothing to the precache). The world drives it: the brush hisses, pours or
 * clinks according to the element, ambient layers follow what is in the world (fire, lava, water,
 * wind) and pressure spikes boom.
 */
import type { WorldStats } from '../sim/simulation.ts'
import { simIdOf } from '../sim/tables.ts'
import type { CategoryId } from '../sim/elements.ts'

type Kind = CategoryId

interface Layer {
  gain: GainNode
  filter: BiquadFilterNode
}

/** Saturating response: 0 for none, approaching 1 for plenty. */
function sat(n: number, k: number): number {
  return 1 - Math.exp(-n / k)
}

function simCount(stats: WorldStats, id: string): number {
  const s = simIdOf(id)
  return s ? (stats.counts[s] ?? 0) : 0
}

class AudioEngine {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private noise!: AudioBuffer
  private brown!: AudioBuffer
  private enabled = true
  private volume = 0.6
  private brush: Layer | null = null
  private brushKind: Kind | null = null
  private layers: Record<string, Layer> = {}
  private lastBoom = 0
  private lastPeak = 0
  private lastAmbient = 0
  private lastBolt = 0
  private lastSwitch = -1

  /** Must be called from a user gesture (browsers keep audio suspended until then). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    const Ctx = window.AudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = this.enabled ? this.volume : 0
    const comp = ctx.createDynamicsCompressor()
    this.master.connect(comp).connect(ctx.destination)

    const mk = (brown: boolean) => {
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
      const d = buf.getChannelData(0)
      let last = 0
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1
        if (brown) {
          last = (last + 0.02 * w) / 1.02
          d[i] = last * 3.5
        } else d[i] = w
      }
      return buf
    }
    this.noise = mk(false)
    this.brown = mk(true)

    this.brush = this.loop('white', 'bandpass', 0)
    this.layers.fire = this.loop('white', 'highpass', 0)
    this.layers.water = this.loop('white', 'bandpass', 0)
    this.layers.lava = this.loop('brown', 'lowpass', 0)
    this.layers.wind = this.loop('white', 'bandpass', 0)
    this.layers.steam = this.loop('white', 'highpass', 0)
    this.layers.hum = this.loop('white', 'bandpass', 120)
    this.layers.hum.filter.Q.value = 14
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    this.applyMaster()
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v))
    this.applyMaster()
  }

  private applyMaster(): void {
    if (!this.ctx) return
    this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.05)
  }

  private loop(src: 'white' | 'brown', type: BiquadFilterType, freq: number): Layer {
    const ctx = this.ctx!
    const s = ctx.createBufferSource()
    s.buffer = src === 'white' ? this.noise : this.brown
    s.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = freq || 1000
    const gain = ctx.createGain()
    gain.gain.value = 0
    s.connect(filter).connect(gain).connect(this.master)
    s.start()
    return { gain, filter }
  }

  private get t(): number {
    return this.ctx!.currentTime
  }

  private ready(): boolean {
    return !!this.ctx && this.enabled && this.volume > 0
  }

  /** A short enveloped noise burst. */
  private burst(opts: {
    type: BiquadFilterType
    freq: number
    q?: number
    gain: number
    attack?: number
    decay: number
    brown?: boolean
    sweepTo?: number
    delay?: number
  }): void {
    const ctx = this.ctx!
    const t0 = this.t + (opts.delay ?? 0)
    const s = ctx.createBufferSource()
    s.buffer = opts.brown ? this.brown : this.noise
    const f = ctx.createBiquadFilter()
    f.type = opts.type
    f.frequency.setValueAtTime(opts.freq, t0)
    if (opts.sweepTo) f.frequency.exponentialRampToValueAtTime(opts.sweepTo, t0 + opts.decay)
    f.Q.value = opts.q ?? 1
    const g = ctx.createGain()
    const a = opts.attack ?? 0.003
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.linearRampToValueAtTime(opts.gain, t0 + a)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + opts.decay)
    s.connect(f).connect(g).connect(this.master)
    s.start(t0, Math.random() * 1.5)
    s.stop(t0 + a + opts.decay + 0.05)
  }

  private tone(opts: {
    freq: number
    to?: number
    type?: OscillatorType
    gain: number
    decay: number
    delay?: number
    attack?: number
  }): void {
    const ctx = this.ctx!
    const t0 = this.t + (opts.delay ?? 0)
    const o = ctx.createOscillator()
    o.type = opts.type ?? 'sine'
    o.frequency.setValueAtTime(opts.freq, t0)
    if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t0 + opts.decay)
    const g = ctx.createGain()
    const a = opts.attack ?? 0.004
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.linearRampToValueAtTime(opts.gain, t0 + a)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + opts.decay)
    o.connect(g).connect(this.master)
    o.start(t0)
    o.stop(t0 + a + opts.decay + 0.05)
  }

  // --- UI -------------------------------------------------------------------------------------

  click(): void {
    if (!this.ready()) return
    this.tone({ freq: 880, to: 620, type: 'triangle', gain: 0.12, decay: 0.07 })
  }

  /** Picking an element: pitch follows the category so the palette has a sound of its own. */
  pick(category: CategoryId): void {
    if (!this.ready()) return
    const base: Record<CategoryId, number> = {
      powder: 330,
      liquid: 392,
      gas: 523,
      solid: 262,
      energy: 659,
      circuit: 740,
      force: 587,
      rigid: 220,
      wall: 196,
      tool: 440,
    }
    const f = base[category]
    this.tone({ freq: f, to: f * 1.5, type: 'triangle', gain: 0.1, decay: 0.09 })
    this.tone({ freq: f * 2, type: 'sine', gain: 0.04, decay: 0.12, delay: 0.02 })
  }

  toggle(on: boolean): void {
    if (!this.ready()) return
    this.tone({ freq: on ? 500 : 700, to: on ? 760 : 420, type: 'square', gain: 0.05, decay: 0.09 })
  }

  chime(kind: 'save' | 'load' | 'error'): void {
    if (!this.ready()) return
    const notes = kind === 'save' ? [523, 659, 784] : kind === 'load' ? [784, 659, 523] : [220, 185]
    notes.forEach((f, i) =>
      this.tone({ freq: f, type: 'triangle', gain: 0.1, decay: 0.22, delay: i * 0.07 }),
    )
  }

  // --- brush ----------------------------------------------------------------------------------

  /** Call every frame. `kind` is the painted element's category, or null when not painting. */
  brushing(kind: Kind | null, speed = 0): void {
    if (!this.brush || !this.ctx) return
    const { gain, filter } = this.brush
    const t = this.t
    if (!this.ready() || kind === null) {
      gain.gain.setTargetAtTime(0, t, 0.05)
      this.brushKind = null
      return
    }
    const p = {
      powder: { type: 'bandpass', f: 5200, q: 0.7, g: 0.22 },
      liquid: { type: 'bandpass', f: 900 + speed * 400, q: 2.5, g: 0.2 },
      gas: { type: 'lowpass', f: 1500, q: 0.5, g: 0.16 },
      solid: { type: 'bandpass', f: 280, q: 1.5, g: 0.18 },
      energy: { type: 'highpass', f: 3200, q: 0.7, g: 0.2 },
      circuit: { type: 'bandpass', f: 4200, q: 3, g: 0.14 },
      force: { type: 'lowpass', f: 600, q: 1, g: 0.2 },
      rigid: { type: 'lowpass', f: 400, q: 1, g: 0.0 },
      wall: { type: 'bandpass', f: 240, q: 1.2, g: 0.14 },
      tool: { type: 'highpass', f: 1500, q: 0.7, g: 0.08 },
    }[kind]
    if (this.brushKind !== kind) {
      filter.type = p.type as BiquadFilterType
      filter.Q.value = p.q
      this.brushKind = kind
    }
    // Liquids burble: wobble the filter; powders flutter in volume.
    const wob = kind === 'liquid' ? 1 + 0.4 * Math.sin(t * 17) : 1
    filter.frequency.setTargetAtTime(p.f * wob, t, 0.03)
    const flutter = kind === 'powder' ? 0.7 + 0.3 * Math.random() : 1
    gain.gain.setTargetAtTime(p.g * flutter * (0.6 + Math.min(1, speed) * 0.4), t, 0.03)
  }

  // --- world events ---------------------------------------------------------------------------

  boom(strength: number): void {
    if (!this.ready()) return
    const now = performance.now()
    if (now - this.lastBoom < 120) return
    this.lastBoom = now
    const s = Math.min(1, Math.max(0.15, strength))
    this.tone({ freq: 140, to: 28, type: 'sine', gain: 0.55 * s, decay: 0.35 + s * 0.9 })
    this.burst({
      type: 'lowpass',
      freq: 1600,
      sweepTo: 80,
      gain: 0.7 * s,
      decay: 0.5 + s * 0.8,
      brown: true,
    })
    this.burst({ type: 'highpass', freq: 3000, gain: 0.3 * s, decay: 0.12 })
  }

  shatter(): void {
    if (!this.ready()) return
    for (let i = 0; i < 6; i++) {
      this.tone({
        freq: 2400 + Math.random() * 3500,
        type: 'triangle',
        gain: 0.05,
        decay: 0.05 + Math.random() * 0.08,
        delay: Math.random() * 0.08,
      })
    }
    this.burst({ type: 'highpass', freq: 4000, gain: 0.25, decay: 0.15 })
  }

  thud(strength: number, kind: string): void {
    if (!this.ready()) return
    const s = Math.min(1, strength / 25)
    const iron = kind === 'ironbox'
    const f = iron ? 90 : kind === 'ball' ? 200 : 140
    this.tone({ freq: f, to: f * 0.5, type: 'sine', gain: 0.4 * s, decay: 0.16 })
    this.burst({
      type: 'bandpass',
      freq: iron ? 2400 : 700,
      q: 1.5,
      gain: 0.28 * s,
      decay: iron ? 0.22 : 0.09,
    })
    if (iron) this.tone({ freq: 760, type: 'triangle', gain: 0.07 * s, decay: 0.3 })
  }

  /** A lightning strike: a sharp crack followed by rolling thunder. */
  thunder(): void {
    if (!this.ready()) return
    this.burst({ type: 'highpass', freq: 2500, gain: 0.55, decay: 0.09 })
    this.tone({ freq: 90, to: 30, type: 'sawtooth', gain: 0.2, decay: 0.4, delay: 0.02 })
    this.burst({
      type: 'lowpass',
      freq: 900,
      sweepTo: 60,
      gain: 0.8,
      decay: 2.2,
      brown: true,
      delay: 0.12,
    })
  }

  /** A switch latching on or off. */
  latch(on: boolean): void {
    if (!this.ready()) return
    this.tone({ freq: on ? 2100 : 1500, type: 'square', gain: 0.05, decay: 0.018 })
    this.burst({ type: 'bandpass', freq: 3200, q: 2, gain: 0.12, decay: 0.02 })
  }

  splash(speed: number): void {
    if (!this.ready()) return
    const s = Math.min(1, speed / 25)
    this.burst({ type: 'bandpass', freq: 700, sweepTo: 2600, q: 1.2, gain: 0.35 * s, decay: 0.35 })
    this.burst({ type: 'lowpass', freq: 500, gain: 0.3 * s, decay: 0.25, brown: true })
  }

  // --- ambience -------------------------------------------------------------------------------

  /** Feeds the world's state to the ambient layers. Call at ~10 Hz or every frame. */
  ambient(stats: WorldStats, active: boolean): void {
    if (!this.ctx) return
    const nowMs = performance.now()
    const dt = Math.min(0.5, (nowMs - this.lastAmbient) / 1000)
    this.lastAmbient = nowMs
    const t = this.t
    const on = this.ready() && active
    const set = (name: string, g: number, f: number) => {
      const l = this.layers[name]!
      l.gain.gain.setTargetAtTime(on ? g : 0, t, 0.25)
      l.filter.frequency.setTargetAtTime(f, t, 0.25)
    }
    const fire = simCount(stats, 'fire') + simCount(stats, 'ember') * 0.5
    const lava = simCount(stats, 'lava')
    const water = simCount(stats, 'water') + simCount(stats, 'saltwater')
    const steam = simCount(stats, 'steam')

    set('fire', 0.05 * sat(fire, 250), 1800)
    set('lava', 0.4 * sat(lava, 900), 140)
    set('water', 0.025 * sat(water, 5000), 1500)
    set('steam', 0.05 * sat(steam, 600), 4200)
    const live = stats.live
    set('hum', 0.06 * sat(live, 120), 100 + 40 * sat(live, 400))
    set('wind', 0.2 * Math.min(1, stats.peakWind * 1.6), 250 + stats.peakWind * 900)

    if (on) {
      // Crackle: random pops whose rate follows the number of burning cells.
      const rate = sat(fire, 300) * 30
      let n = rate * dt
      while (n > 0 && Math.random() < n) {
        n -= 1
        this.burst({
          type: 'highpass',
          freq: 1500 + Math.random() * 3500,
          gain: 0.07 + Math.random() * 0.12,
          decay: 0.012 + Math.random() * 0.03,
          delay: Math.random() * dt,
        })
      }
      // Sparks: sharp little zaps, more of them the more wire is carrying current.
      let z = sat(live, 60) * 22 * dt
      while (z > 0 && Math.random() < z) {
        z -= 1
        this.burst({
          type: 'bandpass',
          freq: 2500 + Math.random() * 5000,
          q: 4,
          gain: 0.05 + Math.random() * 0.09,
          decay: 0.006 + Math.random() * 0.012,
          delay: Math.random() * dt,
        })
      }
      // Lightning striking, and switches clicking.
      const bolts = simCount(stats, 'bolt')
      if (bolts >= 3 && this.lastBolt < 3) this.thunder()
      this.lastBolt = bolts
      const sw = simCount(stats, 'switch-on')
      if (this.lastSwitch >= 0 && sw !== this.lastSwitch && Math.abs(sw - this.lastSwitch) < 40) {
        this.latch(sw > this.lastSwitch)
      }
      this.lastSwitch = sw
      // Bubbling water: sparse blips.
      if (Math.random() < sat(water, 8000) * dt * 5) {
        const f = 300 + Math.random() * 600
        this.tone({ freq: f, to: f * 1.8, gain: 0.025, decay: 0.07 })
      }
      // Pressure spike = explosion.
      const jump = stats.peakPressure - this.lastPeak
      if (jump > 8 && stats.peakPressure > 14) this.boom(stats.peakPressure / 90)
    }
    this.lastPeak = stats.peakPressure
  }
}

export const audio = new AudioEngine()

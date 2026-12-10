/**
 * WGSL compute shaders for the falling-sand world.
 *
 * Cell word layout (u32):
 *   bits 0-7   element id (0 = air)
 *   bits 8-19  temperature in Kelvin (0..4095)
 *   bits 20-23 fall momentum (0..15): builds while falling, turns into splash when blocked
 *   bits 24-31 per-cell random seed (colour variation)
 *
 * Per step: `move` (Margolus 2x2 blocks, in place, conflict free) then `react` (heat diffusion,
 * phase changes, reactions; double buffered). `tick` advances the step counter on the GPU so
 * every dispatch in a frame sees a fresh counter without CPU round trips.
 */

const COMMON = /* wgsl */ `
const ES: u32 = 20u;
const AMBIENT_CELL: u32 = 75008u; // 293 << 8

fn hash(x: u32) -> u32 {
  let s = x * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(s: ptr<function, u32>) -> u32 {
  *s = hash(*s);
  return *s;
}
fn ty(c: u32) -> u32 { return c & 255u; }
fn temp_of(c: u32) -> u32 { return (c >> 8u) & 4095u; }
fn mom_of(c: u32) -> u32 { return (c >> 20u) & 15u; }
fn with_mom(c: u32, m: u32) -> u32 { return (c & 0xFF0FFFFFu) | (min(m, 15u) << 20u); }
`

const ELEM_ACCESS = /* wgsl */ `
fn kind_of(t: u32) -> u32 { return elems[t * ES]; }
fn dens_of(t: u32) -> i32 { return i32(elems[t * ES + 1u]) - 128; }
fn mob_of(t: u32) -> u32 { return elems[t * ES + 2u]; }
`

export const MOVE_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read_write> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read> counter : array<u32>;
${ELEM_ACCESS}

fn is_fluid(t: u32) -> bool { let k = kind_of(t); return k == 2u || k == 3u; }
fn passable(t: u32) -> bool { let k = kind_of(t); return t == 0u || (k >= 1u && k <= 3u); }

// Can the (top) cell trade places with the (bottom) cell, with extra chance factor ch (0..255)?
fn can_swap(top: u32, bot: u32, ch: u32, s: ptr<function, u32>) -> bool {
  let a = ty(top);
  let b = ty(bot);
  if (!passable(a) || !passable(b)) { return false; }
  if (dens_of(a) <= dens_of(b)) { return false; }
  let m = (min(mob_of(a), mob_of(b)) * ch) / 255u;
  return (rnd(s) & 255u) < m;
}

fn swap_q(q: ptr<function, array<u32, 4>>, i: u32, j: u32) {
  let t = (*q)[i];
  (*q)[i] = (*q)[j];
  (*q)[j] = t;
}

// Gravity swap that also tracks momentum: the sinking cell speeds up, the rising one resets.
fn fall(q: ptr<function, array<u32, 4>>, top: u32, bot: u32) {
  swap_q(q, top, bot);
  (*q)[bot] = with_mom((*q)[bot], mom_of((*q)[bot]) + 1u);
  (*q)[top] = with_mom((*q)[top], 0u);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = params[0];
  let H = params[1];
  let step = counter[0];
  let off = step & 1u;
  let x0 = gid.x * 2u + off;
  let y0 = gid.y * 2u + off;
  if (x0 + 1u >= W || y0 + 1u >= H) { return; }

  let ia = y0 * W + x0;
  var idx = array<u32, 4>(ia, ia + 1u, ia + W, ia + W + 1u);
  var q = array<u32, 4>(cells[idx[0]], cells[idx[1]], cells[idx[2]], cells[idx[3]]);
  var s = hash(gid.x * 1973u + gid.y * 9277u + step * 26699u + 1u);

  // 1. Gravity: heavier cells sink through lighter ones (gases have negative density and rise).
  for (var col = 0u; col < 2u; col++) {
    if (can_swap(q[col], q[col + 2u], 255u, &s)) { fall(&q, col, col + 2u); }
  }

  // 2. Slide diagonally off blocked columns (powder piles, liquid cascades).
  for (var col = 0u; col < 2u; col++) {
    let tt = ty(q[col]);
    let k = kind_of(tt);
    if (k == 1u || k == 2u) {
      let bt = ty(q[col + 2u]);
      let blocked = !(passable(bt) && dens_of(tt) > dens_of(bt));
      let dg = (1u - col) + 2u;
      if (blocked && passable(ty(q[1u - col]))) {
        let ch = select(170u, 235u, k == 2u) + mom_of(q[col]) * 5u;
        if (can_swap(q[col], q[dg], min(ch, 255u), &s)) { fall(&q, col, dg); }
      }
    }
  }
  // Gases slide diagonally upward around obstacles.
  for (var col = 0u; col < 2u; col++) {
    let gt = ty(q[col + 2u]);
    if (kind_of(gt) == 3u) {
      let up = ty(q[col]);
      let blocked = !(passable(up) && dens_of(up) > dens_of(gt));
      let dg = 1u - col;
      if (blocked && passable(ty(q[3u - col])) && can_swap(q[dg], q[col + 2u], 200u, &s)) {
        fall(&q, dg, col + 2u);
      }
    }
  }

  // 3. Sideways flow: liquids spread into air (splashing harder with momentum), gases drift.
  for (var row = 0u; row < 2u; row++) {
    let li = row * 2u;
    let ri = li + 1u;
    let tl = ty(q[li]);
    let tr = ty(q[ri]);
    var mover = 99u;
    if (is_fluid(tl) && tr == 0u) { mover = li; } else if (is_fluid(tr) && tl == 0u) { mover = ri; }
    if (mover < 99u) {
      let mt = ty(q[mover]);
      let k = kind_of(mt);
      var ok = true;
      if (k == 2u && row == 0u) {
        let bt = ty(q[mover + 2u]);
        ok = !(passable(bt) && dens_of(mt) > dens_of(bt));
      }
      if (ok) {
        let base = select(110u, 130u, k == 3u);
        let ch = min(255u, base + mom_of(q[mover]) * 16u);
        let m = (ch * mob_of(mt)) / 255u;
        if ((rnd(&s) & 255u) < m) {
          swap_q(&q, li, ri);
          q[li] = with_mom(q[li], 0u);
          q[ri] = with_mom(q[ri], 0u);
        }
      }
    }
  }

  // Cells that came to rest lose their momentum.
  for (var i = 0u; i < 4u; i++) {
    if (mom_of(q[i]) > 0u && (rnd(&s) & 3u) == 0u) { q[i] = with_mom(q[i], mom_of(q[i]) - 1u); }
  }

  cells[idx[0]] = q[0];
  cells[idx[1]] = q[1];
  cells[idx[2]] = q[2];
  cells[idx[3]] = q[3];
}
`

export const REACT_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> src : array<u32>;
@group(0) @binding(1) var<storage, read_write> dst : array<u32>;
@group(0) @binding(2) var<storage, read> elems : array<u32>;
@group(0) @binding(3) var<storage, read> params : array<u32>;
@group(0) @binding(4) var<storage, read> counter : array<u32>;
@group(0) @binding(5) var<storage, read> rules : array<u32>;

const RATE: f32 = 0.22;

fn cell_at(x: i32, y: i32, W: i32, H: i32) -> u32 {
  if (x < 0 || y < 0 || x >= W || y >= H) { return AMBIENT_CELL; }
  return src[u32(y * W + x)];
}
fn conduct_of(t: u32) -> f32 { return f32(elems[t * ES + 3u]) / 255.0; }

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let Wu = params[0];
  let Hu = params[1];
  if (gid.x >= Wu || gid.y >= Hu) { return; }
  let W = i32(Wu);
  let H = i32(Hu);
  let x = i32(gid.x);
  let y = i32(gid.y);
  let i = gid.y * Wu + gid.x;

  let c = src[i];
  var t = ty(c);
  let T0 = temp_of(c);
  var s = hash(i * 2654435761u + counter[0] * 40503u + 7u);

  var nb = array<u32, 4>(cell_at(x, y - 1, W, H), cell_at(x, y + 1, W, H), cell_at(x - 1, y, W, H), cell_at(x + 1, y, W, H));

  // Heat diffusion with symmetric weights (conserves energy), stochastic rounding.
  let kc = conduct_of(t);
  var dT = 0.0;
  for (var n = 0u; n < 4u; n++) {
    let kn = conduct_of(ty(nb[n]));
    dT += min(kc, kn) * RATE * (f32(temp_of(nb[n])) - f32(T0));
  }
  let v = f32(T0) + dT * (f32(elems[t * ES + 16u]) / 255.0);
  let fl = floor(v);
  let frac = f32(rnd(&s) & 1023u) / 1024.0;
  var T = u32(clamp(fl + select(0.0, 1.0, frac < v - fl), 0.0, 4095.0));

  // Phase changes.
  let hiT = elems[t * ES + 5u];
  let loT = elems[t * ES + 7u];
  if (hiT > 0u && T > hiT) { t = elems[t * ES + 6u]; }
  else if (loT > 0u && T < loT) { t = elems[t * ES + 8u]; }

  // Pairwise reactions against one random neighbour.
  let nt = ty(nb[rnd(&s) & 3u]);
  let rc = params[3];
  for (var r = 0u; r < rc; r++) {
    if (rules[r * 4u] == t && rules[r * 4u + 1u] == nt && (rnd(&s) & 255u) < rules[r * 4u + 3u]) {
      t = rules[r * 4u + 2u];
      break;
    }
  }

  // Spontaneous decay.
  let dp = elems[t * ES + 10u];
  if (dp > 0u && (rnd(&s) & 4095u) < dp) { t = elems[t * ES + 9u]; }

  // Heat sources and sinks.
  let hmin = elems[t * ES + 11u];
  let hmax = elems[t * ES + 12u];
  if (hmin > 0u && T < hmin) { T = hmin; }
  if (hmax > 0u && T > hmax) { T = hmax; }

  dst[i] = (c & 0xFFF00000u) | (T << 8u) | t;
}
`

export const PAINT_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read_write> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (params[4] == 0u) { return; }
  let W = params[0];
  let H = params[1];
  if (gid.x >= W || gid.y >= H) { return; }
  let i = gid.y * W + gid.x;

  let a = vec2<f32>(bitcast<f32>(params[8]), bitcast<f32>(params[9]));
  let b = vec2<f32>(bitcast<f32>(params[10]), bitcast<f32>(params[11]));
  let r = bitcast<f32>(params[12]);
  let p = vec2<f32>(f32(gid.x) + 0.5, f32(gid.y) + 0.5);
  let ab = b - a;
  let l2 = dot(ab, ab);
  var u = 0.0;
  if (l2 > 0.0) { u = clamp(dot(p - a, ab) / l2, 0.0, 1.0); }
  let d = p - (a + ab * u);
  var inside = false;
  if (params[6] == 0u) { inside = dot(d, d) <= r * r; } else { inside = max(abs(d.x), abs(d.y)) <= r; }
  if (!inside) { return; }

  let elem = params[5];
  let cur = cells[i];
  if (elem != 0u && ty(cur) != 0u) { return; }
  var s = hash(i * 2246822519u + params[13] * 3266489917u + 1u);
  if (elem != 0u && (rnd(&s) & 255u) >= params[7]) { return; }

  if (elem == 0u) {
    cells[i] = AMBIENT_CELL;
  } else {
    let t0 = elems[elem * ES + 14u];
    cells[i] = ((rnd(&s) & 255u) << 24u) | (t0 << 8u) | elem;
  }
}
`

export const RENDER_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var tex : texture_storage_2d<rgba8unorm, write>;

fn unpack_rgb(c: u32) -> vec3<f32> {
  return vec3<f32>(f32(c & 255u), f32((c >> 8u) & 255u), f32((c >> 16u) & 255u)) / 255.0;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = i32(params[0]);
  let H = i32(params[1]);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= W || y >= H) { return; }
  let time = f32(params[14]) * 0.05;

  let c = cells[u32(y * W + x)];
  let t = ty(c);
  let T = f32(temp_of(c));
  let seed = f32((c >> 24u) & 255u) / 255.0;
  let kind = elems[t * ES];
  let glow = f32(elems[t * ES + 13u]) / 255.0;
  var rgb = unpack_rgb(elems[t * ES + 4u]);

  // Grain: loose matter gets per-cell variation, glowing things flicker.
  let grain = select(0.16, 0.07, kind == 2u);
  if (t != 0u) { rgb = rgb * (1.0 + (seed - 0.5) * grain * 2.0); }
  if (glow > 0.0) { rgb = rgb * (1.0 + glow * 0.18 * sin(time * 3.0 + seed * 40.0)); }

  // Heat tint: hot matter glows red-orange, cold matter picks up a blue cast.
  if (t != 0u) {
    let hot = clamp((T - 650.0) / 800.0, 0.0, 1.0);
    rgb = mix(rgb, vec3<f32>(1.0, 0.5, 0.14), hot * 0.5) + vec3<f32>(0.12, 0.04, 0.0) * hot;
    let cold = clamp((255.0 - T) / 70.0, 0.0, 1.0);
    rgb = mix(rgb, vec3<f32>(0.72, 0.9, 1.0), cold * 0.3);
  } else {
    // Warm haze above hot air.
    let hz = clamp((T - 340.0) / 600.0, 0.0, 1.0);
    rgb = rgb + vec3<f32>(0.22, 0.08, 0.02) * hz;
  }

  // Bloom: light bleeding from nearby emitters (glow elements and anything very hot).
  var halo = vec3<f32>(0.0);
  for (var dy = -4; dy <= 4; dy++) {
    for (var dx = -4; dx <= 4; dx++) {
      let nx = x + dx;
      let ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) { continue; }
      let nc = cells[u32(ny * W + nx)];
      let nt = ty(nc);
      let g = f32(elems[nt * ES + 13u]) / 255.0;
      let hotg = clamp((f32(temp_of(nc)) - 800.0) / 900.0, 0.0, 1.0);
      let e = max(g, hotg * select(0.0, 1.0, nt != 0u));
      if (e <= 0.0) { continue; }
      let d2 = f32(dx * dx + dy * dy);
      let w = e * exp(-d2 * 0.16);
      var tint = unpack_rgb(elems[nt * ES + 4u]);
      tint = mix(tint, vec3<f32>(1.0, 0.45, 0.12), hotg * 0.6);
      halo += tint * w;
    }
  }
  // Emitters don't bloom onto themselves; other matter catches a little of the light.
  var catch_ = 1.0;
  if (t != 0u) { catch_ = select(0.35, 0.0, glow > 0.0 || T > 800.0); }
  rgb = rgb + halo * 0.1 * catch_;

  // Subtle vignette-free background gradient so empty space isn't flat.
  if (t == 0u) { rgb = rgb + vec3<f32>(0.0, 0.015, 0.03) * (1.0 - f32(y) / f32(H)); }

  // Soft frame so the world edge reads clearly.
  let ex = min(x, W - 1 - x);
  let ey = min(y, H - 1 - y);
  if (min(ex, ey) < 2) { rgb = rgb + vec3<f32>(0.10, 0.09, 0.16); }

  textureStore(tex, vec2<i32>(x, H - 1 - y), vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0));
}
`

export const TICK_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> counter : array<u32>;

@compute @workgroup_size(1, 1, 1)
fn main() {
  counter[0] = counter[0] + 1u;
}
`

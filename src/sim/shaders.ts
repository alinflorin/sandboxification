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
const ES: u32 = 36u;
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
fn with_temp(c: u32, T: u32) -> u32 { return (c & 0xFFF000FFu) | (min(T, 4095u) << 8u); }
`

// Fast particles live in one atomic word buffer (also holds the portal and wifi channels):
//   [0] ring counter, [8..71] portal slots, [72..135] wifi stamps, [256..] particles, 8 words each:
//   x, y, vx, vy (f32 bits), kind, life, data, spare.
const PSTATE_FNS = /* wgsl */ `
const PBASE: u32 = 256u;
const MAXP: u32 = 4096u;
fn spawn_particle(pos: vec2<f32>, vel: vec2<f32>, kind: u32, data: u32, life: u32) {
  let slot = atomicAdd(&pstate[0], 1u) % MAXP;
  let o = PBASE + slot * 8u;
  atomicStore(&pstate[o + 4u], 0u);
  atomicStore(&pstate[o], bitcast<u32>(pos.x));
  atomicStore(&pstate[o + 1u], bitcast<u32>(pos.y));
  atomicStore(&pstate[o + 2u], bitcast<u32>(vel.x));
  atomicStore(&pstate[o + 3u], bitcast<u32>(vel.y));
  atomicStore(&pstate[o + 5u], life);
  atomicStore(&pstate[o + 6u], data);
  atomicStore(&pstate[o + 4u], kind);
}
`

// Rigid bodies (Havok crates) are uploaded as two vec4 per body:
//   [cx, cy, halfW, halfH] in cell coordinates (y down), [angle, vx, vy, omega] per step.
const BODY_FNS = /* wgsl */ `
fn body_at(p: vec2<f32>, n: u32) -> i32 {
  for (var b = 0u; b < n; b++) {
    let a = bodies[b * 2u];
    let r = bodies[b * 2u + 1u];
    let d = p - a.xy;
    let c = cos(r.x);
    let sn = sin(r.x);
    let l = vec2<f32>(c * d.x + sn * d.y, -sn * d.x + c * d.y);
    // halfH < 0 marks a circle of radius halfW.
    if (a.w < 0.0) {
      if (dot(d, d) <= a.z * a.z) { return i32(b); }
    } else if (abs(l.x) <= a.z && abs(l.y) <= a.w) { return i32(b); }
  }
  return -1;
}
fn body_vel(b: u32, p: vec2<f32>) -> vec2<f32> {
  let a = bodies[b * 2u];
  let r = bodies[b * 2u + 1u];
  let d = p - a.xy;
  return vec2<f32>(r.y - r.w * d.y, r.z + r.w * d.x);
}
`

const ELEM_ACCESS = /* wgsl */ `
fn kind_of(t: u32) -> u32 { if (t == 255u) { return 4u; } return elems[t * ES]; }
fn dens_of(t: u32) -> i32 { return i32(elems[t * ES + 1u]) - 128; }
fn mob_of(t: u32) -> u32 { return elems[t * ES + 2u]; }
`

export const MOVE_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read_write> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read> counter : array<u32>;
@group(0) @binding(4) var<storage, read> air : array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> bodies : array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> walls : array<u32>;
@group(0) @binding(7) var<storage, read> ngf : array<vec2<f32>>;
${ELEM_ACCESS}
${BODY_FNS}

fn is_matter(t: u32) -> bool { let k = kind_of(t); return t != 0u && k >= 1u && k <= 3u; }
fn wind_k(t: u32) -> f32 { return f32(elems[t * ES + 23u]) / 255.0; }
fn is_fluid(t: u32) -> bool { let k = kind_of(t); return k == 2u || k == 3u; }
fn passable(t: u32) -> bool { if (t == 255u) { return false; } let k = kind_of(t); return t == 0u || (k >= 1u && k <= 3u); }

// Can the (top) cell trade places with the (bottom) cell, with extra chance factor ch (0..255)?
fn can_swap(top: u32, bot: u32, ch: u32, s: ptr<function, u32>) -> bool {
  let a = ty(top);
  let b = ty(bot);
  // Convection: warmer empty air below cooler empty air trades places, carrying heat upward
  // (and cold air sinks), so flames and hot metal drive real plumes.
  if (a == 0u && b == 0u) {
    let dT = i32(temp_of(bot)) - i32(temp_of(top));
    if (dT <= 2) { return false; }
    return (rnd(s) & 255u) < min(255u, u32(dT) * 6u);
  }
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
  // Fast path: four idle air cells at one temperature have nothing to swap.
  let k0 = q[0] & 0x00FFFFFFu;
  if (k0 == (q[1] & 0x00FFFFFFu) && k0 == (q[2] & 0x00FFFFFFu) && k0 == (q[3] & 0x00FFFFFFu) && (k0 & 0x00F000FFu) == 0u) { return; }
  var s = hash(gid.x * 1973u + gid.y * 9277u + step * 26699u + 1u);

  // 0. Rigid bodies: cells under a body are locked. Loose matter caught inside is shoved out into
  // any free neighbouring cell; the body then behaves as an immovable wall for this block.
  var lock = array<bool, 4>(false, false, false, false);
  var saved = array<u32, 4>(0u, 0u, 0u, 0u);
  var any_lock = false;
  let nbody = params[2];
  if (nbody > 0u) {
    for (var i = 0u; i < 4u; i++) {
      let p = vec2<f32>(f32(idx[i] % W) + 0.5, f32(idx[i] / W) + 0.5);
      lock[i] = body_at(p, nbody) >= 0;
      any_lock = any_lock || lock[i];
    }
  }
  if (any_lock) {
    for (var i = 0u; i < 4u; i++) {
      if (!lock[i] || !is_matter(ty(q[i]))) { continue; }
      let mt = ty(q[i]);
      var best = 99u;
      var bd = -1.0;
      let pi = vec2<f32>(f32(idx[i] % W) + 0.5, f32(idx[i] / W) + 0.5);
      let b0 = body_at(pi, nbody);
      let ctr = bodies[u32(max(b0, 0)) * 2u].xy;
      for (var j = 0u; j < 4u; j++) {
        if (lock[j]) { continue; }
        let tj = ty(q[j]);
        if (tj != 0u && !(passable(tj) && dens_of(tj) < dens_of(mt))) { continue; }
        let pj = vec2<f32>(f32(idx[j] % W) + 0.5, f32(idx[j] / W) + 0.5);
        let dd = dot(pj - ctr, pj - ctr);
        if (dd > bd) { bd = dd; best = j; }
      }
      if (best < 99u) { let tmp = q[i]; q[i] = q[best]; q[best] = tmp; }
    }
    for (var i = 0u; i < 4u; i++) {
      if (lock[i]) { saved[i] = q[i]; q[i] = 255u; }
    }
  }

  // Walls (separate layer): solid walls, stasis and closed electric gates lock their cells like a
  // rigid body does. Filter walls revert the whole block if a wrong kind of matter got in.
  let q0 = q;
  var wl = array<u32, 4>(walls[idx[0]], walls[idx[1]], walls[idx[2]], walls[idx[3]]);
  var zerog = false;
  var gateOpen = false;
  for (var i = 0u; i < 4u; i++) {
    if (wl[i] == 13u) { zerog = true; }
    if (wl[i] == 12u) {
      for (var j = 0u; j < 4u; j++) {
        let f = elems[ty(q0[j]) * ES + 22u];
        if ((f & 2u) != 0u && (f & 8u) == 0u && mom_of(q0[j]) >= 14u) { gateOpen = true; }
      }
    }
  }
  for (var i = 0u; i < 4u; i++) {
    if (!lock[i] && (wl[i] == 1u || wl[i] == 2u || (wl[i] == 12u && !gateOpen))) {
      saved[i] = q[i];
      q[i] = 255u;
      lock[i] = true;
    }
  }

  // Gravity direction: 0 down, 1 up, 2 left, 3 right, 4 toward the world centre, 5 away from it,
  // 6 Newtonian (a little downward pull plus the pull of all the mass in the world), 7 none.
  // The block is rotated so that "down" in the code below is the real gravity direction.
  var gmode = params[16];
  if (gmode >= 4u) {
    var d = vec2<f32>(f32(W) * 0.5 - f32(x0) - 1.0, f32(H) * 0.5 - f32(y0) - 1.0);
    if (gmode == 5u) { d = -d; }
    if (abs(d.x) > abs(d.y)) { gmode = select(2u, 3u, d.x > 0.0); } else { gmode = select(1u, 0u, d.y > 0.0); }
  }
  if (gmode == 6u) {
    let AWn = W / 4u;
    let f = ngf[min((y0 + 1u) / 4u, H / 4u - 1u) * AWn + min((x0 + 1u) / 4u, AWn - 1u)];
    let d = vec2<f32>(f.x, f.y + 0.5);
    if (dot(d, d) < 0.0625) { gmode = 7u; }
    else if (abs(d.x) > abs(d.y)) { gmode = select(2u, 3u, d.x > 0.0); }
    else { gmode = select(1u, 0u, d.y > 0.0); }
  }
  if (zerog) { gmode = 7u; }
  var vmap = array<u32, 4>(0u, 1u, 2u, 3u);
  if (gmode == 1u) { vmap = array<u32, 4>(2u, 3u, 0u, 1u); }
  if (gmode == 2u) { vmap = array<u32, 4>(1u, 3u, 0u, 2u); }
  if (gmode == 3u) { vmap = array<u32, 4>(0u, 2u, 1u, 3u); }
  if (gmode != 0u && gmode != 7u) {
    let rq = q;
    for (var v = 0u; v < 4u; v++) { q[v] = rq[vmap[v]]; }
  }

  // 1. Gravity: heavier cells sink through lighter ones (gases have negative density and rise).
  for (var col = 0u; col < 2u; col++) {
    if (gmode != 7u && can_swap(q[col], q[col + 2u], 255u, &s)) { fall(&q, col, col + 2u); }
  }

  // 2. Slide diagonally off blocked columns (powder piles, liquid cascades).
  for (var col = 0u; col < 2u && gmode != 7u; col++) {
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
  for (var col = 0u; col < 2u && gmode != 7u; col++) {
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

  if (gmode != 0u && gmode != 7u) {
    let vq = q;
    for (var v = 0u; v < 4u; v++) { q[vmap[v]] = vq[v]; }
  }

  // 4. Wind: moving air shoves loose matter along (light things far more than heavy ones).
  let AW = W / 4u;
  let av = air[min((y0 + 1u) / 4u, H / 4u - 1u) * AW + min((x0 + 1u) / 4u, AW - 1u)];
  if (abs(av.x) + abs(av.y) > 0.02) {
    for (var row = 0u; row < 2u; row++) {
      let li = row * 2u;
      let ri = li + 1u;
      let tl = ty(q[li]);
      let tr = ty(q[ri]);
      if (av.x > 0.0 && is_matter(tl) && passable(tr) && dens_of(tr) < dens_of(tl)) {
        if (f32(rnd(&s) & 1023u) / 1024.0 < av.x * wind_k(tl) * 3.0) { swap_q(&q, li, ri); }
      } else if (av.x < 0.0 && is_matter(tr) && passable(tl) && dens_of(tl) < dens_of(tr)) {
        if (f32(rnd(&s) & 1023u) / 1024.0 < -av.x * wind_k(tr) * 3.0) { swap_q(&q, li, ri); }
      }
    }
    for (var col = 0u; col < 2u; col++) {
      let tt = ty(q[col]);
      let bt = ty(q[col + 2u]);
      if (av.y > 0.0 && is_matter(tt) && passable(bt) && dens_of(bt) < dens_of(tt)) {
        if (f32(rnd(&s) & 1023u) / 1024.0 < av.y * wind_k(tt) * 3.0) { swap_q(&q, col, col + 2u); }
      } else if (av.y < 0.0 && is_matter(bt) && passable(tt) && dens_of(tt) < dens_of(bt)) {
        if (f32(rnd(&s) & 1023u) / 1024.0 < -av.y * wind_k(bt) * 3.0) { swap_q(&q, col, col + 2u); }
      }
    }
  }

  // Cells that came to rest lose their momentum.
  for (var i = 0u; i < 4u; i++) {
    // (Electric parts keep their charge state in the momentum bits.)
    if (mom_of(q[i]) > 0u && (rnd(&s) & 3u) == 0u && (elems[ty(q[i]) * ES + 22u] & 2u) == 0u && elems[ty(q[i]) * ES + 29u] == 0u) { q[i] = with_mom(q[i], mom_of(q[i]) - 1u); }
  }

  for (var i = 0u; i < 4u; i++) {
    if (lock[i]) { q[i] = saved[i]; }
  }
  // Filter walls: undo the block's moves if the wrong kind of matter was shoved into one.
  for (var i = 0u; i < 4u; i++) {
    let fw = wl[i];
    if (fw >= 8u && fw <= 10u && q[i] != q0[i]) {
      let k = kind_of(ty(q[i]));
      if (ty(q[i]) != 0u && !((fw == 8u && k == 2u) || (fw == 9u && k == 1u) || (fw == 10u && k == 3u))) {
        q = q0;
        for (var j = 0u; j < 4u; j++) { if (lock[j]) { q[j] = saved[j]; } }
        break;
      }
    }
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
@group(0) @binding(5) var<storage, read> air : array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> walls : array<u32>;
@group(0) @binding(7) var<storage, read_write> pstate : array<atomic<u32>>;
${PSTATE_FNS}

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
  // Walls: stasis and solid walls freeze their cell, void walls erase matter.
  let wlh = walls[i];
  if (wlh == 1u || wlh == 2u) { dst[i] = c; return; }
  if (wlh == 11u && ty(c) != 0u) { dst[i] = AMBIENT_CELL; return; }
  var t = ty(c);
  let T0 = temp_of(c);
  var s = hash(i * 2654435761u + counter[0] * 40503u + 7u);

  var nb = array<u32, 4>(cell_at(x, y - 1, W, H), cell_at(x, y + 1, W, H), cell_at(x - 1, y, W, H), cell_at(x + 1, y, W, H));

  // Fast path: idle air among identical idle air changes nothing (no heat flow, no reaction),
  // except that a bolt two cells up may leap into it. Most of a world is like this.
  if (t == 0u && mom_of(c) == 0u) {
    let key = c & 0x00FFFFFFu;
    let same = ((nb[0] & 0x00FFFFFFu) == key) && ((nb[1] & 0x00FFFFFFu) == key) &&
      ((nb[2] & 0x00FFFFFFu) == key) && ((nb[3] & 0x00FFFFFFu) == key);
    if (same && ty(cell_at(x, y - 2, W, H)) == 0u) { dst[i] = c; return; }
  }

  // Heat diffusion with symmetric weights (conserves energy), stochastic rounding.
  let kc = conduct_of(t);
  var dT = 0.0;
  for (var n = 0u; n < 4u; n++) {
    let kn = conduct_of(ty(nb[n]));
    dT += min(kc, kn) * RATE * (f32(temp_of(nb[n])) - f32(T0));
  }
  // Wind carries heat away: matter touching moving air cools (or warms) toward ambient faster.
  let av = air[(gid.y / 4u) * (Wu / 4u) + gid.x / 4u];
  var conv = 0.0;
  if (t != 0u && (ty(nb[0]) == 0u || ty(nb[1]) == 0u || ty(nb[2]) == 0u || ty(nb[3]) == 0u)) {
    conv = (f32(T0) - 293.0) * min(0.05, length(av.xy) * 0.012);
  }
  let v = f32(T0) + (dT - conv) * (f32(elems[t * ES + 16u]) / 255.0);
  let fl = floor(v);
  let frac = f32(rnd(&s) & 1023u) / 1024.0;
  var T = u32(clamp(fl + select(0.0, 1.0, frac < v - fl), 0.0, 4095.0));

  // Local air pressure: raises the boiling point (pressure cooker), lowers it in a vacuum.
  let pr = av.z;

  // Phase changes.
  let hiT = elems[t * ES + 5u];
  let loT = elems[t * ES + 7u];
  var hiEff = f32(hiT);
  if (hiT > 0u && elems[elems[t * ES + 6u] * ES] == 3u) { hiEff = hiEff * clamp(1.0 + pr * 0.012, 0.6, 3.0); }
  if (hiT > 0u && f32(T) > hiEff) { t = elems[t * ES + 6u]; }
  else if (loT > 0u && T < loT) { t = elems[t * ES + 8u]; }

  // Overpressure: brittle things shatter, shock-sensitive things detonate.
  let bp = elems[t * ES + 20u];
  if (bp > 0u && pr > f32(bp)) {
    let over = (pr - f32(bp)) / f32(bp);
    if ((rnd(&s) & 255u) < u32(min(255.0, 90.0 + over * 400.0))) { t = elems[t * ES + 21u]; }
  }

  // Pairwise reactions against one random neighbour. Rules live after the element records in the
  // same table; a (254) matches any matter, 255 anything, and conditions limit temperature/pressure.
  let nt = ty(nb[rnd(&s) & 3u]);
  let rb = params[20];
  // The index (start, count) per subject element sits after the rules; group n holds wildcards.
  let ib = rb + params[3] * 8u;
  for (var grpPass = 0u; grpPass < 2u; grpPass++) {
    let grp = select(t, params[21], grpPass == 1u);
    let first = elems[ib + grp * 2u];
    let last = first + elems[ib + grp * 2u + 1u];
    var hit = false;
    for (var r = first; r < last; r++) {
      let o = rb + r * 8u;
      let ra = elems[o];
      if (grpPass == 1u && ra != 255u && !(ra == 254u && t != 0u)) { continue; }
      let rbb = elems[o + 1u];
      if (rbb != nt && rbb != 255u && !(rbb == 254u && nt != 0u)) { continue; }
      if (ra >= 254u && t == rbb) { continue; }
      // Environment conditions: own temperature and local air pressure (0 = no limit).
      let tHi = elems[o + 5u];
      if (T < elems[o + 4u] || (tHi > 0u && T > tHi)) { continue; }
      let pc = elems[o + 6u];
      let pMin = pc & 255u;
      let pMax = (pc >> 8u) & 255u;
      if ((pMin > 0u && pr < f32(i32(pMin) - 128)) || (pMax > 0u && pr > f32(i32(pMax) - 128))) { continue; }
      if ((rnd(&s) & 255u) < elems[o + 3u]) {
        t = elems[o + 2u];
        T = u32(clamp(i32(T) + i32(elems[o + 7u]) - 128, 0, 4095));
        hit = true;
        break;
      }
    }
    if (hit) { break; }
  }

  // Cloners, converters, portals, power voids and tesla coils work through their neighbours.
  var seedByte = (c >> 24u) & 255u;
  let selfBh = elems[t * ES + 32u];
  if ((selfBh == 1u || selfBh == 2u) && seedByte == 0u) {
    // Without memory, a cloner or converter adopts the first ordinary matter it touches.
    let o0 = rnd(&s) & 3u;
    for (var k = 0u; k < 4u; k++) {
      let ntp = ty(nb[(k + o0) & 3u]);
      if (ntp != 0u && (elems[ntp * ES + 30u] & 4u) == 0u) { seedByte = ntp; break; }
    }
  }
  if (t == 0u) {
    for (var n = 0u; n < 4u; n++) {
      let nc = nb[n];
      let nt2 = ty(nc);
      let nbh = elems[nt2 * ES + 32u];
      if (nbh == 0u) { continue; }
      if (nbh == 1u) {
        let ct = (nc >> 24u) & 255u;
        let powered = (elems[nt2 * ES + 30u] & 8u) != 0u;
        if (ct != 0u && (!powered || mom_of(nc) >= 14u) && (rnd(&s) & 3u) == 0u) {
          t = ct;
          T = elems[ct * ES + 14u];
          break;
        }
      } else if (nbh == 4u) {
        let w = atomicExchange(&pstate[8u + ((temp_of(nc) / 20u) & 63u)], 0u);
        if (w != 0u) { dst[i] = w; return; }
      } else if (nbh == 11u && mom_of(nc) >= 14u && (rnd(&s) & 15u) == 0u) {
        t = elems[nt2 * ES + 33u];
        break;
      }
    }
  } else if (selfBh == 0u) {
    let kk = elems[t * ES];
    for (var n = 0u; n < 4u; n++) {
      let nc = nb[n];
      let nt2 = ty(nc);
      let nbh = elems[nt2 * ES + 32u];
      if (nbh == 3u && kk >= 1u && kk <= 3u) {
        let r = atomicCompareExchangeWeak(&pstate[8u + ((temp_of(nc) / 20u) & 63u)], 0u, c);
        if (r.exchanged) { t = 0u; T = 293u; break; }
      } else if (nbh == 2u) {
        let ct = (nc >> 24u) & 255u;
        if (ct != 0u && ct != t && (rnd(&s) & 3u) == 0u) { t = ct; break; }
      } else if (nbh == 13u && mom_of(nc) >= 14u) {
        t = 0u;
        T = 293u;
        break;
      }
    }
  }

  // Electricity. Parts keep their charge in the momentum nibble: 15/14 = live (passes the
  // spark on), 13..1 = recovering (refractory, so a pulse runs one way), 0 = idle. A spark moves
  // one cell per step. Sources count as permanently live; loads glow but never pass sparks on.
  var mom = mom_of(c);
  var delayArmed = false;
  var isDelay = false;
  // Switch: a control wire that just sparked (charge 15 lasts exactly one step) flips the latch.
  // A flipped cell carries a marker (top seed bit) for one step so the flip spreads through a
  // whole block of switch cells, one cell per step, without bouncing back.
  let flipTo = elems[t * ES + 28u];
  var flipped = false;
  if (flipTo > 0u) {
    for (var n = 0u; n < 4u; n++) {
      let nc = nb[n];
      let nt = ty(nc);
      if ((elems[nt * ES + 22u] & 128u) != 0u && mom_of(nc) == 15u) { flipped = true; }
      if (elems[nt * ES + 28u] > 0u && nt != t && (nc >> 31u) == 1u) { flipped = true; }
    }
    if (flipped) { t = flipTo; }
  }
  // Lightning: air next to a bolt cell grows more bolt, mostly downwards, but only from a single
  // neighbour so the bolt stays a thin branching line instead of a blob.
  if (t == 0u) {
    var parents = 0u;
    var near_all = 0u;
    var gp = 0.0;
    var gt = 0u;
    for (var n = 0u; n < 4u; n++) {
      let tn = ty(nb[n]);
      let g = elems[tn * ES + 29u];
      if (g > 0u) {
        near_all++;
        // Only a young cell (the momentum nibble counts its age) can extend the bolt.
        if (mom_of(nb[n]) < 3u) {
          parents++;
          gt = tn;
          gp = f32(g) * select(select(0.14, 0.01, n == 1u), 1.0, n == 0u);
        }
      }
    }
    // Diagonal bolt cells count too, so only the tip of a line grows (no blobs).
    var near = near_all;
    if (parents > 0u) {
      for (var k = 0u; k < 4u; k++) {
        let dx = select(-1, 1, (k & 1u) != 0u);
        let dy = select(-1, 1, (k & 2u) != 0u);
        if (elems[ty(cell_at(x + dx, y + dy, W, H)) * ES + 29u] > 0u) { near++; }
      }
    }
    // Lightning leaps: a young tip two cells up also extends the bolt (the gap fills next step).
    if (parents == 0u && ty(nb[0]) == 0u) {
      let far = cell_at(x, y - 2, W, H);
      let gf = elems[ty(far) * ES + 29u];
      if (gf > 0u && mom_of(far) < 3u && near_all == 0u && f32(rnd(&s) & 255u) < f32(gf) * 0.9) { t = ty(far); }
    }
    if (parents >= 1u && near <= 2u && f32(rnd(&s) & 255u) < gp) { t = gt; }
  }
  let eflags = elems[t * ES + 22u];
  if (elems[t * ES + 29u] > 0u) {
    // A bolt cell only ages; it never pulses (it is a permanent source for its neighbours).
    mom = min(mom + 1u, 15u);
  } else if ((eflags & 2u) != 0u) {
    var live = false;
    // A diode (flag bits 4-6) takes sparks only from the side opposite its direction, and hands
    // them only to the cell it points at.
    let myDir = (eflags >> 4u) & 7u;
    for (var n = 0u; n < 4u; n++) {
      if (myDir != 0u && n != ((myDir - 1u) ^ 1u)) { continue; }
      let nc = nb[n];
      let nf = elems[ty(nc) * ES + 22u];
      if ((nf & 4u) != 0u) { live = true; }
      if ((nf & 2u) != 0u && (nf & 8u) == 0u && mom_of(nc) >= 14u) {
        let nd = (nf >> 4u) & 7u;
        if (nd == 0u || (nd - 1u) == (n ^ 1u)) { live = true; }
      }
    }
    let gate = elems[t * ES + 27u];
    if (gate > 0u && T < gate) { live = false; mom = 0u; }
    // Special circuit parts: sensors fire by themselves, WiFi listens on its channel.
    let bh = elems[t * ES + 32u];
    let wch = (T / 20u) & 63u;
    if (bh == 5u) {
      let stamp = atomicLoad(&pstate[72u + wch]);
      if (stamp != 0u && counter[0] + 1u - stamp <= 1u) { live = true; }
    } else if (bh == 7u) {
      for (var n = 0u; n < 4u; n++) {
        let tn = ty(nb[n]);
        let kn = elems[tn * ES];
        if (tn != 0u && kn >= 1u && kn <= 3u) { live = true; }
      }
    } else if (bh == 8u || bh == 9u) {
      let p = elems[t * ES + 33u];
      let lowSide = (p & 0x8000u) != 0u;
      let thr = f32(p & 0x7FFFu);
      let v = select(pr, f32(T), bh == 8u);
      if (bh == 9u && lowSide) { if (v < -thr) { live = true; } }
      else if (lowSide) { if (v < thr) { live = true; } }
      else if (v > thr) { live = true; }
    }
    let isLoad = (eflags & 8u) != 0u;
    if (bh == 6u) {
      // Delay: a spark arms it (marker bit); it waits about 48 steps, then fires once.
      var armed = (c >> 31u) == 1u;
      if (armed) {
        if ((counter[0] & 3u) == 0u) { mom = max(mom, 1u) - 1u; }
        if (mom <= 1u) { mom = 15u; armed = false; }
      } else if (mom > 0u) {
        mom = mom - 1u;
      } else if (live) {
        armed = true;
        mom = 13u;
      }
      delayArmed = armed;
      isDelay = true;
    } else {
      if (mom > 0u) {
        if (!isLoad || (rnd(&s) & 3u) == 0u) { mom = mom - 1u; }
      }
      if (live && (mom == 0u || (isLoad && mom < 8u))) { mom = 15u; }
    }
    if (bh == 5u && mom >= 14u) { atomicMax(&pstate[72u + wch], counter[0] + 1u); }
    if (mom >= 14u && !isLoad) { T = min(4095u, T + elems[t * ES + 24u]); }
  } else {
    // Shock: wet or volatile matter reacts to a live wire next to it.
    let sp = elems[t * ES + 26u];
    if (sp > 0u) {
      for (var n = 0u; n < 4u; n++) {
        let nc = nb[n];
        let nf = elems[ty(nc) * ES + 22u];
        let zapped = ((nf & 2u) != 0u && (nf & 8u) == 0u && mom_of(nc) >= 14u) || (nf & 4u) != 0u;
        if (zapped && (rnd(&s) & 255u) < sp) {
          t = elems[t * ES + 25u];
          break;
        }
      }
    }
  }

  // Spontaneous decay.
  let dp = elems[t * ES + 10u];
  if (dp > 0u && (rnd(&s) & 4095u) < dp) { t = elems[t * ES + 9u]; }

  if (t != ty(c)) { mom = 0u; }

  // Heat sources and sinks.
  let hmin = elems[t * ES + 11u];
  let hmax = elems[t * ES + 12u];
  if (hmin > 0u && T < hmin) { T = hmin; }
  if (hmax > 0u && T > hmax) { T = hmax; }

  // Particle emitters (lasers, radioactive matter, glowing liquids...).
  let em = elems[t * ES + 31u];
  if (em != 0u) {
    let powered = ((em >> 7u) & 1u) == 1u;
    let rate = (em >> 8u) & 4095u;
    if ((!powered || mom > 0u) && (rnd(&s) & 4095u) < rate) {
      let dirc = (em >> 4u) & 7u;
      var dv = vec2<f32>(0.0);
      if (dirc == 1u) { dv = vec2<f32>(1.0, 0.0); }
      else if (dirc == 2u) { dv = vec2<f32>(-1.0, 0.0); }
      else if (dirc == 3u) { dv = vec2<f32>(0.0, -1.0); }
      else if (dirc == 4u) { dv = vec2<f32>(0.0, 1.0); }
      else {
        let a = f32(rnd(&s) & 1023u) * 0.0061359;
        dv = vec2<f32>(cos(a), sin(a));
      }
      let psp = f32((em >> 20u) & 15u) * 0.5;
      spawn_particle(vec2<f32>(f32(x) + 0.5, f32(y) + 0.5) + dv * 1.1, dv * psp, em & 15u, (em >> 24u) & 7u, 700u);
    }
  }

  // Colour seed byte: cloners keep their remembered element there; new cells get a fresh seed.
  if (t != ty(c)) {
    seedByte = select(rnd(&s) & 255u, 0u, (elems[t * ES + 30u] & 4u) != 0u);
  }
  var seedBits = seedByte << 24u;
  if (flipTo > 0u) { seedBits = (seedBits & 0x7F000000u) | select(0u, 0x80000000u, flipped); }
  if (isDelay) { seedBits = (seedBits & 0x7F000000u) | select(0u, 0x80000000u, delayArmed); }
  dst[i] = seedBits | (mom << 20u) | (T << 8u) | t;
}
`

export const PAINT_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read_write> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read_write> walls : array<u32>;
@group(0) @binding(4) var<storage, read_write> pstate : array<atomic<u32>>;
${PSTATE_FNS}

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
  var s = hash(i * 2246822519u + params[13] * 3266489917u + 1u);

  // Walls go into their own layer (a solid wall also clears the cell).
  if (params[17] != 0u) {
    walls[i] = params[17];
    if (params[17] == 1u) { cells[i] = AMBIENT_CELL; }
    return;
  }
  // Particles are spawned, not stored in the grid.
  if (params[18] != 0u) {
    if ((rnd(&s) & 15u) == 0u) {
      let ang = f32(rnd(&s) & 1023u) * 0.0061359;
      let pk = params[18];
      let spd = select(select(1.6, 1.1, pk == 2u), 2.0, pk == 3u);
      spawn_particle(p, vec2<f32>(cos(ang), sin(ang)) * spd, pk, 7u, 700u);
    }
    return;
  }

  let cur = cells[i];
  if (elem != 0u && ty(cur) != 0u) { return; }
  if (elem != 0u && (rnd(&s) & 255u) >= params[7]) { return; }

  if (elem == 0u) {
    cells[i] = AMBIENT_CELL;
    walls[i] = 0u;
  } else {
    let t0 = elems[elem * ES + 14u];
    let seed = select(rnd(&s) & 255u, 0u, (elems[elem * ES + 30u] & 4u) != 0u);
    cells[i] = (seed << 24u) | (t0 << 8u) | elem;
  }
}
`

export const RENDER_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var tex : texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var<storage, read> air : array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> walls : array<u32>;
@group(0) @binding(6) var<storage, read_write> plight : array<atomic<u32>>;

fn wall_color(w: u32) -> vec3<f32> {
  switch (w) {
    case 1u: { return vec3<f32>(0.42, 0.42, 0.48); }
    case 2u: { return vec3<f32>(0.3, 0.45, 0.85); }
    case 3u: { return vec3<f32>(0.35, 0.8, 0.75); }
    case 4u, 5u, 6u, 7u: { return vec3<f32>(0.3, 0.85, 0.55); }
    case 8u: { return vec3<f32>(0.2, 0.35, 0.9); }
    case 9u: { return vec3<f32>(0.85, 0.65, 0.25); }
    case 10u: { return vec3<f32>(0.7, 0.8, 0.9); }
    case 11u: { return vec3<f32>(0.25, 0.08, 0.4); }
    case 12u: { return vec3<f32>(0.85, 0.72, 0.15); }
    case 13u: { return vec3<f32>(0.6, 0.4, 0.9); }
    default: { return vec3<f32>(0.2, 0.2, 0.25); }
  }
}

// Bilinear air sample (x, y in cell units).
fn air_at(px: f32, py: f32, W: i32, H: i32) -> vec4<f32> {
  let AW = W / 4;
  let AH = H / 4;
  let fx = clamp(px / 4.0 - 0.5, 0.0, f32(AW - 1));
  let fy = clamp(py / 4.0 - 0.5, 0.0, f32(AH - 1));
  let ix = i32(floor(fx));
  let iy = i32(floor(fy));
  let jx = min(ix + 1, AW - 1);
  let jy = min(iy + 1, AH - 1);
  let tx = fx - f32(ix);
  let ty_ = fy - f32(iy);
  let a = mix(air[u32(iy * AW + ix)], air[u32(iy * AW + jx)], tx);
  let b = mix(air[u32(jy * AW + ix)], air[u32(jy * AW + jx)], tx);
  return mix(a, b, ty_);
}

fn heat_ramp(T: f32) -> vec3<f32> {
  let u = clamp((T - 150.0) / 1800.0, 0.0, 1.0);
  let c0 = vec3<f32>(0.05, 0.1, 0.45);
  let c1 = vec3<f32>(0.1, 0.7, 0.75);
  let c2 = vec3<f32>(0.3, 0.85, 0.3);
  let c3 = vec3<f32>(1.0, 0.85, 0.15);
  let c4 = vec3<f32>(1.0, 0.25, 0.1);
  let c5 = vec3<f32>(1.0, 0.95, 0.9);
  if (u < 0.2) { return mix(c0, c1, u / 0.2); }
  if (u < 0.4) { return mix(c1, c2, (u - 0.2) / 0.2); }
  if (u < 0.6) { return mix(c2, c3, (u - 0.4) / 0.2); }
  if (u < 0.8) { return mix(c3, c4, (u - 0.6) / 0.2); }
  return mix(c4, c5, (u - 0.8) / 0.2);
}

fn unpack_rgb(c: u32) -> vec3<f32> {
  return vec3<f32>(f32(c & 255u), f32((c >> 8u) & 255u), f32((c >> 16u) & 255u)) / 255.0;
}

// Does this cell emit light (and so need the bloom gather around it)?
fn is_emitter(nc: u32) -> bool {
  let nt = ty(nc);
  if (nt == 0u) { return false; }
  if (elems[nt * ES + 13u] != 0u || temp_of(nc) > 800u) { return true; }
  let nf = elems[nt * ES + 22u];
  if ((nf & 2u) != 0u) {
    let nm = mom_of(nc);
    if ((nf & 8u) != 0u) { return nm > 0u; }
    if ((nf & 4u) == 0u && nm >= 14u) { return true; }
  }
  return false;
}

// Occupancy of a neighbour for lighting (the world edge counts as filled).
fn occ(x: i32, y: i32, W: i32, H: i32) -> f32 {
  if (x < 0 || y < 0 || x >= W || y >= H) { return 1.0; }
  return select(0.0, 1.0, ty(cells[u32(y * W + x)]) != 0u);
}

fn hash21(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(12.9898, 78.233))) * 43758.5453);
}

var<workgroup> tileEmit : atomic<u32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wid: vec3<u32>) {
  let W = i32(params[0]);
  let H = i32(params[1]);
  let x = i32(gid.x);
  let y = i32(gid.y);
  // Tile scan: is there any emitter within bloom reach (16x16 around this 8x8 tile)?
  if (li == 0u) { atomicStore(&tileEmit, 0u); }
  workgroupBarrier();
  for (var k = li; k < 256u; k += 64u) {
    let sx = i32(wid.x) * 8 - 4 + i32(k & 15u);
    let sy = i32(wid.y) * 8 - 4 + i32(k >> 4u);
    if (sx >= 0 && sy >= 0 && sx < W && sy < H) {
      if (is_emitter(cells[u32(sy * W + sx)])) { atomicOr(&tileEmit, 1u); }
    }
  }
  workgroupBarrier();
  let bloomOn = atomicLoad(&tileEmit) != 0u;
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

  // Live electric parts light up (wires flash white-blue, lamps glow in their own colour).
  let selfFlags = elems[t * ES + 22u];
  var charge = 0.0;
  if ((selfFlags & 2u) != 0u) {
    let m = mom_of(c);
    if ((selfFlags & 8u) != 0u) {
      charge = f32(m) / 15.0;
      rgb = rgb * (0.5 + 0.9 * charge) + vec3<f32>(1.0, 0.9, 0.6) * charge * 0.45;
    } else if ((selfFlags & 4u) == 0u && m >= 14u) {
      charge = 1.0;
      rgb = mix(rgb, vec3<f32>(0.78, 0.94, 1.0), 0.85);
    } else if ((selfFlags & 4u) != 0u && glow < 0.5) {
      rgb = rgb + vec3<f32>(0.1, 0.35, 0.18) * (0.5 + 0.5 * sin(time * 4.0 + seed * 20.0));
    }
  }

  // Cloners and converters show the element they remember.
  if ((elems[t * ES + 30u] & 4u) != 0u) {
    let ct = (c >> 24u) & 255u;
    if (ct != 0u) { rgb = mix(rgb, unpack_rgb(elems[ct * ES + 4u]), 0.55 + 0.25 * sin(time * 2.0 + f32(x + y) * 0.5)); }
  }

  // Heat tint: hot matter glows red-orange, cold matter picks up a blue cast.
  if (t != 0u) {
    let hot = clamp((T - 650.0) / 800.0, 0.0, 1.0);
    let plasma = (selfFlags & 4u) != 0u && glow > 0.5;
    rgb = select(mix(rgb, vec3<f32>(1.0, 0.5, 0.14), hot * 0.5) + vec3<f32>(0.12, 0.04, 0.0) * hot, rgb * 1.25, plasma);
    let cold = clamp((255.0 - T) / 70.0, 0.0, 1.0);
    rgb = mix(rgb, vec3<f32>(0.72, 0.9, 1.0), cold * 0.3);
  } else {
    // Warm haze above hot air.
    let hz = clamp((T - 340.0) / 600.0, 0.0, 1.0);
    rgb = rgb + vec3<f32>(0.22, 0.08, 0.02) * hz;
  }

  // Bloom: light bleeding from nearby emitters (glow elements and anything very hot).
  var halo = vec3<f32>(0.0);
  // Every other cell in each direction (25 taps instead of 81); weights are rescaled below.
  for (var by = -2; by <= 2 && bloomOn; by++) {
    for (var bx = -2; bx <= 2; bx++) {
      let dx = bx * 2;
      let dy = by * 2;
      let nx = x + dx;
      let ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) { continue; }
      let nc = cells[u32(ny * W + nx)];
      let nt = ty(nc);
      let g = f32(elems[nt * ES + 13u]) / 255.0;
      let hotg = clamp((f32(temp_of(nc)) - 800.0) / 900.0, 0.0, 1.0);
      var e = max(g, hotg * select(0.0, 1.0, nt != 0u));
      let nf = elems[nt * ES + 22u];
      var nlive = 0.0;
      if ((nf & 2u) != 0u) {
        let nm = mom_of(nc);
        if ((nf & 8u) != 0u) { nlive = f32(nm) / 15.0; } else if ((nf & 4u) == 0u && nm >= 14u) { nlive = 0.8; }
      }
      e = max(e, nlive);
      if (e <= 0.0) { continue; }
      let d2 = f32(dx * dx + dy * dy);
      let w = e * exp(-d2 * 0.16);
      var tint = unpack_rgb(elems[nt * ES + 4u]);
      let nplasma = (nf & 4u) != 0u && g > 0.5;
      tint = mix(tint, vec3<f32>(1.0, 0.45, 0.12), select(hotg * 0.6, 0.0, nplasma));
      if (nlive > 0.0) { tint = select(vec3<f32>(0.6, 0.85, 1.0), vec3<f32>(1.0, 0.9, 0.55), (nf & 8u) != 0u); }
      halo += tint * w;
    }
  }
  // Emitters don't bloom onto themselves; other matter catches a little of the light.
  var catch_ = 1.0;
  if (t != 0u) { catch_ = select(0.35, 0.0, glow > 0.0 || T > 800.0 || charge > 0.0); }
  rgb = rgb + halo * 0.32 * catch_;

  // Lighting: a soft light from the upper left. Occupancy of the 8 neighbours gives a
  // pseudo-normal (bevelled edges on piles and solids), ambient occlusion in crevices and a
  // rim of light on every free surface. Liquids darken with depth and show drifting caustics.
  if (t != 0u && glow == 0.0 && kind != 3u) {
    let oU = occ(x, y - 1, W, H);
    let oD = occ(x, y + 1, W, H);
    let oL = occ(x - 1, y, W, H);
    let oR = occ(x + 1, y, W, H);
    let oUL = occ(x - 1, y - 1, W, H);
    let oUR = occ(x + 1, y - 1, W, H);
    let oDL = occ(x - 1, y + 1, W, H);
    let oDR = occ(x + 1, y + 1, W, H);
    let around = (oU + oD + oL + oR) * 0.15 + (oUL + oUR + oDL + oDR) * 0.1;
    let nrm = vec2<f32>((oR + oUR * 0.5 + oDR * 0.5) - (oL + oUL * 0.5 + oDL * 0.5),
                        (oD + oDL * 0.5 + oDR * 0.5) - (oU + oUL * 0.5 + oUR * 0.5));
    let facing = dot(nrm, vec2<f32>(0.6, 0.8)) * 0.5;
    var shade = 0.84 + around * 0.28 + facing * 0.2;
    // Rim light on exposed top and left edges.
    shade += (1.0 - oU) * 0.14 + (1.0 - oL) * 0.05;
    rgb = rgb * shade;
    rgb = rgb + vec3<f32>(1.0, 0.95, 0.85) * (1.0 - oU) * 0.04 * select(1.0, 0.0, kind == 4u);
    if (kind == 2u) {
      // Depth: count liquid/matter cells straight above (up to 10).
      var depth = 0.0;
      for (var k = 1; k <= 10; k++) {
        if (occ(x, y - k, W, H) == 0.0) { break; }
        depth += 1.0;
      }
      let dk = clamp(depth / 10.0, 0.0, 1.0);
      rgb = rgb * (1.0 - dk * 0.38) + vec3<f32>(0.0, 0.02, 0.05) * dk;
      // Caustics shimmering in the shallows.
      let cx = f32(x) * 0.22;
      let cy = f32(y) * 0.22;
      let caus = pow(abs(sin(cx + sin(cy * 1.3 + time * 0.9) * 1.7 + time * 0.6) * sin(cy * 1.1 - cx * 0.4 + time * 0.7)), 5.0);
      rgb = rgb + vec3<f32>(0.12, 0.2, 0.28) * caus * (1.0 - dk) * 0.8;
      if (oU == 0.0) {
        rgb = rgb + vec3<f32>(0.2, 0.24, 0.28) * pow(0.5 + 0.5 * sin(f32(x) * 0.35 + time * 2.5), 6.0);
        rgb = rgb + vec3<f32>(0.1, 0.12, 0.14);
      }
    }
  }

  // Background: deep night gradient, slow dust glints and a handful of twinkling stars.
  if (t == 0u) {
    let v = f32(y) / f32(H);
    rgb = rgb + mix(vec3<f32>(0.012, 0.016, 0.045), vec3<f32>(0.05, 0.035, 0.075), pow(v, 1.6));
    let hs = hash21(vec2<f32>(f32(x), f32(y)));
    if (hs > 0.9975) {
      rgb = rgb + vec3<f32>(0.5, 0.55, 0.7) * (0.35 + 0.65 * sin(time * 2.0 + hs * 900.0) * sin(time * 2.0 + hs * 900.0)) * (1.0 - v * 0.7);
    }
  }

  // Air: shock waves flash white; overlays (pressure / wind / heat map) are toggled with V.
  let av = air_at(f32(x) + 0.5, f32(y) + 0.5, W, H);
  rgb = rgb + vec3<f32>(0.9, 0.95, 1.0) * clamp((abs(av.z) - 14.0) / 70.0, 0.0, 1.0) * 0.28;
  let overlay = params[15];
  if (overlay == 1u) {
    let tint = select(vec3<f32>(0.25, 0.5, 1.0), vec3<f32>(1.0, 0.28, 0.15), av.z > 0.0);
    rgb = mix(rgb, tint, clamp(abs(av.z) / 14.0, 0.0, 1.0) * 0.6);
  } else if (overlay == 2u) {
    let sp = length(av.xy);
    let fl = 0.5 + 0.5 * sin(dot(vec2<f32>(f32(x), f32(y)), normalize(av.xy + vec2<f32>(1e-4, 0.0))) * 0.9 - time * 6.0);
    rgb = mix(rgb, vec3<f32>(0.2, 0.95, 0.85) * (0.55 + 0.45 * fl), clamp(sp * 2.2, 0.0, 1.0) * 0.6);
  } else if (overlay == 3u) {
    rgb = mix(rgb, heat_ramp(T), 0.78);
  }

  // Walls (their own layer under the matter).
  let wl = walls[u32(y * W + x)];
  if (wl != 0u) {
    var wc = wall_color(wl);
    let hatch = f32((x + y) & 3) * 0.06;
    if (wl >= 4u && wl <= 7u) {
      let dir = select(select(vec2<f32>(1.0, 0.0), vec2<f32>(-1.0, 0.0), wl == 6u), select(vec2<f32>(0.0, 1.0), vec2<f32>(0.0, -1.0), wl == 4u), wl <= 5u);
      wc = wc * (0.45 + 0.55 * fract((f32(x) * dir.x + f32(y) * dir.y) * 0.18 - time * 1.4));
    } else if (wl == 2u) {
      wc = wc * (0.7 + 0.3 * sin(time * 2.0 + f32(x * 7 + y * 13)));
    } else {
      wc = wc * (0.8 + hatch);
    }
    if (t == 0u) { rgb = mix(rgb, wc, select(0.55, 0.9, wl == 1u)); } else { rgb = mix(rgb, wc, 0.18); }
  }

  // Fast particles (photons, neutrons...) were splatted into plight by the particle pass.
  let pl = atomicLoad(&plight[u32(y * W + x)]);
  if (pl != 0u) {
    rgb = rgb + vec3<f32>(f32(pl & 255u), f32((pl >> 8u) & 255u), f32((pl >> 16u) & 255u)) / 255.0 * 1.3;
    atomicStore(&plight[u32(y * W + x)], 0u);
  }

  // Soft frame so the world edge reads clearly.
  let ex = min(x, W - 1 - x);
  let ey = min(y, H - 1 - y);
  if (min(ex, ey) < 2) { rgb = rgb + vec3<f32>(0.10, 0.09, 0.16); }

  // Grade: gentle saturation lift and a vignette that pulls the eye to the middle.
  let lum = dot(rgb, vec3<f32>(0.299, 0.587, 0.114));
  rgb = mix(vec3<f32>(lum), rgb, 1.1);
  let vq = (vec2<f32>(f32(x) / f32(W), f32(y) / f32(H)) - vec2<f32>(0.5)) * vec2<f32>(1.15, 1.0);
  rgb = rgb * (1.0 - 0.34 * smoothstep(0.35, 0.85, length(vq)));

  // Soft shoulder tonemap (keeps hot highlights from clipping flat) plus a little dither.
  let over = max(rgb - vec3<f32>(0.8), vec3<f32>(0.0));
  rgb = min(rgb, vec3<f32>(0.8)) + vec3<f32>(0.2) * (over / (over + vec3<f32>(0.2)));
  let dith = fract(sin(dot(vec2<f32>(f32(x), f32(y)), vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5;
  rgb = rgb + vec3<f32>(dith / 255.0);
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

// ---------------------------------------------------------------------------------------------
// Air: a coarse (4x4 cells) pressure + velocity field. Pressure waves, wind, drag from bodies.
// `src` holds two vec4 per air cell: [pressure source, wind accel x, y, blocked] and
// [body velocity x, y, weight, 0].
// ---------------------------------------------------------------------------------------------

export const AIRPREP_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read> bodies : array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> src : array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> walls : array<u32>;
${BODY_FNS}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = params[0];
  let H = params[1];
  let AW = W / 4u;
  let AH = H / 4u;
  if (gid.x >= AW || gid.y >= AH) { return; }
  var solid = 0u;
  var sp = 0.0;
  var sw = vec2<f32>(0.0);
  for (var dy = 0u; dy < 4u; dy++) {
    for (var dx = 0u; dx < 4u; dx++) {
      let ci = (gid.y * 4u + dy) * W + gid.x * 4u + dx;
      // Walls: solid walls and air blocks stop air; draft walls blow it.
      let wl = walls[ci];
      if (wl == 1u || wl == 3u) { solid += 1u; }
      else if (wl >= 4u && wl <= 7u) {
        sw += select(select(vec2<f32>(0.9, 0.0), vec2<f32>(-0.9, 0.0), wl == 6u), select(vec2<f32>(0.0, 0.9), vec2<f32>(0.0, -0.9), wl == 4u), wl <= 5u);
      }
      let c = cells[ci];
      let t = ty(c);
      if (t == 0u) { continue; }
      let k = elems[t * ES];
      if (k == 4u && (elems[t * ES + 22u] & 1u) == 0u) { solid += 1u; }
      // Pumps only work while a spark runs through them.
      if (elems[t * ES + 32u] == 12u && mom_of(c) < 14u) { continue; }
      sp += (f32(elems[t * ES + 17u]) - 128.0) / 127.0;
      sw += vec2<f32>(f32(elems[t * ES + 18u]) - 128.0, f32(elems[t * ES + 19u]) - 128.0) / 127.0;
      // Hot gas expands, cold contracts: sealed vessels build pressure.
      if (k == 3u) {
        sp += clamp((f32(temp_of(c)) - 293.0) / 293.0 * 0.12, -0.3, 1.0);
      }
    }
  }
  let i = gid.y * AW + gid.x;
  src[i * 2u] = vec4<f32>(sp / 16.0 * 2.0, sw.x / 16.0 * 0.05, sw.y / 16.0 * 0.05, select(0.0, 1.0, solid >= 6u));
  var tgt = vec4<f32>(0.0);
  let nb = params[2];
  if (nb > 0u) {
    let ctr = vec2<f32>(f32(gid.x * 4u) + 2.0, f32(gid.y * 4u) + 2.0);
    let b = body_at(ctr, nb);
    if (b >= 0) { tgt = vec4<f32>(body_vel(u32(b), ctr), 1.0, 0.0); }
  }
  src[i * 2u + 1u] = tgt;
}
`

export const AIRSTEP_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read> ain : array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> aout : array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> src : array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> params : array<u32>;

const KP: f32 = 0.34;   // pressure gradient -> acceleration
const KD: f32 = 0.34;   // divergence -> pressure change

fn fetch(ix: i32, iy: i32, own: vec4<f32>, AW: i32, AH: i32) -> vec4<f32> {
  if (ix < 0 || iy < 0 || ix >= AW || iy >= AH) { return vec4<f32>(own.x, own.y, 0.0, 0.0); } // open edges: pressure escapes
  let j = u32(iy * AW + ix);
  if (src[j * 2u].w > 0.5) { return vec4<f32>(0.0, 0.0, own.z, 0.0); }
  return ain[j];
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let AW = i32(params[0] / 4u);
  let AH = i32(params[1] / 4u);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= AW || y >= AH) { return; }
  let i = u32(y * AW + x);
  let s0 = src[i * 2u];

  if (s0.w > 0.5) {
    // Walls feel the pressure of the open air next to them (so overpressure can break them).
    var sum = 0.0;
    var n = 0.0;
    for (var k = 0; k < 4; k++) {
      let nx = x + select(select(0, -1, k == 2), 1, k == 3);
      let ny = y + select(select(0, -1, k == 0), 1, k == 1);
      if (nx < 0 || ny < 0 || nx >= AW || ny >= AH) { continue; }
      let j = u32(ny * AW + nx);
      if (src[j * 2u].w < 0.5) { sum += ain[j].z; n += 1.0; }
    }
    aout[i] = vec4<f32>(0.0, 0.0, select(0.0, sum / n, n > 0.0), 0.0);
    return;
  }

  let a = ain[i];
  let nN = fetch(x, y - 1, a, AW, AH);
  let nS = fetch(x, y + 1, a, AW, AH);
  let nW = fetch(x - 1, y, a, AW, AH);
  let nE = fetch(x + 1, y, a, AW, AH);

  let grad = vec2<f32>(nE.z - nW.z, nS.z - nN.z) * 0.5;
  let div = (nE.x - nW.x + nS.y - nN.y) * 0.5;
  var v = a.xy - grad * KP;
  var p = a.z - div * KD;

  // Semi-Lagrangian advection: wind carries pressure and momentum downstream.
  let back = vec2<f32>(f32(x), f32(y)) - a.xy;
  let bx = floor(back.x);
  let by = floor(back.y);
  let fx = back.x - bx;
  let fy = back.y - by;
  let s00 = fetch(i32(bx), i32(by), a, AW, AH);
  let s10 = fetch(i32(bx) + 1, i32(by), a, AW, AH);
  let s01 = fetch(i32(bx), i32(by) + 1, a, AW, AH);
  let s11 = fetch(i32(bx) + 1, i32(by) + 1, a, AW, AH);
  let adv = mix(mix(s00, s10, fx), mix(s01, s11, fx), fy);
  v = adv.xy + (v - a.xy);
  p = adv.z + (p - a.z);

  // Viscosity / diffusion.
  let avg = (nN + nS + nW + nE) * 0.25;
  v = mix(v, avg.xy, 0.1);
  p = mix(p, avg.z, 0.06);

  // Sources: emitters, hot gas, fans; moving bodies drag the air along.
  p += s0.x;
  v += s0.yz;
  let tg = src[i * 2u + 1u];
  if (tg.z > 0.5) { v = mix(v, tg.xy, 0.4); }

  v = v * 0.985;
  p = p * 0.978;
  let sp = length(v);
  if (sp > 0.95) { v = v * (0.95 / sp); }
  p = clamp(p, -250.0, 250.0);
  aout[i] = vec4<f32>(v, p, 0.0);
}
`

// One workgroup per body: samples a 16x16 lattice inside the body and sums what it touches
// (fluid density for buoyancy, air velocity and pressure for drag and blast forces).
export const SENSE_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read> bodies : array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> air : array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> sense : array<f32>;

var<workgroup> sh : array<f32, 1024>;

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(local_invocation_id) lid: vec3<u32>, @builtin(workgroup_id) wid: vec3<u32>) {
  let b = wid.x;
  let t = lid.x;
  let W = i32(params[0]);
  let H = i32(params[1]);
  let AW = W / 4;
  let a = bodies[b * 2u];
  let r = bodies[b * 2u + 1u];
  let c = cos(r.x);
  let sn = sin(r.x);
  var acc = array<f32, 16>(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  // Which way is down on the grid (y grows downwards), and how far the body reaches along it.
  let gm = params[16];
  var fd = vec2<f32>(0.0, 1.0);
  if (gm == 1u) { fd = vec2<f32>(0.0, -1.0); }
  else if (gm == 2u) { fd = vec2<f32>(-1.0, 0.0); }
  else if (gm == 3u) { fd = vec2<f32>(1.0, 0.0); }
  else if (gm >= 4u) {
    let toC = vec2<f32>(f32(W) * 0.5, f32(H) * 0.5) - a.xy;
    fd = toC / max(length(toC), 0.001) * select(1.0, -1.0, gm == 5u);
  }
  let ext = a.z * abs(dot(vec2<f32>(c, sn), fd)) + select(a.w, a.z, a.w < 0.0) * abs(dot(vec2<f32>(-sn, c), fd));
  let hh = select(a.w, a.z, a.w < 0.0);
  for (var k = t; k < 256u; k += 64u) {
    let l = vec2<f32>(((f32(k % 16u) + 0.5) / 8.0 - 1.0) * a.z, ((f32(k / 16u) + 0.5) / 8.0 - 1.0) * hh);
    if (a.w < 0.0 && dot(l, l) > a.z * a.z) { continue; }
    acc[11] += 1.0;
    let d = vec2<f32>(c * l.x - sn * l.y, sn * l.x + c * l.y);
    let pos = a.xy + d;
    let cx = clamp(i32(floor(pos.x)), 0, W - 1);
    let cy = clamp(i32(floor(pos.y)), 0, H - 1);
    let cell = cells[u32(cy * W + cx)];
    let et = ty(cell);
    let kind = elems[et * ES];
    var rho = 0.0;
    if (kind == 1u || kind == 2u) { rho = max(f32(i32(elems[et * ES + 1u]) - 128), 0.0); }
    let av = air[u32(clamp(cy / 4, 0, H / 4 - 1) * AW + clamp(cx / 4, 0, AW - 1))];
    acc[0] += rho;
    acc[1] += select(0.0, 1.0, rho > 0.0);
    acc[2] += rho * d.x;
    acc[3] += rho * d.y;
    acc[4] += av.x;
    acc[5] += av.y;
    acc[6] += av.z;
    acc[7] += av.z * d.x;
    acc[8] += av.z * d.y;
    acc[9] += f32(temp_of(cell));
    acc[10] += select(0.0, 1.0, temp_of(cell) > 600u);
    // Bearing: how much of the body's lowest third rests in loose powder.
    if (dot(d, fd) > 0.33 * ext) {
      acc[12] += 1.0;
      acc[13] += select(0.0, 1.0, kind == 1u);
    }
  }
  for (var k = 0u; k < 16u; k++) { sh[k * 64u + t] = acc[k]; }
  workgroupBarrier();
  for (var st = 32u; st > 0u; st = st / 2u) {
    if (t < st) {
      for (var k = 0u; k < 16u; k++) { sh[k * 64u + t] += sh[k * 64u + t + st]; }
    }
    workgroupBarrier();
  }
  if (t == 0u) {
    for (var k = 0u; k < 16u; k++) { sense[b * 16u + k] = sh[k * 64u]; }
  }
}
`

// World statistics for the sound engine: cell count per element id, peak pressure and wind.
export const STATS_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> cells : array<u32>;
@group(0) @binding(1) var<storage, read> params : array<u32>;
@group(0) @binding(2) var<storage, read> air : array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> stats : array<atomic<u32>>;
@group(0) @binding(4) var<storage, read> elems : array<u32>;

var<workgroup> hist : array<atomic<u32>, 128>;

@compute @workgroup_size(8, 8, 1)
fn main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_index) li: u32,
) {
  let W = params[0];
  let H = params[1];
  atomicStore(&hist[li], 0u);
  atomicStore(&hist[li + 64u], 0u);
  workgroupBarrier();
  if (gid.x < W && gid.y < H) {
    let cell = cells[gid.y * W + gid.x];
    let t = ty(cell);
    if (t < 128u) { atomicAdd(&hist[t], 1u); }
    // Live (sparking) wires and bolts, for the crackle of the sound engine.
    let ef = elems[t * ES + 22u];
    if ((ef & 2u) != 0u && (ef & 8u) == 0u && mom_of(cell) >= 14u) { atomicAdd(&stats[130], 1u); }
  }
  let AW = W / 4u;
  if (gid.x < AW && gid.y < H / 4u) {
    let a = air[gid.y * AW + gid.x];
    atomicMax(&stats[128], bitcast<u32>(abs(a.z)));
    atomicMax(&stats[129], bitcast<u32>(length(a.xy)));
  }
  workgroupBarrier();
  for (var h = 0u; h < 2u; h++) {
    let n = atomicLoad(&hist[li + h * 64u]);
    if (n > 0u) { atomicAdd(&stats[li + h * 64u], n); }
  }
}
`

// ---------------------------------------------------------------------------------------------
// Fast particles: photons, neutrons, electrons and protons. They fly in straight lines (several
// cells per step), interact with the cell under them, and are splatted into `plight` for the
// renderer. Photons bend in glass (colours split in a prism), reflect off mirrors and heat what
// they hit; neutrons split fissile matter and are slowed by liquids; electrons charge wires.
// ---------------------------------------------------------------------------------------------
export const PARTICLES_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read_write> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read> counter : array<u32>;
@group(0) @binding(4) var<storage, read> walls : array<u32>;
@group(0) @binding(5) var<storage, read_write> pstate : array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> plight : array<atomic<u32>>;
${PSTATE_FNS}

fn is_refr(c: u32) -> bool { return (elems[ty(c) * ES + 30u] & 1u) != 0u; }

// Surface normal pointing out of the refractive/mirror region, from a 5x5 window.
fn outward(cx: i32, cy: i32, W: i32, H: i32, mirror: bool) -> vec2<f32> {
  var n = vec2<f32>(0.0);
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      let x = cx + dx;
      let y = cy + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) { continue; }
      let f = elems[ty(cells[u32(y * W + x)]) * ES + 30u];
      let inside = select((f & 1u) != 0u, (f & 2u) != 0u, mirror);
      if (inside) { n -= vec2<f32>(f32(dx), f32(dy)); }
    }
  }
  return n;
}

fn colour_of(kind: u32, mask: u32) -> u32 {
  if (kind == 1u) {
    let r = select(70u, 255u, (mask & 1u) != 0u);
    let g = select(70u, 255u, (mask & 2u) != 0u);
    let b = select(70u, 255u, (mask & 4u) != 0u);
    return r | (g << 8u) | (b << 16u);
  }
  if (kind == 2u) { return 140u | (200u << 8u) | (255u << 16u); }
  if (kind == 3u) { return 255u | (230u << 8u) | (110u << 16u); }
  return 255u | (110u << 8u) | (110u << 16u);
}

fn splat(ci: u32, col: u32, W: u32, H: u32) {
  atomicMax(&plight[ci], col);
  let x = ci % W;
  let y = ci / W;
  let dim = (col >> 2u) & 0x3F3F3Fu;
  if (x > 0u) { atomicMax(&plight[ci - 1u], dim); }
  if (x + 1u < W) { atomicMax(&plight[ci + 1u], dim); }
  if (y > 0u) { atomicMax(&plight[ci - W], dim); }
  if (y + 1u < H) { atomicMax(&plight[ci + W], dim); }
}

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= MAXP) { return; }
  let o = PBASE + i * 8u;
  let kind = atomicLoad(&pstate[o + 4u]);
  if (kind == 0u) { return; }
  let Wu = params[0];
  let Hu = params[1];
  let W = i32(Wu);
  let H = i32(Hu);
  var pos = vec2<f32>(bitcast<f32>(atomicLoad(&pstate[o])), bitcast<f32>(atomicLoad(&pstate[o + 1u])));
  var v = vec2<f32>(bitcast<f32>(atomicLoad(&pstate[o + 2u])), bitcast<f32>(atomicLoad(&pstate[o + 3u])));
  let life = atomicLoad(&pstate[o + 5u]);
  var data = atomicLoad(&pstate[o + 6u]);
  var s = hash(i * 7919u + counter[0] * 104729u + 13u);
  var alive = life > 0u;
  var inGlass = false;
  if (alive) {
    let sx = i32(floor(pos.x));
    let sy = i32(floor(pos.y));
    if (sx >= 0 && sy >= 0 && sx < W && sy < H) { inGlass = is_refr(cells[u32(sy * W + sx)]); }
  }

  let steps = u32(clamp(ceil(length(v)), 1.0, 8.0));
  for (var k = 0u; k < steps && alive; k++) {
    let old = pos;
    pos = pos + v / f32(steps);
    let cx = i32(floor(pos.x));
    let cy = i32(floor(pos.y));
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) { alive = false; break; }
    let ci = u32(cy * W + cx);
    let c = cells[ci];
    let t = ty(c);
    let wl = walls[ci];
    if (wl == 1u || wl == 14u) { alive = false; break; }
    splat(ci, colour_of(kind, data), Wu, Hu);
    if (t == 0u) {
      inGlass = false;
      continue;
    }
    let xf = elems[t * ES + 30u];
    let bh = elems[t * ES + 32u];
    let kt = elems[t * ES];
    let sp = length(v);
    if ((xf & 16u) != 0u) { alive = false; break; }
    if (bh == 14u) { v = v * 1.15; if (length(v) > 3.5) { v = normalize(v) * 3.5; } }
    if (bh == 15u) { v = v * 0.82; if (length(v) < 0.15) { alive = false; break; } }
    if (bh == 10u && kind == 1u) { cells[ci] = with_mom(c, 15u); }

    // Neutron / proton: fission and fusion.
    let fis = elems[t * ES + 34u];
    if (fis != 0u && (kind == 2u || (kind == 4u && (rnd(&s) & 1u) == 0u))) {
      let fast = f32(fis & 255u) / 255.0;
      let slow = f32((fis >> 8u) & 255u) / 255.0;
      let pf = select(fast, slow, sp < 0.6 && kind == 2u);
      if (f32(rnd(&s) & 1023u) / 1024.0 < pf) {
        let nOut = (fis >> 16u) & 15u;
        let heat = ((fis >> 20u) & 15u) * 150u;
        let to = (fis >> 24u) & 255u;
        for (var n = 0u; n < nOut; n++) {
          let a = f32(rnd(&s) & 1023u) * 0.0061359;
          spawn_particle(pos, vec2<f32>(cos(a), sin(a)) * 1.3, 2u, 0u, 500u);
        }
        var nc = with_temp(c, temp_of(c) + heat);
        if (to != 0u) { nc = (nc & 0xFFFFFF00u) | to; }
        cells[ci] = nc;
        alive = false;
        break;
      }
    }

    if (kind == 1u) {
      // Photons.
      let fm = (xf >> 8u) & 7u;
      if (fm != 0u) {
        data = data & fm;
        if (data == 0u) { alive = false; break; }
        continue;
      }
      if ((xf & 1u) != 0u) {
        // Glass: refraction at the boundary; a white photon splits into its colours.
        if (!inGlass) {
          var mask = data & 7u;
          let low = mask & (~mask + 1u);
          if (mask != low) {
            let rest = mask & ~low;
            for (var q = 0u; q < 3u; q++) {
              let bit = 1u << q;
              if ((rest & bit) != 0u) { spawn_particle(old, v, 1u, bit, life); }
            }
            data = low;
            mask = low;
          }
          let ior = select(select(1.6, 1.53, mask == 2u), 1.47, mask == 1u);
          let out = outward(cx, cy, W, H, false);
          if (dot(out, out) > 0.01) {
            let n = normalize(out);
            let r = refract(normalize(v), n, 1.0 / ior);
            if (dot(r, r) > 0.0001) { v = r * sp; }
          }
          inGlass = true;
        }
        continue;
      }
      if ((xf & 2u) != 0u) {
        let out = outward(cx, cy, W, H, true);
        pos = old;
        if (dot(out, out) > 0.01) { v = reflect(v, normalize(out)); } else { v = -v; }
        continue;
      }
      inGlass = false;
      if (kt == 4u) {
        cells[ci] = with_temp(c, temp_of(c) + 25u);
        alive = false;
        break;
      }
      let pabs = select(select(4u, 70u, kt == 2u), 3u, kt == 3u);
      if ((rnd(&s) & 255u) < pabs) {
        cells[ci] = with_temp(c, temp_of(c) + 6u);
        alive = false;
        break;
      }
    } else if (kind == 2u) {
      // Neutrons: liquids slow them down (moderators); solids sometimes swallow them.
      if (kt == 2u) {
        v = v * 0.9;
        if (length(v) < 0.3) { v = normalize(v + vec2<f32>(0.0001, 0.0)) * 0.3; }
      }
      let nabs = select(select(1u, 20u, kt == 4u), 6u, kt == 1u);
      if ((rnd(&s) & 255u) < nabs) {
        cells[ci] = with_temp(c, temp_of(c) + 2u);
        alive = false;
        break;
      }
    } else if (kind == 3u) {
      // Electrons charge conductors and heat everything else.
      let ef = elems[t * ES + 22u];
      if ((ef & 2u) != 0u && (ef & 8u) == 0u) { cells[ci] = with_mom(c, 15u); alive = false; break; }
      if (kt != 3u) {
        cells[ci] = with_temp(c, temp_of(c) + 8u);
        alive = false;
        break;
      }
    } else {
      // Protons.
      if (kt != 3u) {
        cells[ci] = with_temp(c, temp_of(c) + 30u);
        alive = false;
        break;
      }
    }
  }

  if (alive) {
    atomicStore(&pstate[o], bitcast<u32>(pos.x));
    atomicStore(&pstate[o + 1u], bitcast<u32>(pos.y));
    atomicStore(&pstate[o + 2u], bitcast<u32>(v.x));
    atomicStore(&pstate[o + 3u], bitcast<u32>(v.y));
    atomicStore(&pstate[o + 5u], life - 1u);
    atomicStore(&pstate[o + 6u], data);
  } else {
    atomicStore(&pstate[o + 4u], 0u);
  }
}
`

// ---------------------------------------------------------------------------------------------
// Newtonian gravity: coarse mass per 16x16 cells, then the pull of all that mass on every air
// cell (direct summation, 48x27 sources). Only dispatched in the Newtonian gravity mode.
// ---------------------------------------------------------------------------------------------
export const NGMASS_WGSL = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var<storage, read> cells : array<u32>;
@group(0) @binding(1) var<storage, read> elems : array<u32>;
@group(0) @binding(2) var<storage, read> params : array<u32>;
@group(0) @binding(3) var<storage, read_write> mass : array<f32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = params[0];
  let H = params[1];
  let BW = W / 16u;
  let BH = H / 16u;
  if (gid.x >= BW || gid.y >= BH) { return; }
  var m = 0.0;
  for (var dy = 0u; dy < 16u; dy++) {
    for (var dx = 0u; dx < 16u; dx++) {
      let c = cells[(gid.y * 16u + dy) * W + gid.x * 16u + dx];
      let t = ty(c);
      if (t == 0u) { continue; }
      let ms = i32(elems[t * ES + 35u]) - 128;
      if (ms != 0) { m += f32(ms) * 8.0; }
      else { m += max(0.0, f32(i32(elems[t * ES + 1u]) - 128)); }
    }
  }
  mass[gid.y * BW + gid.x] = m / 16.0;
}
`

export const NGFIELD_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read> mass : array<f32>;
@group(0) @binding(1) var<storage, read> params : array<u32>;
@group(0) @binding(2) var<storage, read_write> ngf : array<vec2<f32>>;

const KN: f32 = 0.02;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let W = params[0];
  let H = params[1];
  let AW = W / 4u;
  let AH = H / 4u;
  if (gid.x >= AW || gid.y >= AH) { return; }
  let BW = W / 16u;
  let BH = H / 16u;
  // Positions in coarse units (1 unit = 16 cells).
  let p = vec2<f32>(f32(gid.x * 4u + 2u), f32(gid.y * 4u + 2u)) / 16.0;
  var f = vec2<f32>(0.0);
  for (var by = 0u; by < BH; by++) {
    for (var bx = 0u; bx < BW; bx++) {
      let m = mass[by * BW + bx];
      if (m == 0.0) { continue; }
      let d = vec2<f32>(f32(bx) + 0.5, f32(by) + 0.5) - p;
      let r2 = dot(d, d) + 0.6;
      f += d * (m / (r2 * sqrt(r2)));
    }
  }
  ngf[gid.y * AW + gid.x] = f * KN;
}
`

/**
 * The GPU side of the structure search: a WebGPU compute shader and the page code that drives it.
 * It runs in a hidden window of the main process (functions/SeedGpu.ts), which has WebGPU; the
 * bot worker builds the job (gpuJob.ts) and hands it ranges of low parts.
 *
 * Every invocation takes one low 20-bit part, one chunk the generator clue may start in and a slice
 * of its candidates, then checks the other clues with Java's Random in 48-bit integer math. See
 * structures.rs (`each_high`) for the math: the generator's x offset fixes w modulo m, so only
 * every m-th w is tried, and its z offset filters again.
 */

const SHADER = /* wgsl */ `
struct Params {
  mode: u32, n: u32, m: u32, inv8: u32,
  // series: threads per low and slice (generator chunks · 2 segments · m residues).
  limit: u32, lift: u32, series: u32, slices: u32,
  sliceLen: u32, lowCount: u32, clueCount: u32, top: u32,
  multInv: u32, base: u32, perRow: u32, capacity: u32,
  // The second value as X = k·2^31 + u over j: X(j) = U0 + d·j mod m·2^31, and per step of m
  // in j it moves by (ek, eu). Its hits are three-gap steps (dk, dx), sorted by dk.
  d: u32, ek: u32, eu: u32, inv31: u32,
  dk0: u32, dx0: u32, dk1: u32, dx1: u32,
  dk2: u32, dx2: u32, linear: u32, pad: u32,
}
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage, read> lows: array<u32>;
// Generator chunks: region constant (lo, hi), x and z offset.
@group(0) @binding(2) var<storage, read> pairs: array<vec4<u32>>;
// Other clues: range | triangular << 31, unused, first region, region count.
@group(0) @binding(3) var<storage, read> clues: array<vec4<u32>>;
// Regions: constant (lo, hi), first offset, offset count.
@group(0) @binding(4) var<storage, read> regions: array<vec4<u32>>;
@group(0) @binding(5) var<storage, read> offsets: array<vec2<u32>>;
// [count, (lo, hi) per seed]
@group(0) @binding(6) var<storage, read_write> found: array<atomic<u32>>;

const MULT_LO = 0xDEECE66Du;
const MULT_HI = 0x5u;
const MULT28 = 0x0EECE66Du;
const HIGH = 0x0FFFFFFFu;

// 32 x 32 -> 64 bit product as (lo, hi).
fn mul32(a: u32, b: u32) -> vec2<u32> {
  let al = a & 0xFFFFu; let ah = a >> 16u; let bl = b & 0xFFFFu; let bh = b >> 16u;
  let ll = al * bl; let lh = al * bh; let hl = ah * bl;
  let mid = (ll >> 16u) + (lh & 0xFFFFu) + (hl & 0xFFFFu);
  return vec2((ll & 0xFFFFu) | (mid << 16u), ah * bh + (lh >> 16u) + (hl >> 16u) + (mid >> 16u));
}

// One LCG step on a 48-bit state (lo 32 bits, hi 16 bits).
fn lcg(s: vec2<u32>) -> vec2<u32> {
  let prod = mul32(s.x, MULT_LO);
  let lo = prod.x + 0xBu;
  let hi = prod.y + s.x * MULT_HI + s.y * MULT_LO + select(0u, 1u, lo < prod.x);
  return vec2(lo, hi & 0xFFFFu);
}

fn add48(a: vec2<u32>, b: vec2<u32>) -> vec2<u32> {
  let lo = a.x + b.x;
  return vec2(lo, (a.y + b.y + select(0u, 1u, lo < a.x)) & 0xFFFFu);
}

fn next31(s: ptr<function, vec2<u32>>) -> u32 {
  *s = lcg(*s);
  return ((*s).x >> 17u) | ((*s).y << 15u);
}

fn nextInt(s: ptr<function, vec2<u32>>, n: u32) -> u32 {
  if ((n & (n - 1u)) == 0u) {
    return next31(s) >> (31u - firstTrailingBit(n));
  }
  loop {
    let r = next31(s);
    let v = r % n;
    if (r - v + n - 1u < 0x80000000u) { return v; }
  }
}

fn spread(s: ptr<function, vec2<u32>>, n: u32, triangular: bool) -> u32 {
  if (triangular) { return (nextInt(s, n) + nextInt(s, n)) / 2u; }
  return nextInt(s, n);
}

fn holds(c: u32, seed: vec2<u32>) -> bool {
  let clue = clues[c];
  let n = clue.x & 0x7FFFFFFFu;
  let triangular = clue.x >= 0x80000000u;
  for (var r = clue.z; r < clue.z + clue.w; r++) {
    let region = regions[r];
    let start = add48(seed, region.xy);
    var s = vec2(start.x ^ MULT_LO, start.y ^ MULT_HI);
    let x = spread(&s, n, triangular);
    var near = false;
    for (var o = region.z; o < region.z + region.w; o++) {
      if (offsets[o].x == x) { near = true; break; }
    }
    if (!near) { continue; }
    let z = spread(&s, n, triangular);
    for (var o = region.z; o < region.z + region.w; o++) {
      if (offsets[o].x == x && offsets[o].y == z) { return true; }
    }
  }
  return false;
}

fn check(seed: vec2<u32>) {
  for (var c = 0u; c < p.clueCount; c++) {
    if (!holds(c, seed)) { return; }
  }
  let i = atomicAdd(&found[0], 1u);
  if (i < p.capacity) {
    atomicStore(&found[1u + 2u * i], seed.x);
    atomicStore(&found[2u + 2u * i], seed.y);
  }
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = p.base + gid.y * p.perRow + gid.x;
  let slice = id % p.slices;
  let rest = id / p.slices;
  let li = rest / p.series;
  if (li >= p.lowCount) { return; }
  let low = lows[li];
  let j0 = slice * p.sliceLen;

  // No generator: every high part.
  if (p.mode == 1u) {
    let end = min(j0 + p.sliceLen, HIGH + 1u);
    for (var h = j0; h < end; h++) {
      check(vec2((h << 20u) | low, h >> 12u));
    }
    return;
  }

  // Threads: low, generator chunk, segment (does 8w + c1 wrap past 2^31), residue rho of j, slice.
  let rho = rest % p.m;
  let seg = (rest / p.m) % 2u;
  let pair = pairs[(rest % p.series) / p.m / 2u];
  // Region seed = seed + k: q is the high part's carry, l the low 20 bits.
  let t = add48(vec2(low, 0u), pair.xy);
  let q = ((t.x >> 20u) | (t.y << 12u)) & HIGH;
  let c = lcg(vec2((t.x & 0xFFFFFu) ^ (MULT_LO & 0xFFFFFu), 0u));
  let cc = lcg(c);
  let c1 = (c.x >> 17u) | (c.y << 15u);
  let c2 = (cc.x >> 17u) | (cc.y << 15u);
  if (((c1 ^ pair.z) & p.lift) != 0u || ((c2 ^ pair.w) & p.lift) != 0u) { return; }
  let m = p.m;
  // The first value is 8w + c1 (mod 2^31): w = alpha + m·j puts it at the x offset (mod m).
  let w0 = min((0x80000000u - c1 + 7u) / 8u, HIGH + 1u);
  let d = (pair.z % m + m - c1 % m) % m;
  var alpha = d * p.inv8 % m;
  var jlo = 0u;
  var jhi = 0u;
  if (seg == 0u) {
    if (w0 > alpha) { jhi = (w0 - alpha + m - 1u) / m; }
  } else {
    alpha = (d + p.top) % m * p.inv8 % m;
    if (w0 > alpha) { jlo = (w0 - alpha + m - 1u) / m; }
    jhi = (HIGH - alpha) / m + 1u;
  }
  // j = rho + m·i
  var ilo = 0u;
  if (jlo > rho) { ilo = (jlo - rho + m - 1u) / m; }
  var ihi = 0u;
  if (jhi > rho) { ihi = (jhi - rho + m - 1u) / m; }
  var i = ilo + slice * p.sliceLen;
  if (i >= ihi) { return; }
  let iend = min(i + p.sliceLen, ihi);

  // The second value is u = 8·(MULT·w mod 2^28) + c2 (mod 2^31) = U0 + d·j (mod 2^31); it hits the
  // z offset (mod m) where X's k is kappa, fixed by rho.
  let u0 = ((MULT28 * alpha * 8u) + c2) & 0x7FFFFFFFu;
  let kappa = ((u0 % m + (p.d % m) * rho % m + m - pair.w % m) % m) * p.inv31 % m;
  let prod = mul32(p.d, rho + m * i);
  var u = (prod.x & 0x7FFFFFFFu) + u0;
  var k = ((prod.y << 1u) | (prod.x >> 31u)) % m;
  if (u >= 0x80000000u) { u -= 0x80000000u; k += 1u; }
  k %= m;
  loop {
    // Step by one i until X is in kappa's band (or always, when there are no gap steps).
    loop {
      if (i >= iend || k == kappa) { break; }
      u += p.eu;
      k += p.ek;
      if (u >= 0x80000000u) { u -= 0x80000000u; k += 1u; }
      if (k >= m) { k -= m; }
      i++;
    }
    if (i >= iend) { return; }
    let w = alpha + m * (rho + m * i);
    if (((8u * w + c1) & 0x7FFFFFFFu) < p.limit && u < p.limit) {
      let h = ((((w * p.multInv) & HIGH) ^ 0x5DEEu) - q) & HIGH;
      check(vec2((h << 20u) | low, h >> 12u));
    }
    if (p.linear != 0u) {
      i++;
      u += p.eu;
      k += p.ek;
      if (u >= 0x80000000u) { u -= 0x80000000u; k += 1u; }
      if (k >= m) { k -= m; }
      continue;
    }
    // From one hit the next is the first of the three steps that stays in the band.
    if (u + p.dx0 < 0x80000000u) { i += p.dk0; u += p.dx0; }
    else if (u + p.dx1 < 0x80000000u) { i += p.dk1; u += p.dx1; }
    else if (u + p.dx2 < 0x80000000u) { i += p.dk2; u += p.dx2; }
    else { return; }
  }
}
`;

/**
 * Page code: answers `seed-gpu` messages ({ id, job }) with ({ id, seeds }) or ({ id, error }).
 * A job is the plain arrays from gpuJob.ts for one range of low parts.
 */
export const GPU_PAGE = `
const { ipcRenderer } = require('electron');
const SHADER = ${JSON.stringify(SHADER)};
const CAPACITY = 1 << 16;
/** Invocations per dispatch: small enough to stay well under the GPU watchdog. */
const PER_DISPATCH = 1 << 18;
let gpu;

async function setup() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: SHADER }), entryPoint: 'main' },
  });
  const info = adapter.info ?? {};
  return { device, pipeline, name: info.description || info.device || info.vendor || 'GPU' };
}

function buffer(device, data, usage) {
  const array = data.length ? Uint32Array.from(data) : new Uint32Array(4);
  const buf = device.createBuffer({ size: Math.max(16, array.byteLength), usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buf, 0, array);
  return buf;
}

async function run(job) {
  const { device, pipeline } = gpu;
  const S = GPUBufferUsage.STORAGE;
  const params = new Uint32Array(28);
  params.set(job.params);
  params[9] = job.lows.length;
  params[15] = CAPACITY;
  const uniform = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const found = device.createBuffer({ size: 4 + 8 * CAPACITY, usage: S | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(found, 0, new Uint32Array(1));
  const read = device.createBuffer({ size: 4 + 8 * CAPACITY, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const buffers = [uniform, buffer(device, job.lows, S), buffer(device, job.pairs, S), buffer(device, job.clues, S),
    buffer(device, job.regions, S), buffer(device, job.offsets, S), found];
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: buffers.map((b, binding) => ({ binding, resource: { buffer: b } })),
  });
  const total = job.lows.length * params[6] * params[7];
  for (let base = 0; base < total; base += PER_DISPATCH) {
    const count = Math.min(PER_DISPATCH, total - base);
    const groups = Math.ceil(count / 64);
    const x = Math.min(groups, 32768);
    params[13] = base;
    params[14] = x * 64;
    device.queue.writeBuffer(uniform, 0, params);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(x, Math.ceil(groups / x));
    pass.end();
    device.queue.submit([encoder.finish()]);
    // Keep a few dispatches queued, not thousands.
    if ((base / PER_DISPATCH) % 8 === 7) await device.queue.onSubmittedWorkDone();
  }
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(found, 0, read, 0, 4 + 8 * CAPACITY);
  device.queue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const out = new Uint32Array(read.getMappedRange().slice(0));
  read.unmap();
  buffers.forEach((b) => b.destroy());
  read.destroy();
  const count = Math.min(out[0], CAPACITY);
  return Array.from(out.subarray(1, 1 + 2 * count));
}

ipcRenderer.on('seed-gpu', async (_event, { id, job }) => {
  try {
    gpu ??= await setup();
    if (!gpu) return ipcRenderer.send('seed-gpu', { id, error: 'No GPU' });
    ipcRenderer.send('seed-gpu', { id, name: gpu.name, seeds: job ? await run(job) : [] });
  } catch (error) {
    ipcRenderer.send('seed-gpu', { id, error: String(error?.message ?? error) });
  }
});
`;

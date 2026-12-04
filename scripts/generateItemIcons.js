#!/usr/bin/env node
/*
 * Generates the inventory item icon sprite (.webp) and name -> index map (.json)
 * used by the inventory, dialogs and UI extensions (desktop and mobile).
 *
 * Pixels come from the Faithful 32x pack (https://faithfulpack.net, Faithful
 * License); item names, block models and texture names come from the
 * PrismarineJS minecraft-assets metadata. No Mojang textures are shipped.
 * Blocks are rendered as small 3D models from their block model elements, the
 * way the game shows them in an inventory; other items use their flat texture.
 *
 * The sprite is reduced to a 255-color palette and stored as lossless WebP.
 *
 * Requirements: ImageMagick (`magick`) and `cwebp` on PATH, plus Faithful
 * checkouts (one directory per branch: 1.21.11, 1.18.2, 1.16.5, 1.8.9) of
 * https://github.com/Faithful-Pack/Default-Java with the block, item and
 * entity texture folders.
 *
 * Usage:
 *   FAITHFUL_ROOT=<dir with the branch checkouts> node scripts/generateItemIcons.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SIZE = 64; // icon size in the sprite (32x textures stay sharp on 3D blocks)
const SS = 4; // supersampling for 3D renders
const RES = SIZE * SS;
const COLS = 40;

const APP_ROOT = path.resolve(__dirname, '..');
const ASSETS_ROOT = path.resolve(APP_ROOT, '../item_mapping/minecraft-assets/data');
const OUT_DIR = path.join(APP_ROOT, 'src/renderer/assets/items');
const FAITHFUL_ROOT = process.env.FAITHFUL_ROOT;

/** Newest first: a name is rendered with the newest version that has it. */
const VERSIONS = [
  { faithful: '1.21.11', assets: '1.21.11' },
  { faithful: '1.18.2', assets: '1.18.1' },
  { faithful: '1.16.5', assets: '1.16.4' },
  { faithful: '1.8.9', assets: '1.8.8', blockItems: true },
];

const GRASS = [0x7c, 0xbd, 0x6b];
const FOLIAGE = [0x59, 0xae, 0x30];
const hex = (h) => [h >> 16, (h >> 8) & 255, h & 255];
const tintFor = (tex) =>
  /spruce/.test(tex) ? hex(0x619961)
    : /birch/.test(tex) ? hex(0x80a755)
      : /lily|leaves|vine/.test(tex) ? FOLIAGE
        : /water/.test(tex) ? hex(0x3f76e4)
          : GRASS;

/** Blocks the game shows as a flat icon even though the block is 3D. */
const FLAT_BLOCK =
  /torch$|rail$|^ladder$|vine|lily_pad|waterlily|^lever$|tripwire_hook|_pane$|^thin_glass$|iron_bars|_bars$|cobweb|^web$|sugar_cane|^reeds$|^chain$|kelp|seagrass|dead_bush|deadbush|hanging_roots|glow_lichen|sculk_vein|pointed_dripstone|^bamboo$|_coral$|_coral_fan$|spore_blossom|^redstone$|tall_grass|^fern$|^short_grass$|tallgrass|double_plant|sapling|mushroom$|propagule|frogspawn|^pale_hanging_moss$|^bush$|firefly_bush|leaf_litter|wildflowers|cactus_flower|^small_dripleaf$|_grass$/;

// ---------------------------------------------------------------- images

const images = new Map();
/** Decoded RGBA texture (first animation frame), or null. */
function loadImage(file) {
  if (images.has(file)) return images.get(file);
  let img = null;
  if (fs.existsSync(file)) {
    const buf = execFileSync('magick', [file, '-depth', '8', 'PAM:-'], { maxBuffer: 1 << 26 });
    const end = buf.indexOf('ENDHDR\n') + 7;
    const head = buf.subarray(0, end).toString();
    const w = +/WIDTH (\d+)/.exec(head)[1];
    const h = +/HEIGHT (\d+)/.exec(head)[1];
    const depth = +/DEPTH (\d+)/.exec(head)[1];
    const fh = h > w && h % w === 0 ? w : h; // animated strips: keep frame 0
    const data = new Uint8ClampedArray(w * fh * 4);
    for (let i = 0; i < w * fh; i++) {
      const p = buf.subarray(end + i * depth, end + (i + 1) * depth);
      const gray = depth <= 2;
      data[i * 4] = p[0];
      data[i * 4 + 1] = gray ? p[0] : p[1];
      data[i * 4 + 2] = gray ? p[0] : p[2];
      data[i * 4 + 3] = depth === 2 ? p[1] : depth === 4 ? p[3] : 255;
    }
    img = { w, h: fh, data };
  }
  images.set(file, img);
  return img;
}

const isGrayscale = (img) => {
  let sat = 0, n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 128) continue;
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    sat += Math.max(r, g, b) - Math.min(r, g, b);
    n++;
  }
  return n > 0 && sat / n < 12;
};

function sample(img, u, v) {
  const x = Math.min(img.w - 1, Math.max(0, Math.floor(u * img.w)));
  const y = Math.min(img.h - 1, Math.max(0, Math.floor(v * img.h)));
  const i = (y * img.w + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

// ---------------------------------------------------------------- icons

const blank = (n) => new Uint8ClampedArray(n * n * 4);

/** Flat icon: textures drawn on top of each other (optionally tinted), scaled to SIZE. */
function flatIcon(layers) {
  const out = blank(SIZE);
  for (const { img, tint, crop } of layers) {
    const [cx, cy, cw, ch] = crop ?? [0, 0, 1, 1];
    const scale = Math.min(1 / cw, 1 / ch);
    const ox = (1 - cw * scale) / 2, oy = (1 - ch * scale) / 2;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const fu = ((x + 0.5) / SIZE - ox) / scale, fv = ((y + 0.5) / SIZE - oy) / scale;
        if (fu < 0 || fv < 0 || fu >= cw || fv >= ch) continue;
        const [r, g, b, a] = sample(img, cx + fu, cy + fv);
        if (!a) continue;
        const c = tint ? [(r * tint[0]) / 255, (g * tint[1]) / 255, (b * tint[2]) / 255] : [r, g, b];
        blend(out, (y * SIZE + x) * 4, c, a / 255);
      }
    }
  }
  return out;
}

function blend(buf, i, [r, g, b], a) {
  const da = buf[i + 3] / 255, oa = a + da * (1 - a);
  if (!oa) return;
  buf[i] = (r * a + buf[i] * da * (1 - a)) / oa;
  buf[i + 1] = (g * a + buf[i + 1] * da * (1 - a)) / oa;
  buf[i + 2] = (b * a + buf[i + 2] * da * (1 - a)) / oa;
  buf[i + 3] = oa * 255;
}

const DIRS = {
  down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1],
  south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0],
};

/** Face corners (origin, u axis end, v axis end) and default uv, following the game's model rules. */
function faceGeometry(dir, [x0, y0, z0], [x1, y1, z1]) {
  switch (dir) {
    case 'up': return { o: [x0, y1, z0], u: [x1, y1, z0], v: [x0, y1, z1], uv: [x0, z0, x1, z1] };
    case 'down': return { o: [x0, y0, z1], u: [x1, y0, z1], v: [x0, y0, z0], uv: [x0, 16 - z1, x1, 16 - z0] };
    case 'north': return { o: [x1, y1, z0], u: [x0, y1, z0], v: [x1, y0, z0], uv: [16 - x1, 16 - y1, 16 - x0, 16 - y0] };
    case 'south': return { o: [x0, y1, z1], u: [x1, y1, z1], v: [x0, y0, z1], uv: [x0, 16 - y1, x1, 16 - y0] };
    case 'west': return { o: [x0, y1, z0], u: [x0, y1, z1], v: [x0, y0, z0], uv: [z0, 16 - y1, z1, 16 - y0] };
    case 'east': return { o: [x1, y1, z1], u: [x1, y1, z0], v: [x1, y0, z1], uv: [16 - z1, 16 - y1, 16 - z0, 16 - y0] };
  }
}

function rotation([rx, ry, rz]) {
  const r = (d) => (d * Math.PI) / 180;
  const [a, b, c] = [r(rx), r(ry), r(rz)];
  const X = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const Y = [[Math.cos(b), 0, -Math.sin(b)], [0, 1, 0], [Math.sin(b), 0, Math.cos(b)]];
  const Z = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  const mul = (A, B) => A.map((row) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
  const M = mul(mul(X, Y), Z);
  return (p) => M.map((row) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2]);
}

/**
 * Renders model elements as the inventory shows them: rotated by the gui
 * display transform, orthographic, side lit, supersampled then box-filtered.
 * Each face: { img, uv: [u0, v0, u1, v1] (0-16), rotation, tint }.
 */
function render3D(elements, display) {
  const rot = rotation(display.rotation);
  const scale = display.scale[0] * (RES / 16);
  const color = new Float32Array(RES * RES * 4);
  const depth = new Float32Array(RES * RES).fill(-Infinity);
  const [tx, ty] = (display.translation ?? [0, 0]).map((t) => t * (RES / 16));
  const project = (p) => {
    const [x, y, z] = rot([p[0] - 8, p[1] - 8, p[2] - 8]);
    return [RES / 2 + tx + x * scale, RES / 2 - ty - y * scale, z];
  };
  for (const el of elements) {
    for (const [dir, face] of Object.entries(el.faces)) {
      if (!face.img) continue;
      const n = rot(DIRS[dir]);
      if (n[2] <= 1e-6) continue; // facing away
      const light = n[1] > 0.5 ? 1 : n[0] < 0 ? 0.8 : 0.6;
      const g = faceGeometry(dir, el.from, el.to);
      const O = project(g.o), U = project(g.u), V = project(g.v);
      const eu = [U[0] - O[0], U[1] - O[1], U[2] - O[2]];
      const ev = [V[0] - O[0], V[1] - O[1], V[2] - O[2]];
      const det = eu[0] * ev[1] - eu[1] * ev[0];
      if (Math.abs(det) < 1e-9) continue;
      const xs = [O[0], U[0], V[0], U[0] + ev[0]], ys = [O[1], U[1], V[1], U[1] + ev[1]];
      const [u0, v0, u1, v1] = face.uv ?? g.uv;
      for (let py = Math.max(0, Math.floor(Math.min(...ys))); py < Math.min(RES, Math.ceil(Math.max(...ys))); py++) {
        for (let px = Math.max(0, Math.floor(Math.min(...xs))); px < Math.min(RES, Math.ceil(Math.max(...xs))); px++) {
          const dx = px + 0.5 - O[0], dy = py + 0.5 - O[1];
          let a = (dx * ev[1] - dy * ev[0]) / det;
          let b = (eu[0] * dy - eu[1] * dx) / det;
          if (a < 0 || a > 1 || b < 0 || b > 1) continue;
          const z = O[2] + a * eu[2] + b * ev[2];
          const i = py * RES + px;
          if (z < depth[i] - 1e-3) continue;
          for (let r = (face.rotation ?? 0) / 90; r > 0; r--) [a, b] = [b, 1 - a];
          const [cr, cg, cb, ca] = sample(face.img, (u0 + a * (u1 - u0)) / 16, (v0 + b * (v1 - v0)) / 16);
          if (ca < 128) continue;
          const t = face.tint ?? [255, 255, 255];
          depth[i] = z;
          color.set([(cr * t[0] * light) / 255, (cg * t[1] * light) / 255, (cb * t[2] * light) / 255, 255], i * 4);
        }
      }
    }
  }
  // Box filter down to SIZE (alpha-weighted).
  const out = blank(SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * RES + x * SS + sx) * 4;
          const w = color[i + 3] / 255;
          r += color[i] * w; g += color[i + 1] * w; b += color[i + 2] * w; a += w;
        }
      }
      if (!a) continue;
      out.set([r / a, g / a, b / a, (a / (SS * SS)) * 255], (y * SIZE + x) * 4);
    }
  }
  return out;
}

// ---------------------------------------------------------------- models

const cube = (from, to, faces) => ({ from, to, faces });
const allFaces = (img, tint) =>
  Object.fromEntries(Object.keys(DIRS).map((d) => [d, { img, tint }]));

/** Faces of a standard entity-model box (Minecraft's box uv layout) on a texture. */
function boxFaces(img, [u, v], [w, h, d], base = [64, 64]) {
  const k = [16 / base[0], 16 / base[1]];
  const r = (x, y, ww, hh) => [x * k[0], y * k[1], (x + ww) * k[0], (y + hh) * k[1]];
  return {
    up: { img, uv: r(u + d, v, w, d) },
    down: { img, uv: r(u + d + w, v, w, d) },
    east: { img, uv: r(u, v + d, d, h) },
    north: { img, uv: r(u + d, v + d, w, h) },
    west: { img, uv: r(u + d + w, v + d, d, h) },
    south: { img, uv: r(u + 2 * d + w, v + d, w, h) },
  };
}

/** An entity-model box (y pointing down) at entity position `at`, moved by `offset` into model space. */
const entityCube = (img, base, offset, [x, y, z], [w, h, d], uv) =>
  cube(
    [x + offset[0], offset[1] - y - h, z + offset[2]],
    [x + w + offset[0], offset[1] - y, z + d + offset[2]],
    boxFaces(img, uv, [w, h, d], base),
  );

const DYES = {
  white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da,
  yellow: 0xfed83d, lime: 0x80c71f, pink: 0xf38baa, gray: 0x474f52,
  light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa,
  brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21,
};

/** Old names whose closest modern icon is another item (1.8 skulls in menus are usually player heads). */
const ALIASES = { skull: 'player_head', banner: 'white_banner', bed: 'red_bed', trapdoor: 'oak_trapdoor' };

const BLOCK_DISPLAY = { rotation: [30, 225, 0], scale: [0.625, 0.625, 0.625] };

function createVersion({ faithful, assets, blockItems }) {
  const texRoot = path.join(FAITHFUL_ROOT, faithful, 'assets/minecraft/textures');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ASSETS_ROOT, assets, f), 'utf8'));
  const models = read('blocks_models.json');
  const items = read('items_textures.json');
  const blockTextures = read('blocks_textures.json');

  /** "minecraft:block/stone" | "blocks/stone" | "items/apple" -> image */
  const texture = (ref) => {
    if (!ref || ref.startsWith('#')) return null;
    const [kind, ...rest] = ref.replace(/^minecraft:/, '').split('/');
    const dirs = /^item/.test(kind) ? ['item', 'items'] : /^block/.test(kind) ? ['block', 'blocks'] : [kind];
    for (const dir of dirs) {
      const img = loadImage(path.join(texRoot, dir, ...rest) + '.png');
      if (img) return img;
    }
    return null;
  };
  const itemTexture = (name) =>
    [name, `${name}_00`, `${name}_standby`, `${name}_15`]
      .map((n) => texture(`item/${n}`))
      .find(Boolean);

  const model = (name) => models[name?.replace(/^(minecraft:)?(block\/)?/, '')];
  /** Model with its parents' textures, elements and gui display merged in. */
  function resolveModel(m) {
    const chain = [];
    for (let cur = m; cur && chain.length < 16; cur = model(cur.parent)) chain.push(cur);
    const textures = Object.assign({}, ...chain.slice().reverse().map((c) => c.textures));
    const parents = chain.map((c) => c.parent ?? '').join(' ');
    return {
      textures,
      parents,
      elements: chain.find((c) => c.elements)?.elements,
      // Without translation: it centers the vanilla item model, which can differ from the block model.
      display: { ...(chain.find((c) => c.display?.gui)?.display.gui ?? BLOCK_DISPLAY), translation: undefined },
    };
  }
  const resolveTex = (textures, ref) => {
    for (let i = 0; ref?.startsWith('#') && i < 8; i++) ref = textures[ref.slice(1)];
    return ref;
  };

  function blockIcon(m) {
    const { textures, elements, display, parents } = resolveModel(m);
    if (!elements || /cross/.test(parents)) return null;
    return render3D(
      elements.map((el) =>
        cube(el.from, el.to, Object.fromEntries(Object.entries(el.faces).map(([dir, f]) => {
          const ref = resolveTex(textures, f.texture);
          const img = texture(ref);
          const tint = f.tintindex !== undefined && img && isGrayscale(img) ? tintFor(ref) : undefined;
          return [dir, { img, uv: f.uv, rotation: f.rotation, tint }];
        }))),
      ),
      display,
    );
  }

  /** Items the game draws with an entity model or tinted layers. */
  function specialIcon(name) {
    const entity = (p) => loadImage(path.join(texRoot, 'entity', p + '.png'));
    const item = (n) => texture(`item/${n}`);
    const chest = /^(trapped_|ender_|(exposed_|weathered_|oxidized_)?copper_)?chest$/.exec(name);
    if (chest) {
      const copper = chest[1]?.endsWith('copper_') && `copper${chest[2] ? '_' + chest[2].slice(0, -1) : ''}`;
      const img = entity(`chest/${copper || { trapped_: 'trapped', ender_: 'ender' }[chest[1]] || 'normal'}`);
      if (!img) return null;
      return render3D([
        cube([1, 0, 1], [15, 10, 15], boxFaces(img, [0, 19], [14, 10, 14])),
        cube([1, 10, 1], [15, 15, 15], boxFaces(img, [0, 0], [14, 5, 14])),
        cube([7, 7, 0], [9, 11, 1], boxFaces(img, [0, 0], [2, 4, 1])),
      ], BLOCK_DISPLAY);
    }
    const shulker = /^(?:(\w+)_)?shulker_box$/.exec(name);
    if (shulker) {
      const img = entity(`shulker/shulker${shulker[1] ? '_' + shulker[1] : ''}`);
      if (!img) return null;
      return render3D([
        cube([0, 0, 0], [16, 8, 16], boxFaces(img, [0, 28], [16, 8, 16])),
        cube([0, 4, 0], [16, 16, 16], boxFaces(img, [0, 0], [16, 12, 16])),
      ], BLOCK_DISPLAY);
    }
    const bed = /^(\w+)_bed$/.exec(name);
    if (bed && DYES[bed[1]]) {
      const img = entity(`bed/${bed[1]}`);
      if (!img) return null;
      const r = (x, y, w, h) => [x / 4, y / 4, (x + w) / 4, (y + h) / 4];
      // The entity's 16x16x6 halves, laid flat: the big face is the top, the 6 wide strips the sides.
      const half = (z, v) => cube([0, 3, z], [16, 9, z + 16], {
        up: { img, uv: r(6, v + 6, 16, 16) },
        east: { img, uv: r(0, v + 6, 6, 16), rotation: 90 },
        west: { img, uv: r(22, v + 6, 6, 16), rotation: 270 },
        north: { img, uv: r(6, v, 16, 6) },
        south: { img, uv: r(22, v, 16, 6) },
      });
      const leg = (x, z, v) => cube([x, 0, z], [x + 3, 3, z + 3], boxFaces(img, [50, v], [3, 3, 3]));
      return render3D(
        [half(-8, 0), half(8, 22), leg(0, -8, 0), leg(13, -8, 6), leg(0, 21, 12), leg(13, 21, 18)],
        { rotation: [30, 340, 0], translation: [0, 1.5, 0], scale: [0.46] },
      );
    }
    const head = {
      player_head: 'player/wide/steve', skeleton_skull: 'skeleton/skeleton',
      wither_skeleton_skull: 'skeleton/wither_skeleton', zombie_head: 'zombie/zombie',
      creeper_head: 'creeper/creeper', skull: 'skeleton/skeleton',
    }[name];
    if (head) {
      const img = entity(head);
      if (!img) return null;
      const base = [64, (64 * img.h) / img.w];
      const parts = [cube([2, 2, 2], [14, 14, 14], boxFaces(img, [0, 0], [8, 8, 8], base))];
      if (name === 'player_head') parts.push(cube([1.4, 1.4, 1.4], [14.6, 14.6, 14.6], boxFaces(img, [32, 0], [8, 8, 8], base)));
      return render3D(parts, { rotation: [30, 225, 0], scale: [0.9, 0.9, 0.9] });
    }
    if (name === 'piglin_head') {
      const img = entity('piglin/piglin');
      if (!img) return null;
      const box = (...args) => entityCube(img, [64, 64], [8, 4, 8], ...args);
      return render3D([
        box([-5, -8, -4], [10, 8, 8], [0, 0]),
        box([-2, -4, -5], [4, 4, 1], [31, 1]),
        box([2, -2, -5], [1, 2, 1], [2, 4]),
        box([-3, -2, -5], [1, 2, 1], [2, 0]),
      ], { rotation: [30, 225, 0], scale: [0.9] });
    }
    if (name === 'dragon_head') {
      const img = entity('enderdragon/dragon');
      if (!img) return null;
      const box = (...args) => entityCube(img, [256, 256], [8, 6, 17], ...args);
      return render3D([
        box([-8, -8, -10], [16, 16, 16], [112, 30]),
        box([-6, -1, -24], [12, 5, 16], [176, 44]),
        box([-6, 4, -24], [12, 4, 16], [176, 65]),
        box([-5, -12, -4], [2, 4, 6], [0, 0]),
        box([3, -12, -4], [2, 4, 6], [0, 0]),
        box([-5, -3, -22], [2, 2, 4], [112, 0]),
        box([3, -3, -22], [2, 2, 4], [112, 0]),
      ], { rotation: [30, 225, 0], scale: [0.5] });
    }
    if (name === 'conduit') {
      const img = entity('conduit/base');
      return img && render3D([cube([5, 5, 5], [11, 11, 11], boxFaces(img, [0, 0], [6, 6, 6], [32, 16]))], { rotation: [30, 225, 0], scale: [1.4] });
    }
    if (name === 'decorated_pot') {
      const img = entity('decorated_pot/decorated_pot_base');
      const side = entity('decorated_pot/decorated_pot_side');
      if (!img || !side) return null;
      const s = { img: side, uv: [1, 0, 15, 16] };
      return render3D([
        cube([1, 0, 1], [15, 16, 15], { north: s, south: s, east: s, west: s, up: { img, uv: [0, 6.5, 7, 13.5] } }),
        cube([4, 16, 4], [12, 19, 12], boxFaces(img, [0, 0], [8, 3, 8], [32, 32])),
        cube([5, 19, 5], [11, 20, 11], boxFaces(img, [0, 5], [6, 1, 6], [32, 32])),
      ], { rotation: [30, 225, 0], translation: [0, -1, 0], scale: [0.625] });
    }
    const banner = /^(\w+)_banner$/.exec(name);
    if (banner && DYES[banner[1]]) {
      const img = entity('banner_base');
      return img && flatIcon([{ img, crop: [1 / 64, 1 / 64, 20 / 64, 40 / 64], tint: hex(DYES[banner[1]]) }]);
    }
    if (name === 'shield') {
      const img = entity('shield_base_nopattern');
      return img && flatIcon([{ img, crop: [1 / 64, 1 / 64, 12 / 64, 22 / 64] }]);
    }
    const leather = /^leather_(helmet|chestplate|leggings|boots|horse_armor)$/.test(name);
    if (leather && item(name)) {
      return flatIcon([{ img: item(name), tint: hex(0xa06540) }, { img: item(`${name}_overlay`) }].filter((l) => l.img));
    }
    const potion = /^(splash_|lingering_)?potion$/.test(name);
    if (potion && item('potion_overlay') && item(name)) {
      return flatIcon([{ img: item('potion_overlay'), tint: hex(0x385dc6) }, { img: item(name) }]);
    }
    if (name === 'tipped_arrow' && item('tipped_arrow_base')) {
      return flatIcon([{ img: item('tipped_arrow_base') }, { img: item('tipped_arrow_head'), tint: hex(0x385dc6) }].filter((l) => l.img));
    }
    if (name === 'firework_star' && item('firework_star')) {
      return flatIcon([{ img: item('firework_star') }, { img: item('firework_star_overlay'), tint: hex(0x8a8a8a) }].filter((l) => l.img));
    }
    if (name === 'filled_map' && item('filled_map')) {
      return flatIcon([{ img: item('filled_map') }, { img: item('filled_map_markings'), tint: hex(0x46402e) }].filter((l) => l.img));
    }
    return null;
  }

  function icon(name, entry) {
    // Waxed and infested blocks look like the block they are made from.
    const base = name.replace(/^(waxed|infested)_/, '');
    const special = specialIcon(base);
    if (special) return special;
    // Blocks with their own item sprite (doors, lanterns, hoppers...) are flat in game too.
    const own = itemTexture(base) ?? (/^(minecraft:)?items?\//.test(entry?.texture ?? '') && texture(entry.texture));
    if (own) return flatIcon([{ img: own }]);
    // Item model variants: trapdoors lie flat, bee nests are empty, anchors uncharged...
    const m = ['_inventory', '', '_bottom', '_empty', '_0', '_stable']
      .map((suffix) => model(base + suffix))
      .find((c) => c?.parent || c?.elements) ?? model(entry?.model);
    if (m && !FLAT_BLOCK.test(name)) {
      const out = blockIcon(m);
      if (out) return out;
    }
    const flat = texture(entry?.texture) ?? texture(resolveModel(m ?? {}).textures?.cross);
    if (flat && (FLAT_BLOCK.test(name) || /cross/.test(resolveModel(m ?? {}).parents))) {
      const tint = /grass|fern|vine|lily|waterlily|leaves/.test(name) && isGrayscale(flat) ? tintFor(name) : undefined;
      return flatIcon([{ img: flat, tint }]);
    }
    // Entity blocks without a usable model (beds, banners...): a cube of their particle texture.
    const particle = texture(resolveTex(resolveModel(m ?? {}).textures ?? {}, '#particle')) ?? flat;
    if (particle) {
      const to = /bed$/.test(name) ? [16, 9, 16] : [16, 16, 16];
      return render3D([cube([0, 0, 0], to, allFaces(particle))], BLOCK_DISPLAY);
    }
    return null;
  }

  const names = new Map(items.map((e) => [e.name, e]));
  // Before 1.13 the item list only has real items; block items share the block's name.
  if (blockItems) for (const b of blockTextures) if (!names.has(b.name)) names.set(b.name, { name: b.name, model: b.name, texture: b.texture });
  return { names, icon };
}

function main() {
  if (!FAITHFUL_ROOT) {
    console.error('Set FAITHFUL_ROOT to the folder with the Faithful 32x branch checkouts.');
    process.exit(1);
  }
  const icons = new Map();
  const missing = [];
  for (const v of VERSIONS) {
    const { names, icon } = createVersion(v);
    for (const [name, entry] of names) {
      if (icons.has(name) || /^(air|cave_air|void_air)$/.test(name)) continue;
      const pixels = icon(name, entry);
      if (pixels && pixels.some((p, i) => i % 4 === 3 && p > 0)) icons.set(name, pixels);
      else if (v === VERSIONS[0]) missing.push(name);
    }
  }

  for (const [name, target] of Object.entries(ALIASES)) {
    if (icons.has(target)) icons.set(name, icons.get(target));
  }

  // Identical icons share one sprite tile.
  const tiles = [];
  const byHash = new Map();
  const map = {};
  for (const [name, pixels] of [...icons].sort(([a], [b]) => a.localeCompare(b))) {
    const key = Buffer.from(pixels.buffer).toString('base64');
    if (!byHash.has(key)) {
      byHash.set(key, tiles.length);
      tiles.push(pixels);
    }
    map[name] = byHash.get(key);
  }

  const rows = Math.ceil(tiles.length / COLS);
  const W = COLS * SIZE, H = rows * SIZE;
  const sheet = Buffer.alloc(W * H * 4);
  tiles.forEach((px, t) => {
    const ox = (t % COLS) * SIZE, oy = Math.floor(t / COLS) * SIZE;
    for (let y = 0; y < SIZE; y++) {
      Buffer.from(px.buffer, y * SIZE * 4, SIZE * 4).copy(sheet, ((oy + y) * W + ox) * 4);
    }
  });

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const png = path.join(OUT_DIR, 'items.tmp.png');
  const webp = path.join(OUT_DIR, 'items.webp');
  execFileSync('magick', ['-size', `${W}x${H}`, '-depth', '8', 'rgba:-', png], { input: sheet });
  // A 255-color palette keeps the pixel art intact at a third of the size.
  execFileSync('magick', [png, '+dither', '-colors', '255', `PNG8:${png}`]);
  execFileSync('cwebp', ['-quiet', '-lossless', '-z', '9', png, '-o', webp]);
  fs.rmSync(png);
  fs.writeFileSync(path.join(OUT_DIR, 'items.json'), JSON.stringify({ size: SIZE, columns: COLS, rows, icons: map }));

  console.log(`Icons: ${icons.size} names, ${tiles.length} unique tiles, sprite ${W}x${H} (${fs.statSync(webp).size} bytes)`);
  if (missing.length) console.log(`No icon for ${missing.length}: ${missing.join(', ')}`);
}

main();

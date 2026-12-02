/**
 * Texture atlas for the preview, filled on demand with the Minecraft textures
 * installed on this PC. Slots never move, so textured geometry is cached per
 * state for the whole session. States without a texture keep the color look.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { parseState } from 'common/builder/blueprint';
import { facesFor, TEXTURE_SCHEME, type BlockFaces, type TextureIndex } from 'common/builder/textures';
import { blockBoxes, type Box } from './blockModel';

const TILE = 16;
const SIZE = 1024;
const PER_ROW = SIZE / TILE;
/** Keeps nearest sampling inside the tile. */
const INSET = 0.02;

const GRASS = 0x91bd59, FOLIAGE = 0x77ab2f;
const tintColor = (name: string) =>
  name === 'spruce_leaves' ? 0x619961
    : name === 'birch_leaves' ? 0x80a755
      : name === 'water' ? 0x3f76e4
        : /leaves|vine/.test(name) ? FOLIAGE : GRASS;

let canvas: HTMLCanvasElement | undefined;
let atlas: THREE.CanvasTexture | undefined;
let unavailable = false;
/** undefined = not asked yet, null = no texture for this state. */
const faces = new Map<string, BlockFaces | null>();
const images = new Map<string, ImageBitmap>();
const slots = new Map<string, number>();
const geometries = new Map<string, THREE.BufferGeometry>();

export const atlasTexture = () => atlas;
export const texturedFaces = (state: string) => (unavailable ? undefined : faces.get(state) ?? undefined);
export const texturesReady = (states: string[]) => unavailable || states.every((s) => faces.has(s));

function ensureAtlas() {
  if (atlas) return;
  canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  atlas = new THREE.CanvasTexture(canvas);
  atlas.magFilter = atlas.minFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
}

/** Draws a texture (first animation frame, optionally tinted) into a free slot. */
function slot(tex: string, tint?: number): number | undefined {
  const key = tint === undefined ? tex : `${tex}#${tint}`;
  let index = slots.get(key);
  if (index !== undefined) return index;
  const image = images.get(tex);
  if (!image || slots.size >= PER_ROW * PER_ROW) return;
  index = slots.size;
  const x = (index % PER_ROW) * TILE, y = Math.floor(index / PER_ROW) * TILE;
  const ctx = canvas!.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, image.width, image.width, x, y, TILE, TILE);
  if (tint !== undefined) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, TILE, TILE);
    ctx.clip();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = `#${tint.toString(16).padStart(6, '0')}`;
    ctx.fillRect(x, y, TILE, TILE);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(image, 0, 0, image.width, image.width, x, y, TILE, TILE);
    ctx.restore();
  }
  slots.set(key, index);
  atlas!.needsUpdate = true;
  return index;
}

const BASE = `${TEXTURE_SCHEME}://block/`;
let index: Promise<TextureIndex | undefined> | undefined;
/** Shared per texture so parallel builds never fetch the same PNG twice. */
const loading = new Map<string, Promise<ImageBitmap | undefined>>();

const fetchImage = (tex: string) => {
  let image = loading.get(tex);
  if (!image) {
    image = fetch(`${BASE}${tex}.png`)
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((blob) => createImageBitmap(blob))
      .then((bitmap) => (images.set(tex, bitmap), bitmap), () => undefined);
    loading.set(tex, image);
  }
  return image;
};

/**
 * Loads faces and textures for states not seen yet, straight from the desktop
 * app's texture scheme. Resolves true when anything new can be drawn. Without
 * the scheme (web) or a Minecraft install, everything stays colored.
 */
export async function loadTextures(states: string[]): Promise<boolean> {
  if (unavailable) return false;
  index ??= fetch(`${BASE}index.json`).then((r) => (r.ok ? r.json() : undefined)).then((i) => i?.blocks, () => undefined);
  const idx = await index;
  if (!idx) {
    unavailable = true;
    return false;
  }
  const missing = states.filter((s) => !faces.has(s));
  if (!missing.length) return false;
  ensureAtlas();
  const found = missing.map((state) => [state, facesFor(idx, state)] as const);
  await Promise.all(found.flatMap(([, f]) => (f ? [f.top, f.side, f.bottom].map(fetchImage) : [])));
  let added = false;
  for (const [state, f] of found) {
    const ok = !!f && [f.top, f.side, f.bottom].every((t) => images.has(t));
    faces.set(state, ok ? f : null);
    added ||= ok;
  }
  return added;
}

type Role = 'top' | 'side' | 'bottom';
const TINT_BIT: Record<Role, number> = { top: 1, side: 2, bottom: 4 };

/** Which face texture a box side uses; logs lying on their side swap ends. */
function role(axis: string | undefined, n: THREE.Vector3): Role {
  const along = axis === 'x' ? n.x : axis === 'z' ? n.z : n.y;
  return along > 0.5 ? 'top' : along < -0.5 ? 'bottom' : 'side';
}

/** Face-projected UVs (like Minecraft's default element UVs) mapped into the slot. */
function uvFor(n: THREE.Vector3, p: THREE.Vector3): [number, number] {
  if (Math.abs(n.y) > 0.5) return [p.x, n.y > 0 ? 1 - p.z : p.z];
  if (Math.abs(n.x) > 0.5) return [n.x > 0 ? 1 - p.z : p.z, p.y];
  return [n.z > 0 ? p.x : 1 - p.x, p.y];
}

function crossGeometry() {
  // Two diagonal planes, each with a back side, lit from above.
  const quads = [[0, 0, 1, 1], [1, 0, 0, 1]].flatMap(([x0, z0, x1, z1]) => [[x0, z0, x1, z1], [x1, z1, x0, z0]]);
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  quads.forEach(([x0, z0, x1, z1], i) => {
    position.push(x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 1, z0);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(quads.flatMap(() => [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Geometry with atlas UVs for a state that has faces; undefined if a texture didn't fit. */
export function texturedGeometry(state: string, f: BlockFaces, boxes: () => Box[] = () => blockBoxes(state)) {
  let geometry = geometries.get(state);
  if (geometry) return geometry;
  const { name, props } = parseState(state);
  const tinted = (r: Role) => ((f.tint ?? 0) & TINT_BIT[r] || name === 'water' ? tintColor(name) : undefined);
  const slotOf = (r: Role) => slot(f[r], tinted(r));
  const roles = { top: slotOf('top'), side: slotOf('side'), bottom: slotOf('bottom') };
  if (Object.values(roles).some((s) => s === undefined)) return;

  geometry = f.cross
    ? crossGeometry()
    : mergeGeometries(boxes().map(([x0, y0, z0, x1, y1, z1]) =>
      new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)))!;
  const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(normal, i);
    const s = roles[f.cross ? 'side' : role(props.axis, n)]!;
    const [u, v] = f.cross ? [uv.getX(i), uv.getY(i)] : uvFor(n, p);
    const px = (s % PER_ROW) * TILE + INSET + u * (TILE - 2 * INSET);
    const py = Math.floor(s / PER_ROW) * TILE + INSET + (1 - v) * (TILE - 2 * INSET);
    uv.setXY(i, px / SIZE, 1 - py / SIZE);
  }
  geometries.set(state, geometry);
  return geometry;
}

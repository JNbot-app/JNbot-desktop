import mapTextures from './Textures';
import { drawTopDownPlayer } from './MapPlayerAvatar';

const TILE_SIZE = 16;
const CHUNK_TILES = 16;
const CHUNK_PX = CHUNK_TILES * TILE_SIZE; // 256

// Pre-allocated styles for high-performance hillshading and cliff cues
const HIGHLIGHT_STYLES = [
  'rgba(255, 255, 255, 0.09)', // 1-block step up
  'rgba(255, 255, 255, 0.18)', // 2-block step up
  'rgba(255, 255, 255, 0.26)', // 3+ block step up
];
const SHADOW_STYLES = [
  'rgba(0, 0, 0, 0.11)', // 1-block step down
  'rgba(0, 0, 0, 0.22)', // 2-block step down
  'rgba(0, 0, 0, 0.32)', // 3+ block step down
];
const CLIFF_EDGE_COLOR = 'rgba(0, 0, 0, 0.45)';

export type MapPointer = { x: number; y: number; button: number };
export type MapEntity = { id: number; kind: 'player' | 'mob'; name: string; x: number; y: number | null; z: number };
export type MapMovement = { yaw: number; jump: boolean; sneak: boolean; sprint: boolean; forward: boolean; back: boolean; left: boolean; right: boolean; isPathfinding: boolean };
export type MapPalette = { player: string; mob: string; outline: string };
export function mapAvatarPose(movement: MapMovement, moving: boolean, jumping: boolean, time: number) {
  const isMoving = moving || movement.forward || movement.back || movement.left || movement.right || movement.isPathfinding;
  const isJumping = jumping || movement.jump;
  return {
    rotation: -movement.yaw || 0,
    stride: isMoving ? Math.sin(time * (movement.sprint ? 0.025 : 0.017)) * 3 : 0,
    elevation: isJumping ? 4 : 0,
    bodyHeight: movement.sneak ? 7 : 9,
  };
}
type Listener = (...args: any[]) => void;
type ChunkPos = { x: number; z: number };
type MapChunk = {
  tiles: Uint16Array;
  heights: Int16Array | null;
  canvas: HTMLCanvasElement | null;
  dirty: boolean;
  /** Edges (N, W, S, E bits) drawn without the neighbour's heights, redrawn once it arrives. */
  missingEdges: number;
};

const EDGE_N = 1;
const EDGE_W = 2;
const EDGE_S = 4;
const EDGE_E = 8;
const NEIGHBOURS = [
  { dx: 0, dz: -1, edge: EDGE_N, opposite: EDGE_S },
  { dx: -1, dz: 0, edge: EDGE_W, opposite: EDGE_E },
  { dx: 0, dz: 1, edge: EDGE_S, opposite: EDGE_N },
  { dx: 1, dz: 0, edge: EDGE_E, opposite: EDGE_W },
];
/** Rasterized chunk canvases kept at once (~256 KB each); far-away ones are evicted. */
const MAX_CHUNK_CANVASES = 256;
/** Per-frame time spent rasterizing chunks, so loading never blocks the UI. */
const RASTER_BUDGET_MS = 6;
const FOLLOW_SNAP_PX = 16 * TILE_SIZE;

// Blocks renamed since an atlas' version, mapped to their name in the atlas.
const RENAMED_BLOCKS: Record<string, string> = { grass: 'short_grass', grass_path: 'dirt_path', chain: 'iron_chain' };

const chunkKey = (x: number, z: number) => `${x},${z}`;

/**
 * Canvas renderer for the 2D Minecraft world map. Chunk data is stored as
 * compact typed arrays and only chunks near the viewport are rasterized,
 * nearest first and within a per-frame budget.
 */
class WorldMap {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  version: string;

  /** Atlas tile per block id of the bot's version. */
  tileById?: Uint16Array;
  tileset!: HTMLImageElement;
  tilesPerRow = 48;

  private chunks = new Map<string, MapChunk>();
  private canvasCount = 0;
  private canvasPool: HTMLCanvasElement[] = [];

  private actualPlayerPos = { x: 0, y: 0, z: 0 };
  /** Player target and drawn position in world pixels; the drawn one eases towards the target. */
  private playerTarget = { x: 0, y: 0 };
  private playerPx = { x: 0, y: 0 };
  private hasPlayerPosition = false;
  private following = true;
  private movement: MapMovement = { yaw: 0, jump: false, sneak: false, sprint: false, forward: false, back: false, left: false, right: false, isPathfinding: false };
  private entities: MapEntity[] = [];
  private movedUntil = 0;
  private jumpUntil = 0;
  private jumpStartedAt = 0;
  private palette: MapPalette;
  private hoverBlock: { x: number; y?: number; z: number } | null = null;

  // Camera centre in world pixels.
  private camX = 0;
  private camY = 0;
  private zoom = 3;

  private dpr = window.devicePixelRatio || 1;
  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private keys = new Set<string>();
  private listeners: Record<string, Listener[]> = {};

  private rafId = 0;
  private lastTime = 0;
  private needsRender = true;
  ready = false;

  private resizeObserver?: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, version: string, palette: MapPalette) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.version = version;
    this.palette = palette;
  }

  // --- tiny event emitter -------------------------------------------------
  on(event: string, cb: Listener) {
    (this.listeners[event] ??= []).push(cb);
  }
  off(event: string, cb: Listener) {
    this.listeners[event] = (this.listeners[event] ?? []).filter(
      (l) => l !== cb,
    );
  }
  private emit(event: string, ...args: any[]) {
    (this.listeners[event] ?? []).forEach((l) => l(...args));
  }

  private requestRender() {
    this.needsRender = true;
  }

  // --- lifecycle ----------------------------------------------------------
  async init(blockNames: Promise<(string | null)[]>) {
    await this.loadTextures((await blockNames) ?? []);
    this.tileset = await this.loadImage(this.tileTextures);
    this.tilesPerRow = Math.max(1, Math.floor(this.tileset.width / TILE_SIZE));

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);

    this.attachInput();
    this.ready = true;
    this.emit('ready');

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  destroy() {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.detachInput();
    this.chunks.clear();
    this.canvasPool = [];
    this.listeners = {};
  }

  private tileTextures = '';

  /** Picks the atlas whose block names fit `this.version` and maps the bot's block ids to tiles. */
  async loadTextures(blockNames: (string | null)[]) {
    const [major, minor = 0] = this.version.split('.').map(Number);
    if (!major) throw new Error('No minecraft version specified');
    const atlases = Object.keys(mapTextures).sort((a, b) => Number(a.split('.')[1]) - Number(b.split('.')[1]));
    // Pre-flattening (1.8-1.12) names only exist in the 1.8 atlas; later versions take the
    // oldest atlas that is not older than them, so their newest blocks are included.
    const atlas = major >= 26 ? atlases.at(-1)!
      : minor < 13 ? '1.8'
      : atlases.find((v) => Number(v.split('.')[1]) >= minor) ?? atlases.at(-1)!;

    const [image, map] = await Promise.all(mapTextures[atlas]());
    const textures = map.textures;
    this.tileById = Uint16Array.from(blockNames, (name) =>
      name ? textures[name] ?? textures[RENAMED_BLOCKS[name]] ?? 0 : 0);
    this.tileTextures = image.default;
  }

  private loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  // --- chunk data ---------------------------------------------------------
  /** Decodes a dumped chunk: 128 words of packed block ids, then 128 of packed signed heights. */
  private decodeChunk(chunk: ArrayLike<number>) {
    const tiles = new Uint16Array(256);
    const heights = new Int16Array(256);
    const t = this.tileById!;
    let hasHeights = false;
    for (let i = 0; i < 128; i++) {
      const b = chunk[i] ?? 0;
      tiles[i * 2] = t[b >> 16] ?? 0;
      tiles[i * 2 + 1] = t[b & 0xffff] ?? 0;
      const h = chunk[128 + i] ?? 0;
      if (h !== 0) hasHeights = true;
      heights[i * 2] = h >> 16;
      heights[i * 2 + 1] = h & 0xffff;
    }
    return { tiles, heights: hasHeights ? heights : null };
  }

  loadChunk(chunk: ArrayLike<number>, pos: ChunkPos) {
    if (!this.tileById) return;
    const key = chunkKey(pos.x, pos.z);
    const previous = this.chunks.get(key);
    // Keep the old canvas until the redraw replaces it, so reloads never flash.
    this.chunks.set(key, {
      ...this.decodeChunk(chunk),
      canvas: previous?.canvas ?? null,
      dirty: true,
      missingEdges: 0,
    });
    for (const { dx, dz, opposite } of NEIGHBOURS) {
      const neighbour = this.chunks.get(chunkKey(pos.x + dx, pos.z + dz));
      if (neighbour && neighbour.missingEdges & opposite) neighbour.dirty = true;
    }
    this.requestRender();
  }

  /** Replaces the map with a full snapshot; chunks streamed in since `known` was taken are kept. */
  loadSnapshot(chunks: ArrayLike<number>[], positions: [number, number][], known: Set<string>) {
    const fresh = new Set(positions.map(([x, z]) => chunkKey(x, z)));
    for (const key of known) {
      if (!fresh.has(key)) this.removeChunk(key);
    }
    positions.forEach(([x, z], i) => this.loadChunk(chunks[i], { x, z }));
  }

  chunkKeys() {
    return new Set(this.chunks.keys());
  }

  unloadChunk(pos: ChunkPos) {
    this.removeChunk(chunkKey(pos.x, pos.z));
    this.requestRender();
  }

  private removeChunk(key: string) {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    this.releaseCanvas(chunk);
    this.chunks.delete(key);
  }

  private releaseCanvas(chunk: MapChunk) {
    if (!chunk.canvas) return;
    if (this.canvasPool.length < 32) this.canvasPool.push(chunk.canvas);
    chunk.canvas = null;
    this.canvasCount--;
  }

  private rasterizeChunk(chunk: MapChunk, cx: number, cz: number) {
    let c = chunk.canvas;
    if (!c) {
      c = this.canvasPool.pop() ?? document.createElement('canvas');
      c.width = CHUNK_PX;
      c.height = CHUNK_PX;
      chunk.canvas = c;
      this.canvasCount++;
    }
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, CHUNK_PX, CHUNK_PX);
    ctx.imageSmoothingEnabled = false;

    const { tiles, heights } = chunk;
    const north = this.chunks.get(chunkKey(cx, cz - 1))?.heights;
    const west = this.chunks.get(chunkKey(cx - 1, cz))?.heights;
    const south = this.chunks.get(chunkKey(cx, cz + 1))?.heights;
    const east = this.chunks.get(chunkKey(cx + 1, cz))?.heights;
    chunk.missingEdges = heights
      ? (north ? 0 : EDGE_N) | (west ? 0 : EDGE_W) | (south ? 0 : EDGE_S) | (east ? 0 : EDGE_E)
      : 0;
    chunk.dirty = false;

    for (let z = 0; z < 16; z++) {
      const zPx = z * TILE_SIZE;
      for (let x = 0; x < 16; x++) {
        const i = z * 16 + x;
        const idx = tiles[i];
        const xPx = x * TILE_SIZE;

        if (idx > 0) {
          const sx = (idx % this.tilesPerRow) * TILE_SIZE;
          const sy = Math.floor(idx / this.tilesPerRow) * TILE_SIZE;
          ctx.drawImage(this.tileset, sx, sy, TILE_SIZE, TILE_SIZE, xPx, zPx, TILE_SIZE, TILE_SIZE);
        }
        if (!heights) continue;

        const curY = heights[i];
        const northY = z > 0 ? heights[i - 16] : (north ? north[240 + x] : curY);
        const westY = x > 0 ? heights[i - 1] : (west ? west[z * 16 + 15] : curY);

        // Directional hillshading (sunlight from North-West)
        const slope = 0.6 * (curY - northY) + 0.4 * (curY - westY);
        let step = 0;
        if (slope >= 2.5) step = 3;
        else if (slope >= 1.4) step = 2;
        else if (slope >= 0.25) step = 1;
        else if (slope <= -2.5) step = -3;
        else if (slope <= -1.4) step = -2;
        else if (slope <= -0.25) step = -1;

        if (step !== 0) {
          ctx.fillStyle = step > 0 ? HIGHLIGHT_STYLES[step - 1] : SHADOW_STYLES[-step - 1];
          ctx.fillRect(xPx, zPx, TILE_SIZE, TILE_SIZE);
        }

        // Distinct cliff/drop cues for steps >= 2 blocks
        const southY = z < 15 ? heights[i + 16] : (south ? south[x] : curY);
        const eastY = x < 15 ? heights[i + 1] : (east ? east[z * 16] : curY);
        ctx.fillStyle = CLIFF_EDGE_COLOR;
        if (curY - southY >= 2) ctx.fillRect(xPx, zPx + TILE_SIZE - 1, TILE_SIZE, 1);
        if (curY - eastY >= 2) ctx.fillRect(xPx + TILE_SIZE - 1, zPx, 1, TILE_SIZE);
        if (northY - curY >= 2) ctx.fillRect(xPx, zPx, TILE_SIZE, 1);
        if (westY - curY >= 2) ctx.fillRect(xPx, zPx, 1, TILE_SIZE);
      }
    }
  }

  /** Chunk range covered by the viewport, plus `margin` chunks around it. */
  private visibleChunks(margin: number) {
    const s = this.zoom * this.dpr;
    const halfW = this.canvas.width / 2 / s;
    const halfH = this.canvas.height / 2 / s;
    return {
      minX: Math.floor((this.camX - halfW) / CHUNK_PX) - margin,
      maxX: Math.floor((this.camX + halfW) / CHUNK_PX) + margin,
      minZ: Math.floor((this.camY - halfH) / CHUNK_PX) - margin,
      maxZ: Math.floor((this.camY + halfH) / CHUNK_PX) + margin,
    };
  }

  /** Draws pending chunks near the viewport, nearest first, within the frame budget. */
  private rasterizePending() {
    const range = this.visibleChunks(1);
    const pending: { chunk: MapChunk; x: number; z: number; d: number }[] = [];
    const camCx = this.camX / CHUNK_PX - 0.5;
    const camCz = this.camY / CHUNK_PX - 0.5;
    for (let z = range.minZ; z <= range.maxZ; z++) {
      for (let x = range.minX; x <= range.maxX; x++) {
        const chunk = this.chunks.get(chunkKey(x, z));
        if (chunk && (chunk.dirty || !chunk.canvas))
          pending.push({ chunk, x, z, d: (x - camCx) ** 2 + (z - camCz) ** 2 });
      }
    }
    if (pending.length === 0) return;
    pending.sort((a, b) => a.d - b.d);

    const deadline = performance.now() + RASTER_BUDGET_MS;
    let drawn = 0;
    for (const { chunk, x, z } of pending) {
      if (drawn > 0 && performance.now() > deadline) break;
      this.rasterizeChunk(chunk, x, z);
      drawn++;
    }
    if (drawn < pending.length) this.requestRender();
    if (this.canvasCount > MAX_CHUNK_CANVASES) this.evictCanvases(range);
  }

  private evictCanvases(keep: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    for (const [key, chunk] of this.chunks) {
      if (this.canvasCount <= MAX_CHUNK_CANVASES) return;
      if (!chunk.canvas) continue;
      const [x, z] = key.split(',').map(Number);
      if (x < keep.minX || x > keep.maxX || z < keep.minZ || z > keep.maxZ) this.releaseCanvas(chunk);
    }
  }

  // --- player -------------------------------------------------------------
  setPlayerPos(pos: { x: number; y?: number; z: number }) {
    const now = performance.now();
    if (this.hasPlayerPosition && (pos.x !== this.actualPlayerPos.x || pos.z !== this.actualPlayerPos.z)) {
      this.movedUntil = now + 500;
    }
    if (this.hasPlayerPosition && pos.y !== undefined && pos.y > this.actualPlayerPos.y) {
      this.jumpStartedAt = now;
      this.jumpUntil = now + 450;
    }
    this.actualPlayerPos = {
      x: pos.x,
      y: pos.y ?? this.actualPlayerPos.y,
      z: pos.z,
    };
    this.playerTarget = { x: pos.x * TILE_SIZE, y: pos.z * TILE_SIZE };
    // Teleports and the first position snap; regular movement eases in the loop.
    if (
      !this.hasPlayerPosition ||
      Math.abs(this.playerTarget.x - this.playerPx.x) > FOLLOW_SNAP_PX ||
      Math.abs(this.playerTarget.y - this.playerPx.y) > FOLLOW_SNAP_PX
    ) {
      this.playerPx = { ...this.playerTarget };
      if (this.following) this.centerOnPlayer();
    }
    this.hasPlayerPosition = true;
    this.requestRender();
  }

  private isMovementActive(): boolean {
    const m = this.movement;
    return !!(m && (m.forward || m.back || m.left || m.right || m.jump || m.isPathfinding));
  }

  setMovement(movement: MapMovement) {
    if (movement.jump && !this.movement.jump) {
      this.jumpStartedAt = performance.now();
      this.jumpUntil = this.jumpStartedAt + 450;
    }
    this.movement = movement;
    this.requestRender();
  }

  setEntities(entities: MapEntity[]) {
    this.entities = entities;
    this.requestRender();
  }

  setPalette(palette: MapPalette) {
    this.palette = palette;
    this.requestRender();
  }

  /** Centres the camera on the player and keeps following them until the map is panned. */
  focusPlayer() {
    this.following = true;
    this.centerOnPlayer();
  }

  private centerOnPlayer() {
    this.camX = this.playerPx.x;
    this.camY = this.playerPx.y;
    this.requestRender();
  }

  /** Eases the drawn player towards the last reported position; returns whether it is still moving. */
  private stepPlayer(delta: number) {
    const dx = this.playerTarget.x - this.playerPx.x;
    const dy = this.playerTarget.y - this.playerPx.y;
    if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return false;
    const t = Math.min(1, delta / 120);
    this.playerPx.x += dx * t;
    this.playerPx.y += dy * t;
    if (this.following) this.centerOnPlayer();
    return true;
  }

  // --- rendering ----------------------------------------------------------
  private resize() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.requestRender();
  }

  private loop = (time: number) => {
    const delta = time - this.lastTime;
    this.lastTime = time;

    if (this.keys.size > 0) {
      const speed = 0.4 * delta;
      if (this.keys.has('ArrowLeft')) this.camX -= speed;
      if (this.keys.has('ArrowRight')) this.camX += speed;
      if (this.keys.has('ArrowUp')) this.camY -= speed;
      if (this.keys.has('ArrowDown')) this.camY += speed;
      this.following = false;
      this.requestRender();
    }

    const easing = this.stepPlayer(delta);
    const animating = easing || time < this.jumpUntil || time < this.movedUntil || this.isMovementActive();
    if (this.needsRender || animating) {
      this.needsRender = false;
      this.rasterizePending();
      this.render(time);
    }
    this.rafId = requestAnimationFrame(this.loop);
  };

  private render(time: number) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const s = this.zoom * this.dpr;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#04060A';
    ctx.fillRect(0, 0, W, H);

    // Draw relative to the camera so far-out coordinates keep full precision.
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(s, 0, 0, s, W / 2, H / 2);
    const camX = this.camX;
    const camY = this.camY;

    const range = this.visibleChunks(0);
    for (let z = range.minZ; z <= range.maxZ; z++) {
      for (let x = range.minX; x <= range.maxX; x++) {
        const canvas = this.chunks.get(chunkKey(x, z))?.canvas;
        if (canvas) ctx.drawImage(canvas, x * CHUNK_PX - camX, z * CHUNK_PX - camY);
      }
    }

    for (const entity of this.entities) {
      ctx.beginPath();
      ctx.arc(entity.x * TILE_SIZE - camX, entity.z * TILE_SIZE - camY, 4, 0, Math.PI * 2);
      ctx.fillStyle = entity.kind === 'player' ? this.palette.player : this.palette.mob;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.palette.outline;
      ctx.stroke();
    }

    this.drawPlayer(time);

    if (this.hoverBlock) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const text = this.hoverBlock.y !== undefined
        ? `X: ${this.hoverBlock.x}  Y: ${this.hoverBlock.y}  Z: ${this.hoverBlock.z}`
        : `X: ${this.hoverBlock.x}  Z: ${this.hoverBlock.z}`;

      ctx.font = '12px system-ui, -apple-system, sans-serif';
      const textWidth = ctx.measureText(text).width;
      const padX = 8;
      const padY = 5;
      const boxW = textWidth + padX * 2;
      const boxH = 22;
      const boxX = 12;
      const boxY = H - boxH - 12;

      ctx.fillStyle = 'rgba(10, 15, 25, 0.75)';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(boxX, boxY, boxW, boxH, 4);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();

      ctx.fillStyle = '#CBD5E1';
      ctx.fillText(text, boxX + padX, boxY + boxH - padY - 2);
    }
  }

  private drawPlayer(time: number) {
    if (!this.hasPlayerPosition) return;
    const moving = time < this.movedUntil || this.isMovementActive();
    const jumping = time < this.jumpUntil || this.movement.jump;
    const { rotation, stride, elevation } = mapAvatarPose(this.movement, moving, jumping, time);

    let visualElevation = elevation;
    if (time < this.jumpUntil) {
      const progress = Math.max(0, Math.min(1, (time - this.jumpStartedAt) / 450));
      const jumpArc = Math.sin(progress * Math.PI) * 6.5;
      visualElevation = Math.max(elevation, jumpArc);
    }

    drawTopDownPlayer(this.ctx, {
      x: this.playerPx.x - this.camX,
      y: this.playerPx.y - this.camY,
      rotation,
      stride,
      visualElevation,
      moving,
      sprinting: this.movement.sprint,
      sneaking: this.movement.sneak,
    });
  }

  // --- input --------------------------------------------------------------
  private screenToWorld(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const dx = (clientX - rect.left) * this.dpr;
    const dy = (clientY - rect.top) * this.dpr;
    const s = this.zoom * this.dpr;
    return {
      x: (dx - this.canvas.width / 2) / s + this.camX,
      y: (dy - this.canvas.height / 2) / s + this.camY,
    };
  }

  private getWorldBlockPos(clientX: number, clientY: number) {
    const world = this.screenToWorld(clientX, clientY);
    const x = Math.floor(world.x / TILE_SIZE);
    const z = Math.floor(world.y / TILE_SIZE);
    const heights = this.chunks.get(chunkKey(Math.floor(x / 16), Math.floor(z / 16)))?.heights;
    const y = heights ? heights[(z & 15) * 16 + (x & 15)] : undefined;
    return { x, y, z };
  }

  private onPointerDown = (e: MouseEvent) => {
    this.dragging = true;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;

    if (e.button === 0) {
      const world = this.screenToWorld(e.clientX, e.clientY);
      const entity = this.entities.find((candidate) =>
        Math.hypot(world.x - candidate.x * TILE_SIZE, world.y - candidate.z * TILE_SIZE) <= Math.max(5, 10 / this.zoom),
      );
      if (entity) {
        this.dragging = false;
        this.emit('entityClick', entity);
        return;
      }
    }
    const block = this.getWorldBlockPos(e.clientX, e.clientY);
    const pointer: MapPointer = { x: e.clientX, y: e.clientY, button: e.button };
    this.emit('blockClick', block, pointer);
  };

  private onPointerMove = (e: MouseEvent) => {
    if (this.dragging) {
      const deltaX = this.dragStartX - e.clientX;
      const deltaY = this.dragStartY - e.clientY;
      this.camX += deltaX / this.zoom;
      this.camY += deltaY / this.zoom;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      if (deltaX !== 0 || deltaY !== 0) this.following = false;
      this.requestRender();
    } else {
      const block = this.getWorldBlockPos(e.clientX, e.clientY);
      if (
        !this.hoverBlock ||
        this.hoverBlock.x !== block.x ||
        this.hoverBlock.z !== block.z ||
        this.hoverBlock.y !== block.y
      ) {
        this.hoverBlock = block;
        this.requestRender();
      }
    }
  };

  private onMouseLeave = () => {
    if (this.hoverBlock) {
      this.hoverBlock = null;
      this.requestRender();
    }
  };

  private onPointerUp = () => {
    this.dragging = false;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const base = this.zoom;
    const zoomFactor = 0.08 * Math.max(1, base);
    if (e.deltaY > 0 && base < 10) {
      this.zoom = Math.min(10, base + zoomFactor);
    } else if (e.deltaY < 0 && base > 0.3) {
      this.zoom = Math.max(0.3, base - zoomFactor);
    }
    this.requestRender();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key.startsWith('Arrow')) this.keys.add(e.key);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key);
  };

  private attachInput() {
    this.canvas.addEventListener('mousedown', this.onPointerDown);
    this.canvas.addEventListener('mouseleave', this.onMouseLeave);
    window.addEventListener('mousemove', this.onPointerMove);
    window.addEventListener('mouseup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private detachInput() {
    this.canvas.removeEventListener('mousedown', this.onPointerDown);
    this.canvas.removeEventListener('mouseleave', this.onMouseLeave);
    window.removeEventListener('mousemove', this.onPointerMove);
    window.removeEventListener('mouseup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }
}

export default WorldMap;

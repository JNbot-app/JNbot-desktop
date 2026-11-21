/**
 * BuildSpec: a compact, semantic description of anything to build. A build is
 * a list of parts (shapes, organic tubes and blobs, pixel and voxel art, text,
 * terrain, trees, whole buildings, groups); the engine decides where every
 * block goes. This is what an LLM writes, so it stays small and readable.
 *
 * Axes: +x is east, +z is south, +y is up. y=0 is the ground layer.
 */
import { BLOCK_NAMES } from './blockNames';
import { isColorBlock, nearestBlock } from './colors';

export type Vec3 = [number, number, number];
export type Side = 'n' | 's' | 'e' | 'w';
export type Corner = 'ne' | 'nw' | 'se' | 'sw';
export type Anchor = Side | Corner | 'center';

/** One block ("oak_stairs[facing=east]"), weighted materials mixed with coherent noise, or "$alias". */
export type Weighted = string | [string, number][];
export type Block = Weighted;

// --- Buildings ---------------------------------------------------------------------

export type ShapeType = 'rect' | 'L' | 'octagon' | 'circle';
export type RoofType = 'gable' | 'hip' | 'pyramid' | 'gambrel' | 'lean_to' | 'flat' | 'cone' | 'dome';
export type WindowType = 'single' | 'double' | 'tall' | 'wide' | 'arched' | 'slit' | 'none';
export type DoorType = 'single' | 'double';
export type RoomType = 'living' | 'kitchen' | 'bedroom' | 'library' | 'storage' | 'hall';
export const ROOM_TYPES: RoomType[] = ['living', 'kitchen', 'bedroom', 'library', 'storage', 'hall'];

/** Palette roles a style fills in. */
export const ROLES = [
  'foundation', 'wall', 'frame', 'roof', 'floor', 'window', 'door', 'trim', 'light', 'chimney', 'path', 'plant',
  'carpet', 'bed', 'flower', 'tree',
] as const;
export type Role = (typeof ROLES)[number];
export type PaletteSpec = Partial<Record<Role, Weighted>>;

export type RoofSpec = {
  type?: RoofType;
  /** Rise per block: 0.5 = shallow slabs, 1 = 45° stairs, 2 = steep. */
  pitch?: number;
  overhang?: number;
  /** Ridge direction for gable/gambrel; defaults to the longer side. */
  axis?: 'x' | 'z';
  /** High side of a lean-to; defaults to the side it is attached to. */
  high?: Side;
  /** Crenellations on flat roofs. */
  battlements?: boolean;
};

export type FacadeSpec = {
  window?: WindowType;
  /** Number of bays; defaults from the style's bay width. */
  bays?: number;
  door?: DoorType | 'none';
  shutters?: boolean;
};

export type VolumeSpec = {
  id: string;
  shape?: ShapeType;
  /** Footprint [x, z] in blocks. */
  size: [number, number];
  /** L-shape: size of the removed corner and which corner. */
  cut?: [number, number];
  cutCorner?: Corner;
  floors?: number;
  floorHeight?: number;
  /** Attach to another volume: "main.s", "main.ne", "main.center". */
  at?: string;
  /** Position [x, z] of the north-west corner (when not attached). */
  pos?: [number, number];
  offset?: [number, number];
  /** Extra blocks the volume is raised. */
  elevation?: number;
  roof?: RoofSpec;
  palette?: PaletteSpec;
  /** Timber framing with recessed panels; defaults to the style (rect/L only). */
  frame?: boolean;
};

/** A complete house, hall or castle: walls, roofs, windows, furnished rooms, garden. */
export type BuildingSpec = {
  style?: string;
  palette?: PaletteSpec;
  volumes: VolumeSpec[];
  /** Keys: "default", a side ("s"), a volume ("tower") or both ("main.s"). */
  facades?: Record<string, FacadeSpec>;
  /** "chimney", "chimney:main", "lanterns", "path", "bushes", "garden", "trees", "trees:4", "weathering:0.4", "no:<detail>". */
  details?: string[];
  /** Furnished rooms (default), only floors/ladders/lights, or empty. */
  interior?: 'furnished' | 'basic' | 'none';
  /** Room per floor of a volume, e.g. {"main": ["kitchen", "bedroom"]}; defaults by floor. */
  rooms?: Record<string, RoomType[]>;
};

// --- Parts ---------------------------------------------------------------------------

export type Facing = 'n' | 's' | 'e' | 'w' | 'up';

/** Options every part takes. */
export const PATTERNS = ['speckle', 'patches', 'layers', 'stripes', 'checker', 'veins'] as const;
export type PatternType = (typeof PATTERNS)[number];
/** How a mix of blocks is laid out; size is the scale in blocks, axis the stripe direction. */
export type Pattern = PatternType | { type: PatternType; size?: number; axis?: 'x' | 'y' | 'z' };

export type PartBase = {
  id?: string;
  block?: Block;
  /** Block for the upward-facing surface (grass on a hill, snow on a roof). */
  top?: Block;
  /** Blocks from bottom to top, spread over the part's height. */
  gradient?: Block[];
  /** Keep only a shell of this thickness (true = 1). */
  hollow?: boolean | number;
  /** add (default) overwrites, carve cuts out, fill only fills empty cells, paint only recolors existing blocks. */
  mode?: 'add' | 'carve' | 'fill' | 'paint';
  /**
   * Height from what is already built instead of y: "ground" sets the part as
   * one on the ground below and levels the site; "surface" lets every column
   * follow the ground or floor below (paths, carpets).
   */
  snap?: 'ground' | 'surface';
  /** Also place a copy mirrored across x=0 and/or z=0 of the part's frame. */
  /** Layout of this part's block mixes (default: small clumps with speckle). */
  pattern?: Pattern;
  mirror?: 'x' | 'z' | 'xz';
  /** Copies: each one moved by `step` and turned by `rotate` (around 0,0) from the previous. */
  repeat?: { count: number; step?: Vec3; rotate?: number };
  /** Copies at random spots within `radius` of `around`, standing on what is below. */
  scatter?: { count: number; radius: number; around?: [number, number]; gap?: number; ground?: boolean };
};

export type BoxPart = PartBase & { type: 'box'; from: Vec3; to: Vec3 };
export type EllipsoidPart = PartBase & { type: 'ellipsoid'; center: Vec3; radius: number | Vec3; half?: 'top' | 'bottom' };
export type CylinderPart = PartBase & {
  type: 'cylinder';
  /** Center of the bottom (or of the west/north end for axis x/z). */
  base: Vec3;
  radius: number;
  height: number;
  /** Radius at the far end: 0 makes a cone/spike. */
  radiusTop?: number;
  axis?: 'x' | 'y' | 'z';
  /** Polygon instead of a circle: 4 = square (pyramid with radiusTop 0), 6, 8. */
  sides?: 4 | 6 | 8;
};
export type TorusPart = PartBase & { type: 'torus'; center: Vec3; radius: number; thickness: number; axis?: 'x' | 'y' | 'z' };
export type TubePart = PartBase & { type: 'tube'; points: Vec3[]; radius: number | number[] };
export type BlobPart = PartBase & { type: 'blob'; balls: [number, number, number, number][] };
export type SheetPart = PartBase & { type: 'sheet'; points: Vec3[] };
export type PixelsPart = PartBase & {
  type: 'pixels';
  /** Bottom-left pixel as the viewer sees it. */
  pos?: Vec3;
  rows: string[];
  legend: Record<string, Block>;
  facing?: Facing;
  depth?: number;
  scale?: number;
};
export type VoxelsPart = PartBase & { type: 'voxels'; pos?: Vec3; layers: string[][]; legend: Record<string, Block> };
export type TextPart = PartBase & { type: 'text'; pos?: Vec3; text: string; facing?: Facing; depth?: number; scale?: number };
export type TerrainPart = PartBase & {
  type: 'terrain';
  center?: Vec3;
  size: [number, number];
  height?: number;
  /** 0 = smooth, 1 = rugged. */
  roughness?: number;
  shape?: 'circle' | 'rect';
  /** Underside depth, for floating islands. */
  depth?: number;
};
export const TREE_KINDS = [
  'oak', 'birch', 'spruce', 'jungle', 'dark_oak', 'pale_oak', 'cherry', 'acacia', 'mangrove', 'azalea', 'crimson', 'warped',
  'palm', 'willow', 'pine', 'poplar', 'dead', 'bush',
] as const;
export type TreeKind = (typeof TREE_KINDS)[number];
export const TREE_SHAPES = ['round', 'oval', 'cone', 'layered', 'umbrella', 'palm', 'weeping', 'none'] as const;
export type TreeShape = (typeof TREE_SHAPES)[number];
/** A number, or [min, max] to pick one per copy. */
export type Range = number | [number, number];
/** A tree: kind sets defaults, the other fields shape it. Scattered copies each grow differently. */
export type TreePart = PartBase & {
  type: 'tree';
  pos?: Vec3;
  /** Several kinds mix them across copies. */
  kind?: TreeKind | TreeKind[];
  shape?: TreeShape;
  height?: Range;
  /** Crown radius. */
  width?: Range;
  trunk?: number;
  lean?: number;
  branches?: number;
  roots?: boolean;
  density?: number;
  log?: Block;
  leaves?: Block;
  hanging?: Block;
};
export type BlockPart = PartBase & { type: 'block'; pos?: Vec3 };
export type BuildingPart = PartBase & BuildingSpec & { type: 'building'; pos?: Vec3 };
export type GroupPart = PartBase & { type: 'group'; pos?: Vec3; rotate?: number; parts: Part[] };

export type Part =
  | BoxPart | EllipsoidPart | CylinderPart | TorusPart | TubePart | BlobPart | SheetPart
  | PixelsPart | VoxelsPart | TextPart | TerrainPart | TreePart | BlockPart | BuildingPart | GroupPart;
export type PartType = Part['type'];

export type BuildSpec = {
  name?: string;
  seed?: number;
  /** Named blocks, used anywhere as "$name". */
  materials?: Record<string, Block>;
  parts: Part[];
};

/** Fields each part type needs; solid shapes also need a block (unless carving). */
const REQUIRED: Record<PartType, string[]> = {
  box: ['from', 'to'],
  ellipsoid: ['center', 'radius'],
  cylinder: ['base', 'radius', 'height'],
  torus: ['center', 'radius', 'thickness'],
  tube: ['points', 'radius'],
  blob: ['balls'],
  sheet: ['points'],
  pixels: ['rows', 'legend'],
  voxels: ['layers', 'legend'],
  text: ['text'],
  terrain: ['size'],
  tree: [],
  block: ['block'],
  building: ['volumes'],
  group: ['parts'],
};
export const PART_TYPES = Object.keys(REQUIRED) as PartType[];
const NEEDS_BLOCK: PartType[] = ['box', 'ellipsoid', 'cylinder', 'torus', 'tube', 'blob', 'sheet', 'text'];

export const LIMITS = { size: 64, floors: 12, floorHeight: 8, volumes: 24, overhang: 3, pitch: 3, extent: 256, parts: 200, copies: 256 };

export const SHAPES: ShapeType[] = ['rect', 'L', 'octagon', 'circle'];
export const ROOFS: RoofType[] = ['gable', 'hip', 'pyramid', 'gambrel', 'lean_to', 'flat', 'cone', 'dome'];
export const WINDOWS: WindowType[] = ['single', 'double', 'tall', 'wide', 'arched', 'slit', 'none'];

/** Older specs were a single building; they become one building part. */
export function normalizeSpec(spec: BuildSpec): BuildSpec {
  const s = spec as BuildSpec & BuildingSpec & { style?: string };
  if (!s || typeof s !== 'object' || s.parts || !Array.isArray(s.volumes)) return spec;
  const { name, seed, ...building } = s;
  return { name, seed, parts: [{ type: 'building', ...building }] };
}

const isNum = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
const isVec3 = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => isNum(n) && Math.abs(n) <= 1024);

/**
 * Check a spec and return readable problems (empty when valid). Kept short and
 * specific so an LLM can repair its own output from one line.
 */
export function validateSpec(input: unknown): string[] {
  const errors: string[] = [];
  const spec = normalizeSpec(input as BuildSpec);
  if (!spec || typeof spec !== 'object') return ['Spec must be an object'];
  if (!Array.isArray(spec.parts) || !spec.parts.length) return ['"parts" must be a non-empty array'];
  const materials = spec.materials ?? {};
  for (const [name, block] of Object.entries(materials)) checkBlock(block, `materials.${name}`, {}, errors);
  let count = 0;
  const checkParts = (parts: Part[], path: string) => {
    parts.forEach((part, i) => {
      const at = `${path}[${i}]`;
      if (++count > LIMITS.parts) return;
      if (!part || typeof part !== 'object' || !PART_TYPES.includes(part.type)) {
        errors.push(`${at}.type must be one of ${PART_TYPES.join(', ')}`);
        return;
      }
      const p = part as Record<string, unknown>;
      for (const field of REQUIRED[part.type]) if (p[field] === undefined) errors.push(`${at} (${part.type}) needs "${field}"`);
      if (NEEDS_BLOCK.includes(part.type) && !part.block && !part.gradient && part.mode !== 'carve') {
        errors.push(`${at} (${part.type}) needs "block"`);
      }
      for (const field of ['from', 'to', 'center', 'base', 'pos'] as const) {
        if (p[field] !== undefined && !isVec3(p[field])) {
          errors.push(`${at}.${field} must be [x, y, z]`);
        }
      }
      for (const field of ['block', 'top'] as const) if (part[field] !== undefined) checkBlock(part[field]!, `${at}.${field}`, materials, errors);
      part.gradient?.forEach((b, j) => checkBlock(b, `${at}.gradient[${j}]`, materials, errors));
      if (part.pattern !== undefined) {
        const pt = typeof part.pattern === 'string' ? { type: part.pattern } : part.pattern;
        if (!pt || !PATTERNS.includes(pt.type)) errors.push(`${at}.pattern must be one of ${PATTERNS.join(', ')} or {type, size, axis}`);
        else if ('size' in pt && pt.size !== undefined && !(isNum(pt.size) && pt.size >= 1 && pt.size <= 64)) errors.push(`${at}.pattern.size must be 1-64`);
        else if ('axis' in pt && pt.axis !== undefined && !['x', 'y', 'z'].includes(pt.axis)) errors.push(`${at}.pattern.axis must be x, y or z`);
      }
      checkShape(part, at, materials, errors);
      checkCopies(part, at, errors);
      if (part.type === 'group' && Array.isArray(part.parts)) checkParts(part.parts, `${at}.parts`);
      if (part.type === 'building' && Array.isArray(part.volumes)) errors.push(...validateBuilding(part, at));
    });
  };
  checkParts(spec.parts, 'parts');
  if (count > LIMITS.parts) errors.push(`At most ${LIMITS.parts} parts`);
  return errors;
}

function checkShape(part: Part, at: string, materials: Record<string, Block>, errors: string[]) {
  const positive = (n: unknown, field: string, max = LIMITS.extent) => {
    if (n !== undefined && !(isNum(n) && (n as number) >= 0 && (n as number) <= max)) errors.push(`${at}.${field} must be a number 0-${max}`);
  };
  switch (part.type) {
    case 'ellipsoid':
      if (Array.isArray(part.radius) ? !isVec3(part.radius) : !isNum(part.radius)) errors.push(`${at}.radius must be a number or [rx, ry, rz]`);
      break;
    case 'cylinder':
      positive(part.radius, 'radius');
      positive(part.radiusTop, 'radiusTop');
      positive(part.height, 'height');
      break;
    case 'torus':
      positive(part.radius, 'radius');
      positive(part.thickness, 'thickness');
      break;
    case 'tube':
    case 'sheet':
      if (!Array.isArray(part.points) || part.points.length < (part.type === 'tube' ? 2 : 3) || !part.points.every(isVec3)) {
        errors.push(`${at}.points must be at least ${part.type === 'tube' ? 2 : 3} [x, y, z] points`);
      } else if (part.type === 'tube' && Array.isArray(part.radius) && part.radius.length !== part.points.length) {
        errors.push(`${at}.radius must be a number or one radius per point`);
      }
      break;
    case 'blob':
      if (!Array.isArray(part.balls) || !part.balls.length || part.balls.some((b) => !Array.isArray(b) || b.length !== 4 || !b.every(isNum))) {
        errors.push(`${at}.balls must be [[x, y, z, radius], ...]`);
      }
      break;
    case 'pixels':
    case 'voxels': {
      const rows = part.type === 'pixels' ? part.rows : Array.isArray(part.layers) ? part.layers.flat() : undefined;
      if (!Array.isArray(rows) || !rows.length || rows.some((r) => typeof r !== 'string')) {
        errors.push(`${at}.${part.type === 'pixels' ? 'rows must be strings' : 'layers must be arrays of row strings'}`);
        break;
      }
      const legend = part.legend ?? {};
      for (const [char, block] of Object.entries(legend)) checkBlock(block, `${at}.legend.${char}`, materials, errors);
      const unknown = new Set([...rows.join('')].filter((c) => c !== '.' && c !== ' ' && !(c in legend)));
      if (unknown.size) errors.push(`${at}: characters missing from legend: ${[...unknown].join(' ')}`);
      break;
    }
    case 'terrain':
      if (!Array.isArray(part.size) || part.size.length !== 2 || !part.size.every((n) => isNum(n) && n >= 1 && n <= LIMITS.extent)) {
        errors.push(`${at}.size must be [x, z] up to ${LIMITS.extent}`);
      }
      positive(part.height, 'height', 128);
      positive(part.depth, 'depth', 128);
      break;
    case 'tree': {
      const kinds = part.kind === undefined ? [] : Array.isArray(part.kind) ? part.kind : [part.kind];
      if (kinds.some((k) => !TREE_KINDS.includes(k))) errors.push(`${at}.kind must be one of ${TREE_KINDS.join(', ')} (or a list of them)`);
      if (part.shape && !TREE_SHAPES.includes(part.shape)) errors.push(`${at}.shape must be one of ${TREE_SHAPES.join(', ')}`);
      const range = (r: unknown, field: string, min: number, max: number) => {
        const ok = (n: unknown) => isNum(n) && (n as number) >= min && (n as number) <= max;
        if (r !== undefined && !(Array.isArray(r) ? r.length === 2 && r.every(ok) : ok(r))) errors.push(`${at}.${field} must be ${min}-${max} or [min, max]`);
      };
      range(part.height, 'height', 1, 48);
      range(part.width, 'width', 0, 16);
      range(part.trunk, 'trunk', 1, 3);
      range(part.lean, 'lean', 0, 1);
      range(part.branches, 'branches', 0, 8);
      range(part.density, 'density', 0, 1);
      for (const field of ['log', 'leaves', 'hanging'] as const) if (part[field] !== undefined) checkBlock(part[field]!, `${at}.${field}`, materials, errors);
      break;
    }
    case 'text':
      if (typeof part.text !== 'string' || part.text.length > 200) errors.push(`${at}.text must be a string up to 200 characters`);
      break;
    case 'group':
      if (part.rotate !== undefined && part.rotate % 90) errors.push(`${at}.rotate must be 0, 90, 180 or 270`);
      if (!Array.isArray(part.parts)) errors.push(`${at}.parts must be an array`);
      break;
  }
}

function checkCopies(part: Part, at: string, errors: string[]) {
  if (part.snap && !['ground', 'surface'].includes(part.snap)) errors.push(`${at}.snap must be ground or surface`);
  if (part.mirror && !['x', 'z', 'xz'].includes(part.mirror)) errors.push(`${at}.mirror must be x, z or xz`);
  if (part.repeat) {
    const r = part.repeat;
    if (!Number.isInteger(r.count) || r.count < 1 || r.count > LIMITS.copies) errors.push(`${at}.repeat.count must be 1-${LIMITS.copies}`);
    if (r.step !== undefined && !isVec3(r.step)) errors.push(`${at}.repeat.step must be [dx, dy, dz]`);
    if (r.rotate !== undefined && r.rotate % 90) errors.push(`${at}.repeat.rotate must be a multiple of 90`);
  }
  if (part.scatter) {
    const s = part.scatter;
    if (!Number.isInteger(s.count) || s.count < 1 || s.count > LIMITS.copies) errors.push(`${at}.scatter.count must be 1-${LIMITS.copies}`);
    if (!isNum(s.radius) || s.radius < 1 || s.radius > LIMITS.extent) errors.push(`${at}.scatter.radius must be 1-${LIMITS.extent}`);
  }
}

/** Valid block syntax, known block ids, defined aliases. */
function checkBlock(block: Block, at: string, materials: Record<string, Block>, errors: string[]) {
  const names = typeof block === 'string' ? [block] : Array.isArray(block) ? block.map((entry) => (Array.isArray(entry) ? entry[0] : entry)) : [];
  if (!names.length || (Array.isArray(block) && block.some((e) => !Array.isArray(e) || !isNum(e[1])))) {
    errors.push(`${at} must be a block id, "#rrggbb", [["block", weight], ...] or "$alias"`);
    return;
  }
  for (const name of names) {
    if (typeof name !== 'string') errors.push(`${at} must be a block id`);
    else if (name.startsWith('$')) {
      if (!(name.slice(1) in materials)) errors.push(`${at}: no material "${name.slice(1)}"`);
    } else if (isColorBlock(name)) {
      if (!nearestBlock(name)) errors.push(`${at}: no block in the family of "${name}" (try wool, concrete, terracotta, planks, wood, stone, bricks)`);
    } else {
      const id = name.replace(/^minecraft:/, '').replace(/\[.*\]$/, '');
      if (!BLOCK_NAMES.has(id)) errors.push(`${at}: "${id}" is not a Minecraft block`);
    }
  }
}

/** A building part's own rules (prefixed with its path). */
export function validateBuilding(s: BuildingSpec, path = ''): string[] {
  const errors: string[] = [];
  const p = path ? `${path}.` : '';
  if (!Array.isArray(s.volumes) || !s.volumes.length) return [`${p}volumes must be a non-empty array`];
  if (s.volumes.length > LIMITS.volumes) errors.push(`${p}volumes: at most ${LIMITS.volumes}`);
  const ids = new Set<string>();
  s.volumes.forEach((v, i) => {
    const at = `${p}volumes[${i}]`;
    if (!v || typeof v.id !== 'string' || !v.id) {
      errors.push(`${at}.id is required`);
      return;
    }
    if (ids.has(v.id)) errors.push(`${at}: duplicate id "${v.id}"`);
    if (!Array.isArray(v.size) || v.size.length !== 2 || v.size.some((n) => !Number.isInteger(n) || n < 3 || n > LIMITS.size)) {
      errors.push(`${at}.size must be [x, z] integers between 3 and ${LIMITS.size}`);
    }
    if (v.shape && !SHAPES.includes(v.shape)) errors.push(`${at}.shape must be one of ${SHAPES.join(', ')}`);
    if (v.floors !== undefined && !(Number.isInteger(v.floors) && v.floors >= 1 && v.floors <= LIMITS.floors)) {
      errors.push(`${at}.floors must be 1-${LIMITS.floors}`);
    }
    if (v.floorHeight !== undefined && !(Number.isInteger(v.floorHeight) && v.floorHeight >= 3 && v.floorHeight <= LIMITS.floorHeight)) {
      errors.push(`${at}.floorHeight must be 3-${LIMITS.floorHeight}`);
    }
    if (v.roof?.type && !ROOFS.includes(v.roof.type)) errors.push(`${at}.roof.type must be one of ${ROOFS.join(', ')}`);
    if (v.roof?.pitch !== undefined && !(v.roof.pitch > 0 && v.roof.pitch <= LIMITS.pitch)) {
      errors.push(`${at}.roof.pitch must be between 0 and ${LIMITS.pitch}`);
    }
    if (v.at) {
      const [ref] = v.at.split('.');
      if (!ids.has(ref)) errors.push(`${at}.at must reference an earlier volume id (got "${ref}")`);
    }
    ids.add(v.id);
  });
  if (s.interior && !['furnished', 'basic', 'none'].includes(s.interior)) errors.push(`${p}interior must be furnished, basic or none`);
  for (const [id, rooms] of Object.entries(s.rooms ?? {})) {
    if (!ids.has(id)) errors.push(`${p}rooms.${id}: no volume with that id`);
    if (!Array.isArray(rooms) || rooms.some((r) => !ROOM_TYPES.includes(r))) errors.push(`${p}rooms.${id} must be an array of ${ROOM_TYPES.join(', ')}`);
  }
  for (const [key, facade] of Object.entries(s.facades ?? {})) {
    if (facade?.window && !WINDOWS.includes(facade.window)) {
      errors.push(`${p}facades.${key}.window must be one of ${WINDOWS.join(', ')}`);
    }
  }
  return errors;
}

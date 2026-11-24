/**
 * Recordings for assistants: a recording is far too large to read whole (one
 * minute is ~1000 motion frames), so read_recording returns what an assistant
 * needs to turn it into a plugin that generalises: what was done to which
 * kinds of blocks, entities and menus, how the targets were grouped and
 * picked, and what the world and inventory looked like before and after. The
 * timeline and the raw steps are paged so a long recording never floods the
 * context.
 */
import fs from 'fs';
import path from 'path';
import type {
  AutomationDocument,
  AutomationPathPoint,
  AutomationStep,
  AutomationTake,
  AutomationVec3,
} from '../../../../common/automation';
import { readRecording, takeStepsFile, type Step } from '../../workers/brain/recorder';

type BlockStep = Extract<AutomationStep, { kind: 'breakBlock' | 'useBlock' }>;
type Counts = Record<string, number>;

const short = (name = '') => name.replace(/^minecraft:/, '');
const round1 = (value: number) => Math.round(value * 10) / 10;
const sec = (ms: number) => round1(ms / 1000);
const xyz = ({ x, y, z }: AutomationVec3) => [Math.floor(x), Math.floor(y), Math.floor(z)] as const;
const key = (p: AutomationVec3) => xyz(p).join(',');
const distance = (a: AutomationVec3, b: AutomationVec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (counts: Counts, name: string, n = 1) => {
  counts[name] = (counts[name] ?? 0) + n;
};
/** most first, e.g. { oak_log: 74, oak_leaves: 24 } */
const sorted = (counts: Counts, limit = 20): Counts =>
  Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, limit));
/** "log" for oak_log: blocks of one family are alternatives a plugin may want to include */
const family = (name: string) => (name.includes('_') ? name.slice(name.lastIndexOf('_') + 1) : name);

/** the mob's type, and its name when it has a custom one */
const entityName = (entity: { type: string; name?: string }) => {
  const type = short(entity.type);
  return entity.name && entity.name.toLowerCase() !== type.replace(/_/g, ' ') ? `${type} "${entity.name}"` : type;
};
const blockName = (step: BlockStep) => short(step.blockBefore) || 'unknown';
const windowName = (step: { window?: { title?: string; type?: string; inventory?: boolean } }) =>
  step.window?.inventory ? 'inventory' : step.window?.title || short(step.window?.type) || 'window';

// ---------------------------------------------------------------------------
// Groups: blocks the player worked on that touch each other (a tree, an ore vein, a crop row)
// ---------------------------------------------------------------------------

interface Group {
  id: number;
  verb: 'break' | 'use';
  blocks: Counts;
  positions: AutomationVec3[];
  firstMs: number;
  lastMs: number;
}

/** indices of positions that touch each other (also diagonally), one array per cluster */
function clusters(points: (readonly [number, number, number])[]): number[][] {
  const parent = points.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const at = new Map<string, number>();
  points.forEach(([x, y, z], i) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const j = at.get(`${x + dx},${y + dy},${z + dz}`);
          if (j !== undefined) parent[find(j)] = find(i);
        }
    at.set(`${x},${y},${z}`, i);
  });
  const byRoot = new Map<number, number[]>();
  points.forEach((_, i) => byRoot.set(find(i), [...(byRoot.get(find(i)) ?? []), i]));
  return [...byRoot.values()];
}

function groupBlocks(steps: BlockStep[]): { groups: Group[]; groupOf: Map<BlockStep, Group> } {
  const groups: Group[] = [];
  const groupOf = new Map<BlockStep, Group>();
  for (const kind of ['breakBlock', 'useBlock'] as const) {
    const ofKind = steps.filter((step) => step.kind === kind);
    for (const members of clusters(ofKind.map((step) => xyz(step.position.absolute)))) {
      const group: Group = { id: 0, verb: kind === 'breakBlock' ? 'break' : 'use', blocks: {}, positions: [], firstMs: Infinity, lastMs: 0 };
      for (const i of members) {
        const step = ofKind[i];
        add(group.blocks, blockName(step));
        group.positions.push(step.position.absolute);
        group.firstMs = Math.min(group.firstMs, step.atMs);
        group.lastMs = Math.max(group.lastMs, step.atMs);
        groupOf.set(step, group);
      }
      groups.push(group);
    }
  }
  groups.sort((a, b) => a.firstMs - b.firstMs).forEach((group, i) => (group.id = i + 1));
  return { groups, groupOf };
}

function bounds(positions: AutomationVec3[]) {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of positions)
    xyz(p).forEach((v, i) => {
      min[i] = Math.min(min[i], v);
      max[i] = Math.max(max[i], v);
    });
  return { min, max, size: max.map((v, i) => v - min[i] + 1) };
}

function shape(positions: AutomationVec3[]): string {
  if (positions.length === 1) return 'single block';
  const [w, h, d] = bounds(positions).size;
  if (w === 1 && d === 1) return `vertical column, ${h} high`;
  if (h === 1) return `flat, ${w}x${d}`;
  return `${w}x${h}x${d} (w x h x d)`;
}

const describeGroup = (group: Group, standsOn?: string) => {
  const { min, max } = bounds(group.positions);
  return {
    group: group.id,
    [group.verb === 'break' ? 'broke' : 'used']: sorted(group.blocks),
    shape: shape(group.positions),
    from: min,
    to: max,
    ...(standsOn ? { standsOn } : {}),
    atSec: sec(group.firstMs),
  };
};

// ---------------------------------------------------------------------------
// The take: snapshots of the world and inventory, recorded beside the steps
// ---------------------------------------------------------------------------

interface WorldView {
  o: [number, number, number];
  r: number;
  h: number;
  /** palette index per block, in y, z, x order */
  cells: number[];
}

interface TakeInfo {
  palette: string[];
  first?: WorldView;
  last?: WorldView;
  itemsStart?: Counts;
  itemsEnd?: Counts;
  held: Counts;
  entitiesSeen: Counts;
  lowestHealth: number;
  lowestFood: number;
}

function view(far: { o: [number, number, number]; r: number; h: number; runs: number[] }): WorldView {
  const cells: number[] = [];
  for (let k = 0; k < far.runs.length; k += 2) for (let n = far.runs[k + 1]; n > 0; n--) cells.push(far.runs[k]);
  return { o: far.o, r: far.r, h: far.h, cells };
}

function cellAt(world: WorldView, x: number, y: number, z: number): number | undefined {
  const [dx, dy, dz] = [x - world.o[0], y - world.o[1], z - world.o[2]];
  if (Math.abs(dx) > world.r || Math.abs(dz) > world.r || Math.abs(dy) > world.h) return undefined;
  const side = 2 * world.r + 1;
  return world.cells[((dy + world.h) * side + (dz + world.r)) * side + (dx + world.r)];
}

function takeInfo(steps: Step[], palette: string[]): TakeInfo {
  const info: TakeInfo = { palette, held: {}, entitiesSeen: {}, lowestHealth: 20, lowestFood: 20 };
  const views = steps.filter((step) => step.s.far);
  if (views.length) info.first = view(views[0].s.far!);
  if (views.length > 1) info.last = view(views[views.length - 1].s.far!);
  info.itemsStart = steps[0]?.s.self.items;
  info.itemsEnd = steps[steps.length - 1]?.s.self.items;
  const seen = new Set<number>();
  for (const { s } of steps) {
    add(info.held, s.self.held || 'empty hand');
    info.lowestHealth = Math.min(info.lowestHealth, s.self.health);
    info.lowestFood = Math.min(info.lowestFood, s.self.food);
    for (const entity of s.entities)
      if (!seen.has(entity.id) && entity.type !== 'item' && entity.type !== 'experience_orb') {
        seen.add(entity.id);
        add(info.entitiesSeen, entity.type);
      }
  }
  return info;
}

/**
 * Counts of these blocks in the area both world views cover, before and after,
 * and the groups of the worked-on kinds that were left alone: how far away the
 * player stopped tells a plugin its search radius.
 */
function worldChange(info: TakeInfo, related: Set<string>, targets: Set<string>, worked: AutomationVec3[], start: AutomationVec3) {
  const { first, last, palette } = info;
  if (!first) return undefined;
  const done = new Set(worked.map(key));
  const furthestDone = Math.max(...worked.map((p) => distance(start, p)));
  const before: Counts = {};
  const after: Counts = {};
  const left: [number, number, number][] = [];
  const side = 2 * first.r + 1;
  first.cells.forEach((index, i) => {
    const name = palette[index];
    if (!related.has(name)) return;
    const x = first.o[0] + (i % side) - first.r;
    const z = first.o[2] + (Math.floor(i / side) % side) - first.r;
    const y = first.o[1] + Math.floor(i / side / side) - first.h;
    const later = last ? cellAt(last, x, y, z) : index;
    if (later === undefined) return;
    add(before, name);
    if (palette[later] !== name) return;
    add(after, name);
    if (targets.has(name) && !done.has(`${x},${y},${z}`)) left.push([x, y, z]);
  });
  const untouched = clusters(left)
    .map((members) => Math.min(...members.map((i) => distance(start, { x: left[i][0], y: left[i][1], z: left[i][2] }))))
    .sort((a, b) => a - b);
  return {
    area: `${side}x${2 * first.h + 1}x${side} blocks around the start`,
    before: sorted(before),
    after: sorted(after),
    ...(untouched.length
      ? { leftAlone: { blocks: [...targets], groups: untouched.length, nearestFromStart: round1(untouched[0]), furthestDoneFromStart: round1(furthestDone) } }
      : {}),
  };
}

function inventoryChange(start: Counts = {}, end: Counts = {}) {
  const gained: Counts = {};
  const lost: Counts = {};
  for (const name of new Set([...Object.keys(start), ...Object.keys(end)])) {
    const delta = (end[name] ?? 0) - (start[name] ?? 0);
    if (delta > 0) gained[name] = delta;
    if (delta < 0) lost[name] = -delta;
  }
  return { gained: sorted(gained), lost: sorted(lost) };
}

// ---------------------------------------------------------------------------
// Phases: the timeline in a few lines, one per group, menu, fight or chat
// ---------------------------------------------------------------------------

interface Phase {
  fromSec: number;
  toSec: number;
  walkedFirst?: number;
  did: string;
  also?: string[];
  /** what was done to which kind of target, without where: equal for each repeat of a loop */
  kind?: string;
}

function phases(document: AutomationDocument, groupOf: Map<BlockStep, Group>): Phase[] {
  const out: Phase[] = [];
  let current: { key: string; phase: Phase; counts: Counts; clicks: string[] } | null = null;
  let walked = 0;
  let last: AutomationVec3 | null = null;
  const flush = () => {
    if (!current) return;
    const { phase, counts, clicks } = current;
    phase.kind ??= `${current.key.replace(/:\d+$/, '')}:${Object.keys(sorted(counts, 1)).join('')}`;
    if (counts.hits) phase.did += counts.hits > 1 ? ` (${counts.hits} times)` : '';
    else if (clicks.length) phase.did += `: ${clicks.slice(0, 12).join(', ')}${clicks.length > 12 ? ` (+${clicks.length - 12} more)` : ''}`;
    else if (Object.keys(counts).length)
      phase.did += ` ${Object.entries(sorted(counts)).map(([name, n]) => `${name} x${n}`).join(', ')}`;
    out.push(phase);
    current = null;
  };
  const start = (key: string, did: string, atMs: number, kind?: string) => {
    if (current?.key === key) {
      current.phase.toSec = sec(atMs);
      return current;
    }
    flush();
    current = {
      key,
      phase: { fromSec: sec(atMs), toSec: sec(atMs), ...(walked >= 1 ? { walkedFirst: round1(walked) } : {}), did, kind },
      counts: {},
      clicks: [],
    };
    walked = 0;
    return current;
  };
  const minor = (text: string) => {
    if (!current) return;
    current.phase.also ??= [];
    if (!current.phase.also.includes(text)) current.phase.also.push(text);
  };

  for (const step of document.steps) {
    if (!step.enabled) continue;
    switch (step.kind) {
      case 'movePath':
        for (const point of step.points) {
          if (last) walked += distance(last, point.absolute);
          last = point.absolute;
        }
        break;
      case 'breakBlock':
      case 'useBlock': {
        const group = groupOf.get(step)!;
        const verb = step.kind === 'breakBlock' ? 'broke' : 'right-clicked';
        add(start(`${step.kind}:${group.id}`, `${verb} group ${group.id}:`, step.atMs).counts, blockName(step));
        break;
      }
      case 'attackEntity':
      case 'useEntity': {
        // one phase per mob, like one per group of blocks
        const verb = step.kind === 'attackEntity' ? 'attacked' : 'right-clicked';
        const type = short(step.entity.type);
        const target = entityName(step.entity);
        const phase = start(`${step.kind}:${step.entity.uuid ?? step.entity.sourceRuntimeId ?? target}`, `${verb} ${target}`, step.atMs, `${step.kind}:${type}`);
        add(phase.counts, 'hits');
        break;
      }
      case 'windowClick': {
        const name = windowName(step);
        const item = step.itemBefore?.name || short(step.itemBefore?.itemId) || 'empty slot';
        const click = `${item} (slot ${step.slot}${step.actionType && step.actionType !== 'pickup' ? `, ${step.actionType}` : ''}${step.button ? `, button ${step.button}` : ''})`;
        start(`window:${name}`, `clicked in "${name}"`, step.atMs).clicks.push(click);
        break;
      }
      case 'closeWindow':
        minor('closed the menu');
        break;
      case 'openInventory':
        start('window:inventory', 'opened the inventory', step.atMs);
        break;
      case 'chat':
        flush();
        start(`chat:${step.atMs}`, `typed "${step.message}"`, step.atMs).phase.kind = `chat:${step.message.replace(/\d+/g, '#')}`;
        flush();
        break;
      case 'hotbar':
        minor(`hotbar slot ${step.slot + 1}`);
        break;
      case 'screenAction':
        start(`screen:${step.action}`, `${step.action} screen action ${JSON.stringify(step.data).slice(0, 120)}`, step.atMs);
        break;
      default:
        minor(step.kind);
    }
  }
  flush();
  if (walked >= 1) out.push({ fromSec: sec(document.durationMs), toSec: sec(document.durationMs), did: `walked ${round1(walked)} blocks at the end` });
  return out;
}

/** the shortest cycle of kinds the list keeps repeating */
function cycle(kinds: string[]) {
  for (let period = 1; period <= Math.min(8, kinds.length / 2); period++) {
    let same = 0;
    for (let i = period; i < kinds.length; i++) if (kinds[i] === kinds[i - period]) same++;
    if (same >= (kinds.length - period) * 0.8) return { cycle: kinds.slice(0, period), times: kinds.filter((kind) => kind === kinds[0]).length };
  }
  return undefined;
}

/**
 * What the timeline keeps repeating: the same steps on the same kinds of
 * targets, else the same steps on varying kinds (a skeleton, then a witch).
 */
function repeats(list: Phase[]) {
  const kinds = list.map((phase) => phase.kind ?? phase.did);
  const exact = cycle(kinds);
  const loose = exact ? undefined : cycle(kinds.map((kind) => kind.split(':')[0]));
  const found = exact ?? loose;
  if (!found) return undefined;
  const targets = (action: string) => [...new Set(kinds.filter((kind) => kind.startsWith(`${action}:`)).map((kind) => kind.slice(action.length + 1)))].slice(0, 8);
  return {
    cycle: found.cycle.map((kind) => (exact ? kind.replace(/:$/, '').replace(':', ' ') : `${kind} (${targets(kind).join(', ')})`)),
    times: found.times,
    note: 'The same steps were done again and again on new targets: a plugin should loop them until nothing is left or a limit is reached.',
  };
}

// ---------------------------------------------------------------------------
// The summary
// ---------------------------------------------------------------------------

function movement(document: AutomationDocument) {
  const points = document.steps.flatMap((step) => (step.kind === 'movePath' ? step.points : []));
  if (!points.length) return undefined;
  let walked = 0;
  let furthest = 0;
  const flags = { sprint: 0, jump: 0, sneak: 0 };
  points.forEach((point, i) => {
    if (i) walked += distance(points[i - 1].absolute, point.absolute);
    furthest = Math.max(furthest, distance(points[0].absolute, point.absolute));
    for (const flag of ['sprint', 'jump', 'sneak'] as const) if (point[flag]) flags[flag]++;
  });
  const { min, max } = bounds(points.map((point) => point.absolute));
  return {
    walkedBlocks: round1(walked),
    furthestFromStart: round1(furthest),
    area: { from: min, to: max },
    ...Object.fromEntries(
      Object.entries(flags)
        .map(([flag, n]) => [`${flag}Share`, round1(n / points.length)] as const)
        .filter(([, share]) => share > 0),
    ),
  };
}

/** where the player stood (eyes) for each block interaction, from the motion frames */
function reach(document: AutomationDocument, blocks: BlockStep[]) {
  const frames: AutomationPathPoint[] = document.steps.flatMap((step) => (step.kind === 'movePath' ? step.points : []));
  if (!frames.length || !blocks.length) return undefined;
  let i = 0;
  const distances = blocks.map((step) => {
    while (i + 1 < frames.length && frames[i + 1].atMs <= step.atMs) i++;
    const eye = { ...frames[i].absolute, y: frames[i].absolute.y + 1.62 };
    const [x, y, z] = xyz(step.position.absolute);
    return distance(eye, { x: x + 0.5, y: y + 0.5, z: z + 0.5 });
  });
  distances.sort((a, b) => a - b);
  return { typical: round1(distances[Math.floor(distances.length / 2)]), max: round1(distances[distances.length - 1]) };
}

/** how often the next group was the nearest one not yet done, from where the player was */
function pickOrder(document: AutomationDocument, groups: Group[]) {
  if (groups.length < 3) return undefined;
  const frames = document.steps.flatMap((step) => (step.kind === 'movePath' ? step.points : []));
  const at = (ms: number) => {
    let best = frames[0]?.absolute ?? document.origin;
    for (const frame of frames) if (frame.atMs <= ms) best = frame.absolute;
    return best;
  };
  const near = (from: AutomationVec3, group: Group) => Math.min(...group.positions.map((p) => distance(from, p)));
  let nearest = 0;
  for (let k = 1; k < groups.length; k++) {
    const from = at(groups[k].firstMs - 1);
    const chosen = near(from, groups[k]);
    if (groups.slice(k).every((group) => chosen <= near(from, group) + 0.5)) nearest++;
  }
  return `the next group was the nearest remaining one ${nearest} of ${groups.length - 1} times`;
}

export function summarizeRecording(document: AutomationDocument, take: TakeInfo | null, otherTakes: string[]) {
  const steps = document.steps.filter((step) => step.enabled);
  const blocks = steps.filter((step): step is BlockStep => step.kind === 'breakBlock' || step.kind === 'useBlock');
  const { groups, groupOf } = groupBlocks(blocks);
  const kinds: Counts = {};
  const actions: Record<string, Counts> = {};
  const windows: Record<string, Counts> = {};
  const chat: Counts = {};
  const entities = new Set<string>();
  for (const step of steps) {
    add(kinds, step.kind);
    if (step.kind === 'breakBlock' || step.kind === 'useBlock') add((actions[step.kind === 'breakBlock' ? 'broke' : 'rightClickedBlocks'] ??= {}), blockName(step));
    if (step.kind === 'attackEntity' || step.kind === 'useEntity') add((actions[step.kind === 'attackEntity' ? 'attacked' : 'rightClickedEntities'] ??= {}), entityName(step.entity));
    if (step.kind === 'windowClick') add((windows[windowName(step)] ??= {}), step.itemBefore?.name || short(step.itemBefore?.itemId) || 'empty slot');
    if (step.kind === 'attackEntity' || step.kind === 'useEntity') entities.add(String(step.entity.uuid ?? step.entity.sourceRuntimeId ?? entities.size));
    if (step.kind === 'chat') add(chat, step.message);
  }

  const touched = new Set(blocks.map(blockName));
  const blockCounts: Counts = {};
  for (const step of blocks) add(blockCounts, blockName(step));
  /** what the task was about, not what was in the way (leaves around a trunk) */
  const targets = new Set(Object.keys(blockCounts).filter((name) => blockCounts[name] >= blocks.length / 4));
  const families = new Set([...touched].map(family));
  const related = new Set(take ? take.palette.filter((name) => families.has(family(name)) && name !== 'air') : []);
  const standsOn = (group: Group) => {
    if (!take?.first) return undefined;
    const { min } = bounds(group.positions);
    const lowest = group.positions.filter((p) => Math.floor(p.y) === min[1]).map(xyz);
    const below = lowest.map(([x, y, z]) => cellAt(take.first!, x, y - 1, z)).find((index) => index !== undefined && !touched.has(take.palette[index]));
    return below === undefined ? undefined : take.palette[below];
  };

  const MAX_GROUPS = 25;
  return {
    recording: {
      name: document.name,
      durationSec: sec(document.durationMs),
      server: document.source.serverAddress,
      mcVersion: document.source.mcVersion,
      dimension: document.source.dimension,
      start: xyz(document.origin),
      interrupted: document.interrupted || undefined,
      steps: sorted(kinds),
      ...(otherTakes.length ? { otherTakes } : {}),
    },
    did: { ...actions, ...(Object.keys(windows).length ? { menuClicks: windows } : {}), ...(entities.size ? { differentEntities: entities.size } : {}), ...(Object.keys(chat).length ? { chat: sorted(chat, 30) } : {}) },
    ...(groups.length
      ? {
          groups: {
            note: 'Blocks the player worked on that touch each other (a tree, an ore vein, a crop patch) form one group.',
            count: groups.length,
            reach: reach(document, blocks),
            order: pickOrder(document, groups),
            list: groups.slice(0, MAX_GROUPS).map((group) => describeGroup(group, standsOn(group))),
            ...(groups.length > MAX_GROUPS ? { more: `${groups.length - MAX_GROUPS} more groups; see detail "timeline"` } : {}),
          },
        }
      : {}),
    loop: repeats(phases(document, groupOf)),
    movement: movement(document),
    ...(take
      ? {
          world: related.size ? worldChange(take, related, targets, blocks.map((step) => step.position.absolute), document.origin) : undefined,
          inventory: { start: sorted(take.itemsStart ?? {}, 40), ...inventoryChange(take.itemsStart, take.itemsEnd) },
          heldShare: Object.fromEntries(Object.entries(sorted(take.held, 5)).map(([name, n]) => [name, round1(n / Object.values(take.held).reduce((a, b) => a + b, 0))])),
          entitiesSeen: Object.keys(take.entitiesSeen).length ? sorted(take.entitiesSeen, 15) : undefined,
          lowest: { health: round1(take.lowestHealth), food: take.lowestFood },
        }
      : { world: 'No world snapshots: this recording was made before they were saved, or not with the JNbot Client.' }),
  };
}

// ---------------------------------------------------------------------------
// Raw steps, compacted
// ---------------------------------------------------------------------------

/** a motion step as where it went and which keys were held, instead of every frame */
function compactStep(step: AutomationStep) {
  const { id: _id, enabled: _enabled, ...rest } = step;
  if (step.kind === 'movePath') {
    const keys = new Set<string>();
    for (const point of step.points)
      for (const name of ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'] as const) if (point[name]) keys.add(name);
    const first = step.points[0];
    const last = step.points[step.points.length - 1];
    return {
      atMs: step.atMs,
      kind: 'move',
      from: [round1(first.absolute.x), round1(first.absolute.y), round1(first.absolute.z)],
      to: [round1(last.absolute.x), round1(last.absolute.y), round1(last.absolute.z)],
      ms: last.atMs - first.atMs,
      keys: [...keys],
      look: { yaw: round1(((last.yaw % 360) + 360) % 360) % 360, pitch: round1(last.pitch) },
    };
  }
  if ('position' in rest) return { ...rest, position: xyz(rest.position.absolute) };
  if ('entity' in rest) {
    const { position, sourceRuntimeId: _runtime, ...entity } = rest.entity;
    return { ...rest, entity: { ...entity, ...(position ? { at: xyz(position.absolute) } : {}) } };
  }
  return rest;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface ReadRecordingArgs {
  pluginId: string;
  detail?: 'summary' | 'timeline' | 'steps';
  take?: string;
  fromSec?: number;
  toSec?: number;
  offset?: number;
  limit?: number;
}

export default class McpRecordings {
  /** world snapshots are big; keep what was read from each take until it changes */
  private readonly takes = new Map<string, { mtimeMs: number; info: TakeInfo | null }>();

  constructor(
    private readonly get: (pluginId: string) => Promise<AutomationDocument>,
    private readonly takesDir: (pluginId: string) => string,
  ) {}

  async read(args: ReadRecordingArgs) {
    const stored = await this.get(args.pluginId);
    const dir = this.takesDir(args.pluginId);
    const takeFiles = fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => /\.ndjson(\.gz)?$/.test(file)) : [];
    const takeName = args.take ?? stored.replayTake;
    const document = args.take ? { ...stored, ...this.takeSteps(dir, args.take) } : stored;
    const detail = args.detail ?? 'summary';

    if (detail === 'summary') {
      const take = takeName && takeFiles.includes(takeName) ? this.takeInfo(path.join(dir, takeName)) : null;
      const otherTakes = takeFiles.filter((file) => file !== takeName && fs.existsSync(path.join(dir, takeStepsFile(file))));
      return {
        ...summarizeRecording(document, take, otherTakes),
        next: 'For the order of events read detail "timeline"; for exact steps of one moment read detail "steps" with fromSec/toSec. Other takes are more examples of the same task: read one with take to see what stays the same.',
      };
    }

    const from = (args.fromSec ?? 0) * 1000;
    const to = args.toSec === undefined ? Infinity : args.toSec * 1000;
    const offset = args.offset ?? 0;
    if (detail === 'timeline') {
      const blocks = document.steps.filter((step): step is BlockStep => step.enabled && (step.kind === 'breakBlock' || step.kind === 'useBlock'));
      const all = phases(document, groupBlocks(blocks).groupOf).filter((phase) => phase.toSec * 1000 >= from && phase.fromSec * 1000 <= to);
      const limit = args.limit ?? 60;
      const page = all.slice(offset, offset + limit).map(({ kind: _kind, ...phase }) => phase);
      return { total: all.length, offset, phases: page, ...(offset + limit < all.length ? { nextOffset: offset + limit } : {}) };
    }

    const all = document.steps.filter((step) => step.enabled && step.atMs >= from && step.atMs <= to);
    const limit = args.limit ?? 40;
    return {
      total: all.length,
      offset,
      origin: xyz(document.origin),
      steps: all.slice(offset, offset + limit).map(compactStep),
      ...(offset + limit < all.length ? { nextOffset: offset + limit } : {}),
    };
  }

  private takeSteps(dir: string, take: string): Partial<AutomationTake> {
    const file = path.join(dir, takeStepsFile(path.basename(take)));
    if (!fs.existsSync(file)) throw new Error(`Take not found or has no steps: ${take}`);
    return JSON.parse(fs.readFileSync(file, 'utf8')) as AutomationTake;
  }

  private takeInfo(file: string): TakeInfo | null {
    const { mtimeMs } = fs.statSync(file);
    const cached = this.takes.get(file);
    if (cached?.mtimeMs === mtimeMs) return cached.info;
    let info: TakeInfo | null = null;
    try {
      const { palette, steps } = readRecording(file);
      info = steps.length ? takeInfo(steps, palette.map((block) => block.name)) : null;
    } catch (error) {
      console.error('[MCP] Failed to read recording take:', error);
    }
    this.takes.set(file, { mtimeMs, info });
    return info;
  }
}

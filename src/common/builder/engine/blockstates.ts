/**
 * Neighbor-dependent block states, computed the way Minecraft does on
 * placement: stair corner shapes and pane/fence/wall connections.
 */
import { parseState, stateString, type BlockState } from '../blueprint';
import { connectsAs, isFullCube } from '../materials';
import { DIRS, DIR_LIST, ccw, opposite, unkey, type Dir, type Grid } from './core';

export function solveStates(grid: Grid) {
  const cache = new Map<string, BlockState>();
  const parse = (s: string) => cache.get(s) ?? cache.set(s, parseState(s)).get(s)!;
  const at = (x: number, y: number, z: number) => {
    const s = grid.get(x, y, z);
    return s ? parse(s) : undefined;
  };
  const isStairs = (b?: BlockState): b is BlockState => !!b && b.name.endsWith('_stairs');

  const updates: [number, number, number, string][] = [];
  for (const [k, s] of grid.cells) {
    const b = parse(s);
    const [x, y, z] = unkey(k);

    if (b.name.endsWith('_stairs')) {
      const facing = b.props.facing as Dir;
      const half = b.props.half;
      const step = (d: Dir) => at(x + DIRS[d][0], y, z + DIRS[d][1]);
      const different = (d: Dir) => {
        const n = step(d);
        return !isStairs(n) || n.props.facing !== facing || n.props.half !== half;
      };
      let shape = 'straight';
      const back = step(facing);
      const front = step(opposite(facing));
      if (isStairs(back) && back.props.half === half) {
        const d2 = back.props.facing as Dir;
        if (axis(d2) !== axis(facing) && different(opposite(d2))) shape = d2 === ccw(facing) ? 'outer_left' : 'outer_right';
      }
      if (shape === 'straight' && isStairs(front) && front.props.half === half) {
        const d3 = front.props.facing as Dir;
        if (axis(d3) !== axis(facing) && different(d3)) shape = d3 === ccw(facing) ? 'inner_left' : 'inner_right';
      }
      if (shape !== b.props.shape) updates.push([x, y, z, stateString(b.name, { ...b.props, shape })]);
      continue;
    }

    const kind = connectsAs(b.name);
    if (!kind) continue;
    const props: Record<string, string> = { ...b.props, waterlogged: 'false' };
    const linked = DIR_LIST.filter((d) => {
      const n = at(x + DIRS[d][0], y, z + DIRS[d][1]);
      if (!n) return false;
      const other = connectsAs(n.name);
      return isFullCube(n.name) || other === kind || (kind === 'wall' && other === 'pane');
    });
    for (const d of DIR_LIST) {
      const on = linked.includes(d);
      props[d] = kind === 'wall' ? (on ? 'low' : 'none') : String(on);
    }
    if (kind === 'wall') {
      const straight = linked.length === 2 && opposite(linked[0]) === linked[1];
      props.up = String(!straight || !!at(x, y + 1, z));
    }
    updates.push([x, y, z, stateString(b.name, props)]);
  }
  for (const [x, y, z, s] of updates) grid.set(x, y, z, s);
}

const axis = (d: Dir) => (d === 'east' || d === 'west' ? 'x' : 'z');

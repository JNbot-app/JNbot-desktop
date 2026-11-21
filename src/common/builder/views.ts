/**
 * Text views of a blueprint (plan and elevations), so a model can check
 * shapes, proportions and colors without images. One character per column;
 * each block gets a letter, most common first.
 */
import { isAir, parseState, type Blueprint } from './blueprint';

export type ViewName = 'top' | 'south' | 'north' | 'east' | 'west';

const CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** Letter per block id ("#" for the rarest when there are more than 62). */
export function viewKey(bp: Blueprint): Map<string, string> {
  const chars = new Map<string, string>();
  bp.materials().forEach(([name], i) => chars.set(name, CHARS[i] ?? '#'));
  return chars;
}

/** The view key as {letter: block}, for showing next to views. */
export const keyLegend = (chars: Map<string, string>) =>
  Object.fromEntries([...chars].filter(([, c]) => c !== '#').map(([name, c]) => [c, name]));

const charOf = (chars: Map<string, string>, state: string) => chars.get(parseState(state).name) ?? '#';

/** Plan (top, north up) or an elevation seen from that side (up is up); "." is empty. */
export function renderView(bp: Blueprint, view: ViewName, chars = viewKey(bp)): string {
  const [sx, sy, sz] = bp.size;
  const rows: string[] = [];
  if (view === 'top') {
    for (let z = 0; z < sz; z++) {
      let row = '';
      for (let x = 0; x < sx; x++) {
        let c = '.';
        for (let y = sy - 1; y >= 0; y--) {
          const s = bp.get(x, y, z);
          if (!isAir(s)) {
            c = charOf(chars, s);
            break;
          }
        }
        row += c;
      }
      rows.push(row);
    }
    return rows.join('\n');
  }
  // Columns left→right as the viewer sees them; depth runs away from the viewer.
  const width = view === 'south' || view === 'north' ? sx : sz;
  const depth = view === 'south' || view === 'north' ? sz : sx;
  for (let y = sy - 1; y >= 0; y--) {
    let row = '';
    for (let i = 0; i < width; i++) {
      let c = '.';
      for (let j = 0; j < depth; j++) {
        const [x, z] =
          view === 'south' ? [i, sz - 1 - j]
            : view === 'north' ? [sx - 1 - i, j]
              : view === 'east' ? [sx - 1 - j, sz - 1 - i]
                : [j, i];
        const s = bp.get(x, y, z);
        if (!isAir(s)) {
          c = charOf(chars, s);
          break;
        }
      }
      row += c;
    }
    rows.push(row);
  }
  return rows.join('\n');
}

/** Plan of one layer (north up), for checking floors, interiors and hollow shapes. */
export function renderLayer(bp: Blueprint, y: number, chars = viewKey(bp)): string {
  const rows: string[] = [];
  for (let z = 0; z < bp.size[2]; z++) {
    let row = '';
    for (let x = 0; x < bp.size[0]; x++) {
      const s = bp.get(x, y, z);
      row += isAir(s) ? '.' : charOf(chars, s);
    }
    rows.push(row);
  }
  return rows.join('\n');
}

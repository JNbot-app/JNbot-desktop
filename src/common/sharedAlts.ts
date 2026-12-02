import type { Alt } from '../main/src/types';

export type AltRename = { from: string; to: string };

/**
 * Finds the existing shared identity for an alt while rebuilding shared.alts.
 * Only the renamed alt falls back to its old entry, so other alts never pick
 * up the renamed alt's UID.
 */
export function sharedAltLookup<T extends Alt>(shared: T[], rename?: AltRename) {
  const byName = new Map<string, T>();
  for (const alt of shared) {
    const key = alt.username.toLowerCase();
    if (!byName.has(key)) byName.set(key, alt);
  }
  const from = rename?.from.toLowerCase();
  const to = rename?.to.toLowerCase();
  return (username: string): T | undefined => {
    const key = username.toLowerCase();
    return (key === to && from !== undefined && byName.get(from)) || byName.get(key);
  };
}

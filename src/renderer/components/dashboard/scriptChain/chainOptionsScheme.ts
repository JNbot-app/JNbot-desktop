import type { ScriptSettingsSection } from '../../general/scriptSettings/ScriptSettingsProps.d';
import type { Chain, ChainOptions } from '../../../../main/src/types';
import { chainConfig } from '../../../../common/chains';

/** Run settings a freshly created chain starts with. */
export const DEFAULT_CHAIN_OPTIONS: ChainOptions = {
  name: 'New chain',
  description: '',
  gamemode: '',
  altRange: [null, null],
  withTags: [],
  ignoreAlts: [],
  withRanks: false,
  withGkits: false,
};

/**
 * Normalize a chain into the flat {@link ChainOptions} `<ScriptSettings>`
 * expects. New chains already store options flat in `settings.scripts[id]`;
 * this also maps the legacy nested `chain.options` (with `startWith`/`endsWith`
 * /`ignoreNoRanks`/`ignoreNoGkits`) so older saved chains migrate cleanly.
 */
export function toChainOptions(chain: Chain): ChainOptions {
  const o = (chain.options ?? {}) as ChainOptions & {
    startWith?: string;
    endsWith?: string;
    ignoreNoRanks?: boolean;
    ignoreNoGkits?: boolean;
  };
  return {
    name: chain.name ?? DEFAULT_CHAIN_OPTIONS.name,
    description: o.description ?? '',
    gamemode: o.gamemode,
    altRange: o.altRange ?? [o.startWith || null, o.endsWith || null],
    withTags: o.withTags ?? [],
    ignoreAlts: o.ignoreAlts ?? [],
    withRanks: o.withRanks ?? o.ignoreNoRanks ?? false,
    withGkits: o.withGkits ?? o.ignoreNoGkits ?? false,
  };
}

/** A chain's options, rendered by <ScriptSettings> like a plugin's. */
export const chainOptionSections = (chain?: Chain) =>
  chainConfig(chain) as ScriptSettingsSection[];

import type { ScriptSettingsSection } from '../../general/scriptSettings/ScriptSettingsProps.d';
import type { Chain, ChainOptions } from '../../../../main/src/types';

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

/** Alt selection every chain has, stored with its own options. */
const ALT_SECTION: ScriptSettingsSection = {
  name: 'Alt selection',
  options: [
    { id: 'gamemode', type: 'gamemodeSelect', label: 'Gamemode' },
    { id: 'altRange', type: 'altRange', label: 'Alt range' },
    {
      id: 'withTags',
      type: 'tagsSelect',
      label: 'Only these tags',
      defaultValue: [],
    },
    {
      id: 'ignoreAlts',
      type: 'altsSelect',
      label: 'Skip alts',
      defaultValue: [],
    },
    {
      id: 'withRanks',
      type: 'switch',
      label: 'Only alts with a rank',
      defaultValue: false,
    },
    {
      id: 'withGkits',
      type: 'switch',
      label: 'Only alts with a gkit',
      defaultValue: false,
    },
  ],
};

/**
 * A chain's options, rendered by <ScriptSettings> like a plugin's: the ones
 * defined in its setup code, then the alt selection. The alt ids line up 1:1
 * with the shared alt-filter pipeline (`iterateAlts`).
 */
export const chainOptionSections = (chain?: Chain): ScriptSettingsSection[] => [
  ...((chain?.config ?? []) as ScriptSettingsSection[]),
  ALT_SECTION,
];

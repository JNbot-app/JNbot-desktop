import type { ScriptSchedule } from 'common/cooldowns';
import type { MarketEntry } from 'common/share';
import type { Trigger } from 'common/triggers';
import type { MacroInfo, ModInfo, ModpackInfo } from 'main/src/types';
import type { PluginOptionSchema } from 'common/types/pluginOptions';

export const ALT_EDITOR_TAB = 'alt-editor';
export type AltEditorPanelData = {
  originalUsername?: string;
};

export const SCHEDULE_TAB = 'script-schedule';
export type SchedulePanelData = { schedule?: ScriptSchedule };

export const SHARE_TAB = 'share-link';
/**
 * A share (web link, `jnbot://share/<id>` or id) to review before installing.
 * Reviewers pass the pending `revision` and any report reasons.
 */
export type SharePanelData = {
  link: string;
  revision?: string;
  reports?: string[];
  /** Catalog entry it was opened from: shows it without downloading until Install. */
  entry?: MarketEntry;
};

export const TRIGGER_TAB = 'trigger-editor';
export type TriggerPanelData = { trigger?: Trigger };

export const CHAIN_OPTIONS_TAB = 'chain-options';
export type ChainOptionsPanelData = {
  id: string;
  /** A new chain: only its name and description until it is created. */
  creating?: boolean;
  /** `step`: the option overrides of step `stepId`, whose action is `plugin`. */
  view?: 'settings' | 'options' | 'step';
  stepId?: string;
  plugin?: MacroInfo;
  onCreated?: (id: string) => void;
};

/** Option errors of a chain step are stored under this key. */
export const chainStepErrorKey = (chainId: string, stepId: string) => `${chainId}/${stepId}`;

export const MINECRAFT_PROJECT_TAB = 'minecraft-project';
export type MinecraftProjectPanelData =
  | {
      kind: 'launcher';
      title: string;
      modInfo: ModInfo | ModpackInfo;
      type: 'mod' | 'modpack';
      isActive: boolean;
      canManage: boolean;
      onAdd: () => Promise<void>;
      onRemove: () => Promise<void>;
    }
  | {
      kind: 'server-plugin';
      title: string;
      serverId: string;
      projectId: string;
      installedVersionId?: string;
      onInstall: (versionId?: string) => Promise<void>;
    };

export const CHANGELOG_TAB = 'changelog';

/** Options of the profile's UI extension, opened by `app.openOptions()`. */
export const EXTENSION_OPTIONS_TAB = 'extension-options';
export type ExtensionOptionsPanelData = {
  pluginId: string;
  name: string;
  config: PluginOptionSchema;
};

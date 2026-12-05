import React, { lazy, Suspense, useCallback } from 'react';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import {
  ALT_EDITOR_TAB,
  CHAIN_OPTIONS_TAB,
  EXTENSION_OPTIONS_TAB,
  SCHEDULE_TAB,
  SHARE_TAB,
  type AltEditorPanelData,
  type ChainOptionsPanelData,
  type ExtensionOptionsPanelData,
  type SchedulePanelData,
  type SharePanelData,
} from '../other/botSideBar/panelTabs';
import type { MacroInfo } from '../../../main/src/types';
import { chainInfo } from '../../../common/chains';
import { useSettingsStore } from '../../redux/settings';
import { ACCOUNT_PROFILE_TAB } from '../other/botSideBar/accountProfile/accountProfileTab';
import { Sheet } from './ui';
import type { PluginSheetData } from './PluginSheet';
import type { ScriptSettingsSection } from '../general/scriptSettings/ScriptSettingsProps.d';
import { ALT_KINDS } from './AltPicker';

const PluginSheet = lazy(() => import('./PluginSheet'));
const AccountSheet = lazy(() => import('./AccountSheet'));
const AltEditorPanel = lazy(() => import('../alts/AltEditorPanel'));
const ScheduleEditor = lazy(() => import('../dashboard/schedules/ScheduleEditor'));
const ShareReviewPanel = lazy(() => import('../share/ShareReviewPanel'));
const ScriptSettings = lazy(() => import('../general/scriptSettings/ScriptSettings'));
const ChainOptions = lazy(() => import('../dashboard/scriptChain/ChainOptions'));

/** A chain's options open like a plugin's; a step's own options open on their own. */
const ChainSheet: React.FC<{ data: ChainOptionsPanelData; onClose: () => void }> = ({ data, onClose }) => {
  const scripts = useSettingsStore((s) => s.settings.scripts);
  const chain = scripts?.chains?.[data.id];
  if (data.view === 'options' && chain) return <PluginSheet data={{ plugin: chainInfo(chain, scripts) as MacroInfo }} onClose={onClose} />;
  return (
    <Sheet open onClose={onClose} title={data.plugin?.name ?? chain?.name} width={640}>
      <ChainOptions {...data} />
    </Sheet>
  );
};

/**
 * Simple mode has no side panel: whatever asks for one (a plugin, an account,
 * the launcher's mods) opens as a sheet over the page instead.
 */
const PanelSheet: React.FC = () => {
  const { panel, setPanel, pageTabs } = usePanelContext();
  const close = useCallback(() => setPanel((p) => ({ ...p, active: false })), [setPanel]);
  if (!panel.active) return null;

  const content = () => {
    switch (panel.tab) {
      case 'plugin':
        return panel.data ? <PluginSheet data={panel.data as PluginSheetData} onClose={close} /> : null;
      case ACCOUNT_PROFILE_TAB:
        return <AccountSheet username={(panel.data as { username: string }).username} onClose={close} />;
      case ALT_EDITOR_TAB: {
        const data = (panel.data as AltEditorPanelData | undefined) ?? {};
        return (
          <Sheet open onClose={close} title={data.originalUsername ?? 'New account'}>
            <AltEditorPanel data={data} />
          </Sheet>
        );
      }
      case CHAIN_OPTIONS_TAB:
        return panel.data ? <ChainSheet data={panel.data as ChainOptionsPanelData} onClose={close} /> : null;
      case EXTENSION_OPTIONS_TAB: {
        const data = panel.data as ExtensionOptionsPanelData | undefined;
        return data ? (
          <Sheet open onClose={close} title={data.name} width={640}>
            <ScriptSettings
              key={data.pluginId}
              friendly
              kinds={ALT_KINDS}
              options={data.config as unknown as ScriptSettingsSection[]}
              scriptName={data.pluginId}
            />
          </Sheet>
        ) : null;
      }
      case SCHEDULE_TAB: {
        const { schedule } = (panel.data as SchedulePanelData | undefined) ?? {};
        return (
          <Sheet open onClose={close} title="Schedule" width={640}>
            <ScheduleEditor key={schedule?.id ?? 'new'} schedule={schedule} />
          </Sheet>
        );
      }
      case SHARE_TAB: {
        const data = panel.data as SharePanelData | undefined;
        return data ? (
          <Sheet open onClose={close} title={data.entry?.listing.title ?? 'Share'} width={640}>
            <ShareReviewPanel {...data} />
          </Sheet>
        ) : null;
      }
      default: {
        const tab = pageTabs?.extraTabs?.find((t) => t.key === panel.tab);
        return tab ? (
          <Sheet open onClose={close} title={tab.label} width={640}>
            {tab.content}
          </Sheet>
        ) : null;
      }
    }
  };

  return <Suspense fallback={null}>{content()}</Suspense>;
};

export default PanelSheet;

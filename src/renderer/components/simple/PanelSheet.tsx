import React, { lazy, Suspense, useCallback } from 'react';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import { ALT_EDITOR_TAB, SCHEDULE_TAB, SHARE_TAB, type AltEditorPanelData, type SchedulePanelData, type SharePanelData } from '../other/botSideBar/panelTabs';
import { ACCOUNT_PROFILE_TAB } from '../other/botSideBar/accountProfile/accountProfileTab';
import { Sheet } from './ui';
import type { PluginSheetData } from './PluginSheet';

const PluginSheet = lazy(() => import('./PluginSheet'));
const AccountSheet = lazy(() => import('./AccountSheet'));
const AltEditorPanel = lazy(() => import('../alts/AltEditorPanel'));
const ScheduleEditor = lazy(() => import('../dashboard/schedules/ScheduleEditor'));
const ShareReviewPanel = lazy(() => import('../share/ShareReviewPanel'));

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

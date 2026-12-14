import React, { lazy, Suspense, useState } from 'react';
import { Flex, Tooltip, theme } from 'antd';
import { ClockCircleOutlined, FileTextOutlined } from '@ant-design/icons';
import { formatDuration, reminderDueAt } from '../../../common/cooldowns';
import CooldownsPanel, { useReminders } from './CooldownsPanel';
import { Press, Sheet } from './ui';

const LogsTab = lazy(() => import('../other/botSideBar/panelTabs/LogsTab'));

const OPEN_KEY = 'simpleCooldownsOpen';

/** Home's corner: a Cooldowns button that says what is next and unfolds the list above it, and the logs. */
const HomeDock: React.FC = () => {
  const { token } = theme.useToken();
  const { sorted, now } = useReminders();
  const [open, setOpen] = useState(() => window.localStorage.getItem(OPEN_KEY) === '1');
  const [logs, setLogs] = useState(false);

  const ready = sorted.filter((r) => r.kind !== 'schedule' && reminderDueAt(r) <= now).length;
  const next = sorted.find((r) => reminderDueAt(r) > now);
  const summary = ready ? `${ready} ready` : next ? formatDuration(reminderDueAt(next) - now) : undefined;

  const toggle = () => {
    window.localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    setOpen(!open);
  };

  return (
    <Flex vertical align="flex-end" gap={token.marginSM} style={{ flexShrink: 0, marginLeft: 'auto', maxWidth: '100%' }}>
      {open && <CooldownsPanel sorted={sorted} now={now} className="sp-rise" style={{ width: 340, maxWidth: '100%' }} />}
      <Flex gap={token.marginXS}>
        <Press size={44} tone={open ? 'primary' : 'plain'} icon={<ClockCircleOutlined />} aria-expanded={open} onClick={toggle}>
          Cooldowns
          {summary && (
            <Flex align="center" gap={6} style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', opacity: open ? 0.85 : 1, color: open ? undefined : token.colorTextSecondary }}>
              {ready > 0 && <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: token.colorSuccess }} />}
              {summary}
            </Flex>
          )}
        </Press>
        <Tooltip title="Logs">
          <Press size={44} icon={<FileTextOutlined />} aria-label="Logs" onClick={() => setLogs(true)} />
        </Tooltip>
      </Flex>
      {logs && (
        <Sheet open title="Logs" width={800} onClose={() => setLogs(false)}>
          <div style={{ height: '60vh' }}>
            <Suspense fallback={null}>
              <LogsTab />
            </Suspense>
          </div>
        </Sheet>
      )}
    </Flex>
  );
};

export default HomeDock;

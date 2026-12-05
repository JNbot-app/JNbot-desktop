import React, { useEffect, useMemo, useState } from 'react';
import { Flex, Tooltip, theme } from 'antd';
import {
  CalendarOutlined,
  CaretRightFilled,
  ClockCircleOutlined,
  PauseOutlined,
  PlusOutlined,
  ThunderboltFilled,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { formatDuration, reminderDueAt, type Reminder } from '../../../common/cooldowns';
import {
  useSettingsStore,
  selectSettings,
  selectScripts,
  setCooldown,
  toggleAutoStartCooldown,
} from '../../redux/settings';
import useOpenSchedule from '../dashboard/schedules/useOpenSchedule';
import { Press } from './ui';

const runCooldown = (c: Reminder) => {
  if (c.kind === 'schedule') return;
  selectScripts(useSettingsStore.getState()).startScript({
    script: 'macro',
    arguments: { devMode: false, optionOverrides: c.options, macroInfo: { pluginId: c.pluginId } },
    console: 'macro_console',
  });
  setCooldown({ ...c, time: Date.now() });
};

const Row: React.FC<{ reminder: Reminder; now: number; onEdit: (r: Reminder) => void }> = ({ reminder: c, now, onEdit }) => {
  const { token } = theme.useToken();
  const scheduled = c.kind === 'schedule';
  const remaining = reminderDueAt(c) - now;
  const ready = !scheduled && remaining <= 0;
  const paused = scheduled && !c.autoStart;

  const autoLabel = scheduled
    ? c.autoStart ? 'Pause schedule' : 'Resume schedule'
    : c.autoStart ? 'Auto-run on' : 'Auto-run when ready';

  return (
    <Flex
      align="center"
      gap={token.marginXS}
      onClick={scheduled ? () => onEdit(c) : undefined}
      style={{
        padding: `${token.paddingXS}px ${token.paddingSM}px`,
        borderRadius: 14,
        background: ready ? token.colorSuccessBg : token.colorFillQuaternary,
        cursor: scheduled ? 'pointer' : undefined,
      }}
    >
      <span
        aria-hidden
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 16,
          flexShrink: 0,
          color: ready
            ? token.colorSuccess
            : paused
              ? token.colorTextQuaternary
              : scheduled
                ? token.colorPrimary
                : token.colorTextTertiary,
          fontSize: 13,
        }}
      >
        {ready ? (
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: token.colorSuccess }} />
        ) : paused ? (
          <PauseOutlined />
        ) : scheduled ? (
          <CalendarOutlined />
        ) : (
          <ClockCircleOutlined />
        )}
      </span>

      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 14,
          fontWeight: 600,
          color: token.colorText,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {c.name}
      </span>

      {ready ? (
        <Press
          size={30}
          tone="primary"
          icon={<CaretRightFilled style={{ fontSize: 12 }} />}
          aria-label={`Run ${c.name}`}
          onClick={(e) => {
            e.stopPropagation();
            runCooldown(c);
          }}
          style={{ padding: '0 10px', fontSize: 13, marginBottom: 0 }}
        >
          Run
        </Press>
      ) : (
        <Flex align="center" gap={2} style={{ flexShrink: 0 }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              color: token.colorTextSecondary,
              whiteSpace: 'nowrap',
            }}
          >
            {remaining <= 0 ? 'Due' : formatDuration(remaining)}
          </span>
          <Tooltip title={autoLabel}>
            <Press
              tone="ghost"
              size={30}
              aria-label={autoLabel}
              icon={
                c.autoStart ? (
                  <ThunderboltFilled style={{ fontSize: 14, color: token.colorPrimary }} />
                ) : (
                  <ThunderboltOutlined style={{ fontSize: 14, color: token.colorTextTertiary }} />
                )
              }
              onClick={(e) => {
                e.stopPropagation();
                toggleAutoStartCooldown(c.id);
              }}
            />
          </Tooltip>
        </Flex>
      )}
    </Flex>
  );
};

/** Cooldowns and schedules, soonest first, with a clock that ticks while there are any. */
export const useReminders = () => {
  const reminders = useSettingsStore(selectSettings).reminders;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!reminders?.length) return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [reminders?.length]);

  const sorted = useMemo(
    () => [...(reminders ?? [])].sort((a, b) => reminderDueAt(a) - reminderDueAt(b)),
    [reminders],
  );
  return { sorted, now };
};

/** Cooldowns & schedules card for simple mode's Bots home. */
const CooldownsPanel: React.FC<{ sorted: Reminder[]; now: number; className?: string; style?: React.CSSProperties }> = ({ sorted, now, className, style }) => {
  const { token } = theme.useToken();
  const { openSchedule, canSchedule } = useOpenSchedule();

  return (
    <Flex
      vertical
      gap={token.marginXS}
      className={className}
      style={{
        padding: token.paddingSM,
        borderRadius: 22,
        background: `${token.colorBgContainer}e6`,
        border: `1px solid ${token.colorBorderSecondary}`,
        ...style,
      }}
    >
      {sorted.length > 0 && (
        <Flex vertical gap={6} className="sp-scroll" style={{ maxHeight: 240, overflowY: 'auto' }}>
          {sorted.map((r) => (
            <Row
              key={r.id}
              reminder={r}
              now={now}
              onEdit={(item) => item.kind === 'schedule' && openSchedule(item)}
            />
          ))}
        </Flex>
      )}
      {canSchedule && (
        <Press
          tone="ghost"
          size={36}
          icon={<PlusOutlined style={{ fontSize: 13 }} />}
          onClick={() => openSchedule()}
          style={{ alignSelf: 'flex-start', fontSize: 14, color: token.colorTextSecondary }}
        >
          Schedule
        </Press>
      )}
    </Flex>
  );
};

export default CooldownsPanel;

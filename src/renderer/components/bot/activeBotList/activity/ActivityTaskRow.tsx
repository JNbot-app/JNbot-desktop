import type { FC } from 'react';
import { Badge, Flex, Tooltip, Typography, theme } from 'antd';
import { CheckOutlined, WarningFilled } from '@ant-design/icons';
import {
  formatActivityAge,
  formatActivityMs,
  type BotActivityTask,
} from 'common/botActivity';

/** How long a run keeps highlighting its row after it started. */
const PULSE_MS = 1000;

const ActivityTaskRow: FC<{
  task: BotActivityTask;
  active: boolean;
  /** Still running (started after the last run finished). */
  busy: boolean;
  hostNow: number;
}> = ({ task, active, busy, hostNow }) => {
  const { token } = theme.useToken();
  const age = hostNow - task.lastAt;

  let icon = <Badge status={active ? 'processing' : 'default'} />;
  if (task.error) icon = <WarningFilled style={{ color: token.colorError }} />;
  else if (task.done) icon = <CheckOutlined style={{ color: token.colorSuccess }} />;

  return (
    <div
      className="bot-activity-row"
      style={{
        padding: '6px 8px',
        borderRadius: token.borderRadiusSM,
        background: active ? token.colorPrimaryBg : undefined,
      }}
    >
      {/* Remounts on every run, so even a 0.1 s task leaves a fading trace. */}
      {task.lastAt > 0 && age < PULSE_MS && (
        <span
          key={task.lastAt}
          className="bot-activity-pulse"
          style={{ background: token.colorPrimary }}
        />
      )}
      <Flex align="center" gap={8}>
        <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center' }}>
          {icon}
        </span>
        <Typography.Text
          strong={active}
          type={task.runs === 0 || task.done ? 'secondary' : undefined}
          ellipsis={{ tooltip: task.name }}
          style={{ flex: 1, minWidth: 0 }}
        >
          {task.name}
        </Typography.Text>
        {task.runs > 0 && (
          <Tooltip title={`Last ran ${formatActivityAge(age)}${age < 1000 ? '' : ' ago'}`}>
            <Typography.Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>
              {busy ? formatActivityAge(age) : `${task.runs}× · ${formatActivityMs(task.avgMs)}`}
            </Typography.Text>
          </Tooltip>
        )}
      </Flex>
      {task.error && (
        <Typography.Text
          type="danger"
          ellipsis={{ tooltip: task.error }}
          style={{ display: 'block', fontSize: 12, paddingInlineStart: 22 }}
        >
          {task.error}
          {task.errorAt ? ` (${formatActivityAge(hostNow - task.errorAt)} ago)` : ''}
        </Typography.Text>
      )}
    </div>
  );
};

export default ActivityTaskRow;

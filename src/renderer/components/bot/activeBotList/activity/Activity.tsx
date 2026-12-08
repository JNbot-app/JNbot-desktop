import type { FC } from 'react';
import { Empty, Flex, Tag, Typography } from 'antd';
import { WarningOutlined } from '@ant-design/icons';
import {
  activityWarning,
  formatActivityAge,
  isTaskBusy,
  type BotActivitySnapshot,
} from 'common/botActivity';
import useNow from 'renderer/hooks/useNow';
import useBotActivity from '../../useBotActivity';
import ActivityTaskRow from './ActivityTaskRow';
import RecentTrail from './RecentTrail';
import SectionLabel from './SectionLabel';
import './activity.css';

const STATE_TAG: Record<BotActivitySnapshot['state'], { color: string; label: string }> = {
  running: { color: 'processing', label: 'Running' },
  paused: { color: 'warning', label: 'Paused' },
  finished: { color: 'default', label: 'Finished' },
};

const Activity: FC<{ botId: number }> = ({ botId }) => {
  const activity = useBotActivity(botId);
  const now = useNow(1000);

  if (!activity)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No activity is running for this bot"
      />
    );

  const hostNow = Math.max(now + activity.offset, activity.now);
  const tag = STATE_TAG[activity.state];
  const warning = activityWarning(activity, hostNow);
  const activeTask = activity.tasks[activity.active];

  return (
    <Flex vertical gap={12}>
      <Flex vertical gap={4}>
        <Flex align="center" gap={8} wrap>
          {activity.name && <Typography.Text strong>{activity.name}</Typography.Text>}
          <Tag color={tag.color} style={{ marginInlineEnd: 0 }}>
            {tag.label}
          </Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            for {formatActivityAge(hostNow - activity.startedAt)}
          </Typography.Text>
        </Flex>
        {activity.status && activeTask && (
          <Typography.Text ellipsis={{ tooltip: activity.status }}>
            {activeTask.name}: {activity.status}
          </Typography.Text>
        )}
        {warning && (
          <Typography.Text type="warning" style={{ fontSize: 12 }}>
            <WarningOutlined /> {warning}
          </Typography.Text>
        )}
      </Flex>

      <Flex vertical gap={2}>
        <SectionLabel>Tasks</SectionLabel>
        {activity.tasks.map((task, index) => (
          <ActivityTaskRow
            key={index}
            task={task}
            active={index === activity.active && activity.state !== 'finished'}
            busy={isTaskBusy(activity, index)}
            hostNow={hostNow}
          />
        ))}
      </Flex>

      {activity.recent.length > 0 && (
        <RecentTrail activity={activity} hostNow={hostNow} />
      )}
    </Flex>
  );
};

export default Activity;

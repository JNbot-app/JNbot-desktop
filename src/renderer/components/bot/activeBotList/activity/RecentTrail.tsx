import type { FC } from 'react';
import { Flex, Tag, Tooltip } from 'antd';
import {
  formatActivityAge,
  type BotActivitySnapshot,
} from 'common/botActivity';
import SectionLabel from './SectionLabel';

/** Recent runs, newest first, with repeats of a task grouped. */
const RecentTrail: FC<{ activity: BotActivitySnapshot; hostNow: number }> = ({
  activity,
  hostNow,
}) => (
  <Flex vertical gap={4}>
    <SectionLabel>Recent</SectionLabel>
    <Flex wrap gap={4}>
      {activity.recent.map((step, index) => (
        <Tooltip
          key={index}
          title={`Last ran ${formatActivityAge(hostNow - step.at)} ago`}
        >
          <Tag
            bordered={false}
            color={index === 0 ? 'processing' : undefined}
            style={{ marginInlineEnd: 0, opacity: index === 0 ? 1 : 0.75 }}
          >
            {activity.tasks[step.task]?.name}
            {step.count > 1 && ` ×${step.count}`}
          </Tag>
        </Tooltip>
      ))}
    </Flex>
  </Flex>
);

export default RecentTrail;

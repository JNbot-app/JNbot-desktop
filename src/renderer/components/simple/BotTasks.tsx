import React, { useLayoutEffect, useRef } from 'react';
import { Flex, Tooltip, theme } from 'antd';
import type { BotActivity } from '../bot/useBotActivity';

const ROW = 30;

/**
 * A BotMachine's tasks, one per row: the one it is on lit up, finished ones
 * faded, failing ones red. Steps can change several times a second, so rows
 * keep their size and the list only scrolls to keep the current one in view.
 */
const BotTasks: React.FC<{ activity: BotActivity }> = ({ activity }) => {
  const { token } = theme.useToken();
  const list = useRef<HTMLDivElement>(null);
  const finished = activity.state === 'finished';

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const top = activity.active * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
  }, [activity.active]);

  return (
    <div ref={list} role="list" aria-label="Tasks" className="sp-scroll" style={{ maxHeight: ROW * 6, overflowY: 'auto' }}>
      {activity.tasks.map((task, i) => {
        const active = i === activity.active && !finished;
        const failing = !!task.error;
        const row = (
          <Flex
            key={i}
            role="listitem"
            aria-current={active || undefined}
            align="center"
            gap={token.marginXS}
            style={{
              height: ROW,
              padding: `0 ${token.paddingXS}px`,
              borderRadius: token.borderRadius,
              fontSize: 13,
              fontWeight: active ? 600 : undefined,
              color: failing ? token.colorError : active ? token.colorPrimary : task.done ? token.colorTextTertiary : token.colorTextSecondary,
              background: failing ? token.colorErrorBg : active ? token.colorPrimaryBg : undefined,
            }}
          >
            <span aria-hidden style={{ width: 6, height: 6, flexShrink: 0, borderRadius: '50%', background: 'currentColor', opacity: active || failing ? 1 : 0.4 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.name}</span>
          </Flex>
        );
        return failing ? (
          <Tooltip key={i} title={task.error} placement="left">
            {row}
          </Tooltip>
        ) : (
          row
        );
      })}
    </div>
  );
};

export default BotTasks;

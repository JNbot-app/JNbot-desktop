import React, { useMemo } from 'react';
import { Avatar, Button, Flex, Popover, Tooltip, Typography, theme } from 'antd';
import { StopOutlined } from '@ant-design/icons';
import { selectActiveBots, selectScripts, useSettingsStore } from '../../redux/settings';
import { altHead } from './AccountButton';

/** Heads of the alts playing in launched clients; click one to stop it. */
const RunningClients: React.FC = () => {
  const { token } = theme.useToken();
  const scripts = useSettingsStore(selectScripts);
  const activeBots = useSettingsStore(selectActiveBots);

  const sessions = useMemo(
    () =>
      Object.values(scripts.raw)
        .filter((script) => script.origin === 'minecraft')
        .map((script) => ({
          instanceId: script.instanceId,
          username:
            activeBots.find((bot) => bot.origin === 'minecraft' && bot.SCRIPT_ID === script.scriptId)
              ?.username ?? script.name,
          version: script.minecraft?.requestedVersion,
        })),
    [scripts, activeBots],
  );

  if (!sessions.length) return null;

  return (
    <Flex>
      {sessions.map((session, i) => (
        <Popover
          key={session.instanceId}
          trigger="click"
          arrow={false}
          content={
            <Flex align="center" gap={token.marginSM}>
              <Flex vertical>
                <Typography.Text strong>{session.username}</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                  {session.version}
                </Typography.Text>
              </Flex>
              <Button danger icon={<StopOutlined />} onClick={() => scripts.stop(session.instanceId)}>
                Stop
              </Button>
            </Flex>
          }
        >
          <Tooltip title={session.username}>
            <Avatar
              shape="square"
              size={32}
              src={altHead(session.username)}
              style={{
                cursor: 'pointer',
                marginInlineStart: i ? -8 : 0,
                border: `2px solid ${token.colorSuccess}`,
              }}
            />
          </Tooltip>
        </Popover>
      ))}
    </Flex>
  );
};

export default RunningClients;

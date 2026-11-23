import React from 'react';
import { Avatar, Badge, Button, Divider, Flex, Typography, theme } from 'antd';
import { LinkOutlined } from '@ant-design/icons';
import FeatureWelcome, { PlayerRow } from '../other/FeatureWelcome';

const FRIENDS = ['Alex', 'Sam', 'Jo'];

const ServerWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const { token } = theme.useToken();
  return (
    <FeatureWelcome
      title="Play with your friends"
      description="Host your own Minecraft world and invite friends with one link. No router settings needed."
      note="Got an invite? Use Join Invite."
      onStart={onStart}
    >
      <Flex vertical>
        <PlayerRow
          name="Survival world"
          status={<Badge status="success" text="Online" />}
          extra={<Button type="primary" icon={<LinkOutlined />}>Copy invite</Button>}
        />
        <Divider />
        <Flex align="center" gap={token.marginSM}>
          <Avatar.Group>
            {FRIENDS.map((name) => (
              <Avatar key={name} style={{ background: token.colorFillSecondary, color: token.colorText }}>
                {name[0]}
              </Avatar>
            ))}
          </Avatar.Group>
          <Typography.Text type="secondary">Alex, Sam and Jo are playing</Typography.Text>
        </Flex>
      </Flex>
    </FeatureWelcome>
  );
};

export default ServerWelcome;

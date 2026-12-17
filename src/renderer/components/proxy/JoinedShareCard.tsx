import React from 'react';
import {
  Avatar,
  Button,
  Card,
  Flex,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import { RocketOutlined, UserOutlined } from '@ant-design/icons';
import type { JoinedProxyShare } from '../../../common/proxyShare';
import { accessLabel } from './ProxyShare';
import { leaveShare, useSharePlay } from './ProxyShareJoin';

const { Text } = Typography;

/** A session someone shared with you, next to your own sessions. */
const JoinedShareCard: React.FC<{ share: JoinedProxyShare }> = ({ share }) => {
  const { token } = theme.useToken();
  const { name, launching, play } = useSharePlay();
  const address = `127.0.0.1:${share.port}`;

  return (
    <Card
      size="small"
      styles={{ body: { padding: token.paddingSM } }}
      style={{ background: token.colorFillQuaternary }}
    >
      <Flex vertical gap={token.marginSM}>
        <Flex align="center" justify="space-between" gap={token.marginXS}>
          <Flex align="center" gap={token.marginSM} style={{ minWidth: 0 }}>
            <Avatar
              shape="square"
              size={32}
              src={`https://crafthead.net/avatar/${share.account}`}
              icon={<UserOutlined />}
            />
            <Flex vertical style={{ minWidth: 0 }}>
              <Text strong ellipsis>
                {share.account}
              </Text>
              <Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                {share.version} · shared with you
              </Text>
            </Flex>
          </Flex>
          <Tag style={{ margin: 0 }}>{accessLabel(share.access)}</Tag>
        </Flex>
        <Flex align="center" gap={token.marginXS}>
          <Tooltip title={`Opens Minecraft ${share.version} as ${name}`}>
            <Button
              size="small"
              type="primary"
              icon={<RocketOutlined />}
              loading={launching === share.id}
              onClick={() => play(share)}
            >
              Play
            </Button>
          </Tooltip>
          <Text
            type="secondary"
            copyable={{
              text: address,
              tooltips: [`Copy ${address}`, 'Copied'],
            }}
          />
          <Button
            size="small"
            type="text"
            danger
            style={{ marginLeft: 'auto' }}
            onClick={() => leaveShare(share.id)}
          >
            Leave
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
};

export default JoinedShareCard;

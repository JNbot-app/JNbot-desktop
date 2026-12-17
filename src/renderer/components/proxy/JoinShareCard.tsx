import React, { useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  Card,
  Flex,
  Input,
  Tag,
  Typography,
  theme,
} from 'antd';
import { UserOutlined } from '@ant-design/icons';
import useAppApi from '../../hooks/useAppApi';
import type { JoinedProxyShare } from '../../../common/proxyShare';
import { accessLabel } from './ProxyShare';

const { Text } = Typography;

/** Join a session a friend shared: Minecraft connects to a local port that tunnels to their proxy. */
const JoinShareCard: React.FC = () => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const [link, setLink] = useState('');
  const [joined, setJoined] = useState<JoinedProxyShare[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = async () =>
    setJoined(
      await window.ipcRenderer.get<JoinedProxyShare[]>('PROXY_SHARES_JOINED'),
    );

  useEffect(() => {
    void refresh();
  }, []);

  const join = async () => {
    setLoading(true);
    try {
      await window.ipcRenderer.get('PROXY_SHARE_JOIN', link.trim());
      setLink('');
      await refresh();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Could not join the session',
      );
    } finally {
      setLoading(false);
    }
  };

  const leave = async (id: string) => {
    await window.ipcRenderer.get('PROXY_SHARE_LEAVE', { id });
    await refresh();
  };

  return (
    <Card
      title="Join a shared session"
      style={{
        borderColor: token.colorBorderSecondary,
        background: token.colorBgContainer,
      }}
    >
      <Flex vertical gap={token.marginSM}>
        <Flex gap={token.marginXS}>
          <Input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onPressEnter={join}
            placeholder="Paste a share link"
          />
          <Button
            type="primary"
            loading={loading}
            disabled={!link.trim()}
            onClick={join}
          >
            Join
          </Button>
        </Flex>
        {joined
          .filter((share) => share.expiresAt > Date.now())
          .map((share) => (
            <Flex
              key={share.id}
              align="center"
              justify="space-between"
              gap={token.marginSM}
            >
              <Flex align="center" gap={token.marginXS} style={{ minWidth: 0 }}>
                <Avatar
                  size={20}
                  src={`https://crafthead.net/avatar/${share.account}`}
                  icon={<UserOutlined />}
                />
                <Text ellipsis>{share.account}</Text>
                <Text type="secondary">{share.version}</Text>
                <Tag style={{ margin: 0 }}>{accessLabel(share.access)}</Tag>
              </Flex>
              <Flex align="center" gap={token.marginXS}>
                <Text code copyable={{ text: `127.0.0.1:${share.port}` }}>
                  127.0.0.1:{share.port}
                </Text>
                <Button
                  size="small"
                  type="text"
                  danger
                  onClick={() => leave(share.id)}
                >
                  Leave
                </Button>
              </Flex>
            </Flex>
          ))}
      </Flex>
    </Card>
  );
};

export default JoinShareCard;

import React, { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Empty,
  Flex,
  Form,
  Input,
  Switch,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import {
  LinkOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  useSettingsStore,
  selectScripts,
  selectSettings,
  updateScriptSettings,
} from '../../redux/settings';
import type { SettingsObj } from '../../../main/src/types';
import type { ProxyInfo } from '../../redux/store';
import ProxySessionCard from './ProxySessionCard';
import JoinedShareCard from './JoinedShareCard';
import { openShareJoin, useJoinedShares } from './ProxyShareJoin';

const { Text } = Typography;

interface ProxyCardProps {
  isProxyActive: boolean;
  sessions: ProxyInfo['sessions'];
  shares: ProxyInfo['shares'];
  scriptInstanceId: number;
  onStartProxy: () => Promise<void>;
}

const ProxyCard: React.FC<ProxyCardProps> = ({
  isProxyActive,
  sessions,
  shares,
  scriptInstanceId,
  onStartProxy,
}) => {
  const { token } = theme.useToken();
  const settings = useSettingsStore(selectSettings) as SettingsObj;
  const scripts = useSettingsStore(selectScripts);
  const proxyConfig = settings.scripts?.jnbotproxy ?? {};
  const port = Number(proxyConfig.port) || 25565;
  const [isLoading, setIsLoading] = useState(false);
  const joined = useJoinedShares();
  const hosted = isProxyActive ? sessions : [];
  const count = hosted.length + joined.length;

  const startProxy = async () => {
    setIsLoading(true);
    try {
      await onStartProxy();
    } finally {
      setIsLoading(false);
    }
  };

  const handleSettingChange = (key: string, value: any) => {
    updateScriptSettings({ optionId: key, value, scriptName: 'jnbotproxy' });
  };

  const send = (event: string, data: Record<string, unknown>) =>
    scripts.send(scriptInstanceId, event, data);
  const request = <T,>(event: string, data: Record<string, unknown>) =>
    scripts.request<T>(scriptInstanceId, event, data);

  return (
    <Flex vertical gap={token.marginMD}>
      {/* Proxy Settings / Connection Info Card */}
      <Card
        title={
          <Flex align="center" justify="space-between">
            <span>Connection Details</span>
            <Badge
              status={isProxyActive ? 'success' : 'default'}
              text={isProxyActive ? 'Running' : 'Stopped'}
            />
          </Flex>
        }
        style={{
          borderColor: token.colorBorderSecondary,
          background: token.colorBgContainer,
        }}
      >
        {!isProxyActive ? (
          <Form layout="vertical">
            <Form.Item label="Proxy Port">
              <Input
                prefix={
                  <LinkOutlined style={{ color: token.colorTextTertiary }} />
                }
                value={proxyConfig.port ?? 25565}
                onChange={(e) => handleSettingChange('port', e.target.value)}
                placeholder="25565"
              />
            </Form.Item>
            <Form.Item
              label="Record sessions from join"
              tooltip="Saves every packet of each new session from login on, for movement replay tests (npm run test:movement)."
            >
              <Switch
                checked={!!proxyConfig.recordFromJoin}
                onChange={(checked) =>
                  handleSettingChange('recordFromJoin', checked)
                }
              />
            </Form.Item>

            <Button
              type="primary"
              icon={<PlayCircleOutlined />}
              onClick={startProxy}
              loading={isLoading}
              block
            >
              Start Proxy
            </Button>
          </Form>
        ) : (
          <Flex justify="space-between" align="center">
            <Text type="secondary">Host address</Text>
            <Text code copyable={{ text: `127.0.0.1:${port}` }}>
              127.0.0.1:{port}
            </Text>
          </Flex>
        )}
      </Card>

      <Card
        title={
          <Flex align="center" gap={8}>
            <UserOutlined />
            <span>Sessions</span>
            {count > 0 && <Tag>{count}</Tag>}
          </Flex>
        }
        extra={
          <Tooltip title="Join a session someone shared with you">
            <Button
              size="small"
              type="text"
              icon={<PlusOutlined />}
              onClick={openShareJoin}
            />
          </Tooltip>
        }
        style={{
          borderColor: token.colorBorderSecondary,
          background: token.colorBgContainer,
        }}
      >
        {count === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              isProxyActive
                ? `Join 127.0.0.1:${port} in Minecraft to start a session`
                : 'Start the proxy, or press + to join a shared session'
            }
          />
        ) : (
          <Flex vertical gap={token.marginSM}>
            {hosted.map((session) => (
              <ProxySessionCard
                key={session.id}
                session={session}
                port={port}
                shares={shares.filter(
                  (share) => share.sessionId === session.id,
                )}
                send={send}
                request={request}
              />
            ))}
            {joined.map((share) => (
              <JoinedShareCard key={share.id} share={share} />
            ))}
          </Flex>
        )}
      </Card>
    </Flex>
  );
};

export default ProxyCard;

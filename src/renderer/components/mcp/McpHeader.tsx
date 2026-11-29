import React from 'react';
import { Alert, Badge, Button, Dropdown, Flex, Typography, theme } from 'antd';
import type { MenuProps } from 'antd';
import { CheckOutlined, LinkOutlined, MoreOutlined, PlusOutlined, PoweroffOutlined, SyncOutlined } from '@ant-design/icons';
import type { McpStatus } from '../../../common/mcp';

const { Title, Text } = Typography;

interface McpHeaderProps {
  status: McpStatus;
  /** Only apps on this computer may connect (no relay). */
  localOnly: boolean;
  busy: boolean;
  onConnect: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onToggleLocalOnly: () => void;
  onCopy: (value: string, label?: string) => void;
  onResetLink: () => void;
}

const getStatus = (status: McpStatus) => {
  if (!status.enabled) return { badge: 'default', text: 'Off' } as const;
  if (status.mode === 'remote' && !status.relayConnected) {
    return { badge: 'processing', text: 'Connecting' } as const;
  }
  return { badge: 'success', text: status.mode === 'local' ? 'On, this computer only' : 'On' } as const;
};

const McpHeader: React.FC<McpHeaderProps> = ({
  status,
  localOnly,
  busy,
  onConnect,
  onToggleEnabled,
  onToggleLocalOnly,
  onCopy,
  onResetLink,
}) => {
  const { token } = theme.useToken();
  const { badge, text } = getStatus(status);
  const link = status.enabled ? status.remoteEndpoint : undefined;

  const menu: MenuProps['items'] = [
    ...(link
      ? [
          { key: 'link', icon: <LinkOutlined />, label: 'Copy JNbot link' },
          { key: 'reset', icon: <SyncOutlined />, label: 'Reset JNbot link' },
        ]
      : []),
    {
      key: 'local',
      icon: localOnly ? <CheckOutlined /> : <span style={{ display: 'inline-block', width: token.fontSize }} />,
      label: 'Only allow apps on this computer',
    },
    { type: 'divider' },
    status.enabled
      ? { key: 'off', icon: <PoweroffOutlined />, label: 'Turn off AI access', danger: true }
      : { key: 'on', icon: <PoweroffOutlined />, label: 'Turn on AI access' },
  ];

  const onMenu: MenuProps['onClick'] = ({ key }) => {
    if (key === 'link' && link) onCopy(link, 'Link copied');
    if (key === 'reset') onResetLink();
    if (key === 'local') onToggleLocalOnly();
    if (key === 'on' || key === 'off') onToggleEnabled(key === 'on');
  };

  return (
    <Flex vertical gap={token.marginMD}>
      <Flex justify="space-between" align="center" gap={token.marginMD} wrap>
        <Flex align="baseline" gap={token.marginSM}>
          <Title level={4} style={{ margin: 0 }}>
            AI Assistants
          </Title>
          <Badge status={badge} text={<Text type="secondary">{text}</Text>} />
        </Flex>
        <Flex gap={token.marginXS}>
          <Button type="primary" icon={<PlusOutlined />} onClick={onConnect}>
            Connect AI
          </Button>
          <Dropdown trigger={['click']} menu={{ items: menu, onClick: onMenu }} disabled={busy}>
            <Button icon={<MoreOutlined />} aria-label="AI access options" loading={busy} />
          </Dropdown>
        </Flex>
      </Flex>
      {!status.enabled && (
        <Alert
          type="warning"
          showIcon
          title="AI access is off, so your assistants can't reach JNbot."
          action={
            <Button size="small" type="primary" loading={busy} onClick={() => onToggleEnabled(true)}>
              Turn on
            </Button>
          }
        />
      )}
    </Flex>
  );
};

export default McpHeader;

import React from 'react';
import { Button, Flex, Input, Space, Spin, Steps, Typography, theme } from 'antd';
import { CopyOutlined, ExportOutlined } from '@ant-design/icons';
import type { McpApprovalRequest, McpStatus } from '../../../common/mcp';
import useAppApi from '../../hooks/useAppApi';
import McpApprovalItem, { type ApprovalDecision } from './McpApprovalItem';

const { Text } = Typography;

export type RemoteProvider = 'claude' | 'chatgpt' | 'other';

const SETTINGS: Partial<Record<RemoteProvider, { name: string; url: string; page: string }>> = {
  claude: { name: 'Claude', url: 'https://claude.ai/customize/connectors', page: 'Open connectors' },
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/plugins', page: 'Open plugins' },
};

export const openUrl = (url: string) => window.ipcRenderer.action('OPEN_URL', url);

export const Waiting: React.FC<{ text: string }> = ({ text }) => (
  <Flex gap={8} align="center">
    <Spin size="small" />
    <Text type="secondary">{text}</Text>
  </Flex>
);

interface McpRemoteStepsProps {
  provider: RemoteProvider;
  status: McpStatus;
  pairings: McpApprovalRequest[];
  busy: boolean;
  onEnableRemote: () => void;
  onDecide: (approval: McpApprovalRequest, decision: ApprovalDecision) => Promise<void>;
  onCreateAccessKey: () => void;
}

/** Connect an app through the JNbot relay link: paste it, sign in, approve here. */
const McpRemoteSteps: React.FC<McpRemoteStepsProps> = ({
  provider,
  status,
  pairings,
  busy,
  onEnableRemote,
  onDecide,
  onCreateAccessKey,
}) => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const settings = SETTINGS[provider];
  const name = settings?.name ?? 'your app';

  const link = status.enabled && status.mode === 'remote' ? status.remoteEndpoint : undefined;
  const ready = Boolean(link && status.relayConnected);
  const current = pairings.length ? 2 : ready ? 1 : 0;

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value);
    message.success('Copied');
  };

  const linkStep = () => {
    if (status.enabled && status.mode === 'local') {
      return (
        <Flex vertical gap={token.marginXS} align="flex-start">
          <Text type="secondary">AI access only allows apps on this computer right now.</Text>
          <Button loading={busy} onClick={onEnableRemote}>
            Allow apps from anywhere
          </Button>
        </Flex>
      );
    }
    if (!status.enabled) {
      return (
        <Button type="primary" loading={busy} onClick={onEnableRemote}>
          Get my link
        </Button>
      );
    }
    if (!ready) return <Waiting text="Connecting to the JNbot relay…" />;
    return (
      <Space.Compact style={{ width: '100%', maxWidth: 560 }}>
        <Input readOnly value={link} onFocus={(event) => event.target.select()} />
        <Button type="primary" icon={<CopyOutlined />} onClick={() => void copy(link!)}>
          Copy
        </Button>
      </Space.Compact>
    );
  };

  const addStep: Record<RemoteProvider, React.ReactNode> = {
    claude: (
      <Text type="secondary">
        Click <Text strong>+ Add</Text> → <Text strong>Add custom connector</Text>, name it{' '}
        <Text strong>JNbot</Text> and paste the link. Keep the default sign-in and click{' '}
        <Text strong>Add</Text>.
      </Text>
    ),
    chatgpt: (
      <Text type="secondary">
        Click <Text strong>+</Text> → <Text strong>Add custom MCP server</Text>, name it{' '}
        <Text strong>JNbot</Text>, paste the link and choose <Text strong>OAuth</Text>. Then click{' '}
        <Text strong>Create as a plugin</Text>.
      </Text>
    ),
    other: (
      <Flex vertical gap={token.marginXS}>
        <Text type="secondary">Add it as a remote MCP server. In Claude Code, run:</Text>
        <Text code copyable style={{ wordBreak: 'break-all' }}>
          {`claude mcp add --transport http jnbot ${link ?? '<link>'}`}
        </Text>
        <Button type="link" onClick={onCreateAccessKey} style={{ padding: 0, height: 'auto' }}>
          App can&apos;t sign in? Create an access key
        </Button>
      </Flex>
    ),
  };

  return (
    <Steps
      orientation="vertical"
      current={current}
      items={[
        {
          title: 'Copy your JNbot link',
          content: <div style={{ paddingBlock: `${token.paddingXS}px ${token.paddingMD}px` }}>{linkStep()}</div>,
        },
        {
          title: `Add it to ${name}`,
          content: (
            <Flex vertical gap={token.marginSM} align="flex-start" style={{ paddingBlock: `${token.paddingXS}px ${token.paddingMD}px` }}>
              {settings && (
                <Button icon={<ExportOutlined />} onClick={() => openUrl(settings.url)}>
                  {settings.page}
                </Button>
              )}
              {addStep[provider]}
            </Flex>
          ),
        },
        {
          title: 'Approve it here',
          content: (
            <Flex vertical gap={token.marginSM}>
              {current === 1 && <Waiting text={`Waiting for ${name} to connect…`} />}
              {pairings.map((approval) => (
                <McpApprovalItem key={approval.id} approval={approval} onDecide={onDecide} />
              ))}
            </Flex>
          ),
        },
      ]}
    />
  );
};

export default McpRemoteSteps;

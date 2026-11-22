import React, { useState } from 'react';
import { Button, Card, Flex, Result, Segmented, Typography, theme } from 'antd';
import { ApiOutlined } from '@ant-design/icons';
import { RiOpenaiFill } from 'react-icons/ri';
import { SiClaude } from 'react-icons/si';
import type { McpApprovalRequest, McpClientGrant, McpStatus } from '../../../common/mcp';
import type { ApprovalDecision } from './McpApprovalItem';
import ClaudeDesktopSetup from './ClaudeDesktopSetup';
import McpRemoteSteps, { type RemoteProvider } from './McpRemoteSteps';
import { getClientBrand } from './clientBrand';

const { Text } = Typography;

type Provider = 'desktop' | RemoteProvider;

interface McpConnectOptionsProps {
  status: McpStatus;
  /** Connection requests waiting for approval. */
  pairings: McpApprovalRequest[];
  /** A client that connected through a link or key while this was open. */
  connected?: McpClientGrant;
  busy: boolean;
  onEnableRemote: () => void;
  onDecide: (approval: McpApprovalRequest, decision: ApprovalDecision) => Promise<void>;
  onCreateAccessKey: () => void;
  onDone?: () => void;
}

const claude = <SiClaude style={{ color: getClientBrand('claude').color }} />;

const OPTIONS: { value: Provider; label: string; icon: React.ReactNode }[] = [
  { value: 'desktop', label: 'Claude Desktop', icon: claude },
  { value: 'claude', label: 'Claude web', icon: claude },
  { value: 'chatgpt', label: 'ChatGPT', icon: <RiOpenaiFill /> },
  { value: 'other', label: 'Other apps', icon: <ApiOutlined /> },
];

/** How to start using it once connected, per app. */
const NEXT: Record<Provider, string> = {
  desktop: 'Start a new chat and ask away.',
  claude: 'In a new chat, click + → Connectors and turn on JNbot.',
  chatgpt: 'In a new chat, type @ and pick JNbot.',
  other: 'Start a new chat and ask away.',
};

/** Pick your AI app, then follow its steps. Claude Desktop is one click; the rest use a link. */
const McpConnectOptions: React.FC<McpConnectOptionsProps> = ({ connected, onDone, ...props }) => {
  const { token } = theme.useToken();
  const { status } = props;
  const [provider, setProvider] = useState<Provider>(status.claudeDesktop?.available ? 'desktop' : 'claude');

  if (connected) {
    return (
      <Card>
        <Result
          status="success"
          title={`${connected.name} is connected`}
          subTitle={NEXT[provider]}
          extra={
            onDone && (
              <Button type="primary" onClick={onDone}>
                Done
              </Button>
            )
          }
        />
      </Card>
    );
  }

  return (
    <Flex vertical gap={token.marginMD}>
      <Segmented<Provider>
        block
        size="large"
        value={provider}
        onChange={setProvider}
        options={OPTIONS}
      />
      <Card styles={{ body: { padding: token.paddingLG } }}>
        {provider === 'desktop' ? (
          <ClaudeDesktopSetup status={status} onDone={onDone} />
        ) : (
          <Flex vertical gap={token.marginMD}>
            {provider === 'chatgpt' && (
              <Text type="secondary">Needs a ChatGPT Business or Enterprise plan.</Text>
            )}
            <McpRemoteSteps key={provider} provider={provider} {...props} />
          </Flex>
        )}
      </Card>
    </Flex>
  );
};

export default McpConnectOptions;

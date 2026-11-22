import React, { useState } from 'react';
import { Button, Flex, Typography, theme } from 'antd';
import { CheckCircleFilled, DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import type { McpStatus } from '../../../common/mcp';
import useAppApi from '../../hooks/useAppApi';
import { refreshMcp } from '../../hooks/useMcp';
import { openUrl } from './McpRemoteSteps';

const { Text, Title } = Typography;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const Block: React.FC<{ title: string; text: string; children: React.ReactNode }> = ({ title, text, children }) => {
  const { token } = theme.useToken();
  return (
    <Flex vertical gap={token.marginLG} align="flex-start">
      <div>
        <Title level={5} style={{ marginTop: 0, marginBottom: token.marginXXS }}>
          {title}
        </Title>
        <Text type="secondary">{text}</Text>
      </div>
      <Flex gap={token.marginXS} wrap align="center">
        {children}
      </Flex>
    </Flex>
  );
};

/** One click: JNbot writes itself into Claude Desktop's settings, no sign-in or link needed. */
const ClaudeDesktopSetup: React.FC<{ status: McpStatus; onDone?: () => void }> = ({ status, onDone }) => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const [state, setState] = useState<'idle' | 'adding' | 'added' | 'restarting'>('idle');
  const desktop = status.claudeDesktop;

  const run = async (channel: string, next: typeof state, done: typeof state) => {
    setState(next);
    try {
      await window.ipcRenderer.get(channel);
      setState(done);
      return true;
    } catch (error) {
      message.error(errorText(error));
      setState(next === 'restarting' ? 'added' : 'idle');
      return false;
    }
  };

  if (!desktop?.available) {
    return (
      <Block
        title="Claude Desktop isn't on this computer"
        text="Install it and open it once. JNbot can then add itself in one click."
      >
        <Button type="primary" icon={<DownloadOutlined />} onClick={() => openUrl('https://claude.ai/download')}>
          Download Claude
        </Button>
        <Button onClick={() => void refreshMcp()}>Check again</Button>
      </Block>
    );
  }

  if (state === 'added' || state === 'restarting') {
    return (
      <Block
        title="JNbot is added to Claude"
        text={
          desktop.canRestart
            ? 'Restart Claude to load it. Your chats stay as they are.'
            : 'Quit Claude completely, also from the tray, and open it again to load it.'
        }
      >
        {desktop.canRestart && (
          <Button
            type="primary"
            icon={<ReloadOutlined />}
            loading={state === 'restarting'}
            onClick={() =>
              void run('MCP_RESTART_CLAUDE_DESKTOP', 'restarting', 'added').then(
                (ok) => ok && message.success('Claude is restarting'),
              )
            }
          >
            Restart Claude
          </Button>
        )}
        {onDone && <Button onClick={onDone}>Done</Button>}
      </Block>
    );
  }

  return (
    <Block title="Add JNbot to Claude Desktop" text="No sign-in needed. Keep JNbot open while you chat.">
      <Button
        type="primary"
        size="large"
        loading={state === 'adding'}
        onClick={() => void run('MCP_INSTALL_CLAUDE_DESKTOP', 'adding', 'added')}
      >
        {desktop.clientId ? 'Add again' : 'Add to Claude'}
      </Button>
      {desktop.clientId && (
        <Text type="secondary">
          <CheckCircleFilled style={{ color: token.colorSuccess }} /> Already added
        </Text>
      )}
    </Block>
  );
};

export default ClaudeDesktopSetup;

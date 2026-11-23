import React, { useState } from 'react';
import { Badge, Button, Flex, Popover, Typography, theme } from 'antd';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { FaDiscord } from 'react-icons/fa';
import { LuSparkles } from 'react-icons/lu';
import { useNavigate } from 'react-router-dom';
import useMcp from '../../hooks/useMcp';
import { useSettingsStore, selectCanManageAccess } from '../../redux/settings';
import PromptExamples from '../mcp/PromptExamples';

const { Text } = Typography;

const DISCORD_URL = 'https://discord.gg/JNbGgypERe';
const PROMPTS = [
  'Why did my JNbot script stop working?',
  'How do I set up a chain in JNbot?',
  'Help me write a JNbot script for my server',
];

/** AI assistant section: things to ask once connected, otherwise the way to set it up. */
const AssistantHelp: React.FC<{ onOpenPage: () => void }> = ({ onOpenPage }) => {
  const { token } = theme.useToken();
  const { snapshot } = useMcp();
  const client = snapshot.clients[0];

  if (client && snapshot.status.enabled) {
    return (
      <Flex vertical gap={token.marginXS}>
        <Text strong>Ask {client.name}</Text>
        <PromptExamples prompts={PROMPTS} />
      </Flex>
    );
  }

  return (
    <Button
      block
      icon={<LuSparkles />}
      onClick={onOpenPage}
      style={{ height: 'auto', padding: token.paddingSM, justifyContent: 'flex-start', textAlign: 'start' }}
    >
      <Flex vertical>
        <Text strong>{client ? 'Turn on AI assistant' : 'Set up AI assistant'}</Text>
        <Text type="secondary" style={{ whiteSpace: 'normal' }}>
          Answers your questions and writes or fixes scripts for you
        </Text>
      </Flex>
    </Button>
  );
};

/** Top bar help: the AI assistant (MCP) first, Discord as the fallback. Badges pending AI approvals. */
const HelpNavButton: React.FC<{ style: React.CSSProperties }> = ({ style }) => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { snapshot } = useMcp();
  const canManageAccess = useSettingsStore(selectCanManageAccess);
  const [open, setOpen] = useState(false);
  const showAssistant = !window.web || canManageAccess;
  const pending = showAssistant
    ? snapshot.approvals.filter(({ status }) => status === 'pending').length
    : 0;

  const openAssistantPage = () => {
    setOpen(false);
    navigate('/mcp');
  };

  const content = (
    <Flex vertical gap={token.marginSM} style={{ width: 300 }}>
      {pending > 0 && (
        <Button type="primary" block onClick={openAssistantPage}>
          {pending === 1 ? '1 AI action waits for approval' : `${pending} AI actions wait for approval`}
        </Button>
      )}
      {showAssistant && <AssistantHelp onOpenPage={openAssistantPage} />}
      <Button block type="text" icon={<FaDiscord />} href={DISCORD_URL} target={window.web ? '_blank' : undefined}>
        Ask on Discord
      </Button>
    </Flex>
  );

  return (
    <Popover open={open} onOpenChange={setOpen} trigger="click" placement="bottomRight" content={content}>
      <Badge count={pending} size="small" offset={[-4, 4]}>
        <Button shape="circle" variant="text" icon={<QuestionCircleOutlined />} style={style} aria-label="Help" />
      </Badge>
    </Popover>
  );
};

export default HelpNavButton;

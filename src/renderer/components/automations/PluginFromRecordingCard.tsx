import { Button, Card, Flex, Typography, theme } from 'antd';
import { CopyOutlined, ThunderboltOutlined } from '@ant-design/icons';
import useAppApi from '../../hooks/useAppApi';
import useMcp from '../../hooks/useMcp';

const { Text } = Typography;

/** What to say to the AI assistant to turn this recording into a plugin. */
export const pluginFromRecordingPrompt = (name: string) =>
  `Make a JNbot plugin from my recording "${name}".`;

interface PluginFromRecordingCardProps {
  name: string;
  onSetUp: () => void;
}

/** The way to a plugin that does the recorded task anywhere: ask the connected AI assistant. */
export default function PluginFromRecordingCard({
  name,
  onSetUp,
}: PluginFromRecordingCardProps) {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const { snapshot } = useMcp();
  const connected = snapshot.status.enabled && snapshot.clients.length > 0;

  const copy = async () => {
    await navigator.clipboard.writeText(pluginFromRecordingPrompt(name));
    message.success('Copied. Paste it into your AI assistant.');
  };

  return (
    <Card
      title={
        <Flex align="center" gap={token.marginXS}>
          <ThunderboltOutlined style={{ color: token.colorPrimary }} />
          Make it a plugin
        </Flex>
      }
      style={{ borderColor: token.colorBorderSecondary }}
    >
      <Flex vertical gap={token.marginSM}>
        <Text type="secondary">
          Your AI assistant writes a plugin that does this task anywhere, not
          just where you recorded it.
        </Text>
        {connected ? (
          <Button block icon={<CopyOutlined />} onClick={() => void copy()}>
            Copy prompt
          </Button>
        ) : (
          <Flex gap={token.marginXS} wrap>
            <Button type="primary" ghost onClick={onSetUp}>
              Connect an AI assistant
            </Button>
            <Button
              type="text"
              icon={<CopyOutlined />}
              onClick={() => void copy()}
            >
              Copy prompt
            </Button>
          </Flex>
        )}
      </Flex>
    </Card>
  );
}

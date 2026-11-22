import { useState } from 'react';
import { Button, Flex, Segmented, Typography, theme } from 'antd';
import { useNavigate } from 'react-router-dom';
import type { BuildSpec } from 'common/builder/spec';
import useLlm from '../../hooks/useLlm';
import useMcp from '../../hooks/useMcp';
import PromptExamples from '../mcp/PromptExamples';
import BuildPrompt from './BuildPrompt';

const { Text } = Typography;

const PROMPTS = ['Build a dragon statue on a mossy rock in JNbot', 'Build a floating island with a cottage in JNbot'];

/** Designing through a connected AI assistant (MCP): its builds land on this page. */
const AssistantHint = () => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { snapshot } = useMcp();
  const client = snapshot.clients[0];
  const ready = client && snapshot.status.enabled;

  return (
    <Flex vertical gap={token.marginXS}>
      <Text type="secondary">
        {ready
          ? `Ask ${client.name} for any build. It shows up here, ready to export.`
          : 'Describe any build to Claude, ChatGPT or another AI assistant. It shows up here, ready to export.'}
      </Text>
      {ready ? (
        <PromptExamples prompts={PROMPTS} />
      ) : (
        <Button type="primary" onClick={() => navigate('/mcp')} style={{ alignSelf: 'flex-start' }}>
          {client ? 'Turn on AI access' : 'Connect Claude for free'}
        </Button>
      )}
    </Flex>
  );
};

type Props = {
  spec?: BuildSpec;
  onSpec: (spec: BuildSpec) => void;
};

/** How to get an AI to design builds: your own assistant by default, the built-in AI when set up. */
const BuildAssistant = ({ spec, onSpec }: Props) => {
  const { token } = theme.useToken();
  const { configured } = useLlm();
  const [source, setSource] = useState<'assistant' | 'builtin'>('assistant');

  return (
    <Flex vertical gap={token.marginXS} style={{ padding: token.paddingXS }}>
      {configured && (
        <Segmented
          size="small"
          value={source}
          onChange={setSource}
          options={[
            { value: 'assistant', label: 'Your AI assistant' },
            { value: 'builtin', label: 'Built-in AI' },
          ]}
          style={{ alignSelf: 'flex-start' }}
        />
      )}
      {configured && source === 'builtin' ? <BuildPrompt spec={spec} onSpec={onSpec} /> : <AssistantHint />}
    </Flex>
  );
};

export default BuildAssistant;

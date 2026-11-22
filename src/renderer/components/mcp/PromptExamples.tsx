import React from 'react';
import { Button, Flex, theme } from 'antd';
import { CopyOutlined } from '@ant-design/icons';
import useAppApi from '../../hooks/useAppApi';

/** Things to say to an AI assistant; clicking one copies it. */
const PromptExamples: React.FC<{ prompts: string[] }> = ({ prompts }) => {
  const { token } = theme.useToken();
  const { message } = useAppApi();

  const copy = async (prompt: string) => {
    await navigator.clipboard.writeText(prompt);
    message.success('Copied. Paste it into your chat.');
  };

  return (
    <Flex vertical gap={token.marginXXS}>
      {prompts.map((prompt) => (
        <Button
          key={prompt}
          type="text"
          block
          icon={<CopyOutlined style={{ color: token.colorTextTertiary }} />}
          iconPlacement="end"
          onClick={() => void copy(prompt)}
          style={{
            height: 'auto',
            justifyContent: 'space-between',
            textAlign: 'start',
            whiteSpace: 'normal',
            padding: `${token.paddingXS}px ${token.paddingSM}px`,
            background: token.colorFillQuaternary,
          }}
        >
          {prompt}
        </Button>
      ))}
    </Flex>
  );
};

export default PromptExamples;

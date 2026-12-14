import React from 'react';
import { Flex, theme } from 'antd';
import McpVideo from './McpVideo';
import FeatureWelcome, { ChatBubble, type ChatMessage } from '../other/FeatureWelcome';

const CHAT: ChatMessage[] = [
  { from: 'you', text: 'How are my bots doing?' },
  {
    from: 'other',
    tool: 'Checked 4 bots',
    text: '3 of 4 are online. Farmer_2 was kicked 10 minutes ago. Reconnect it?',
  },
  { from: 'you', text: 'Yes, and start the farm script on all of them.' },
  { from: 'other', tool: 'Started 4 scripts', text: 'Done. All 4 bots are online and farming.' },
];

/** Shown before anything is connected: what chatting with your bots looks like, and one way in. */
const McpWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const { token } = theme.useToken();
  return (
    <FeatureWelcome
      title="Chat with your bots"
      description="Connect an AI assistant and run JNbot in your own words. You decide what it may do."
      note="Free with Claude. Also works with ChatGPT and other AI apps."
      onStart={onStart}
      extra={<McpVideo />}
    >
      <Flex vertical gap={token.marginLG}>
        {CHAT.map((message, index) => (
          <ChatBubble key={index} {...message} />
        ))}
      </Flex>
    </FeatureWelcome>
  );
};

export default McpWelcome;

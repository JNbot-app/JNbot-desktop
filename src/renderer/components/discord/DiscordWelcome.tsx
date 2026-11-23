import React from 'react';
import { Avatar, Flex, Typography, theme } from 'antd';
import { FaDiscord } from 'react-icons/fa';
import FeatureWelcome from '../other/FeatureWelcome';

const { Text } = Typography;

const CHAT = [
  { from: 'You', command: '/ask', text: 'is everyone online?' },
  { from: 'JNbot', text: '3 of 4 bots are online. Farmer_2 was kicked.' },
  { from: 'You', command: '/run-script', text: 'farm' },
  { from: 'JNbot', text: 'Started farm on 4 bots.' },
];

/** A Discord-style message: avatar, name, text. */
const Message: React.FC<(typeof CHAT)[number]> = ({ from, command, text }) => {
  const { token } = theme.useToken();
  const bot = from === 'JNbot';
  return (
    <Flex gap={token.marginSM} align="flex-start">
      <Avatar
        icon={bot ? <FaDiscord style={{ verticalAlign: -3 }} /> : undefined}
        style={{
          flex: 'none',
          background: bot ? token.colorPrimary : token.colorFillSecondary,
          color: bot ? token.colorTextLightSolid : token.colorText,
        }}
      >
        {from[0]}
      </Avatar>
      <Flex vertical>
        <Text strong>{from}</Text>
        <Text style={{ fontSize: token.fontSizeLG }}>
          {command && <Text style={{ fontSize: token.fontSizeLG, color: token.colorPrimary }}>{command} </Text>}
          {text}
        </Text>
      </Flex>
    </Flex>
  );
};

const DiscordWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const { token } = theme.useToken();
  return (
    <FeatureWelcome
      title="Run your bots from Discord"
      description="Add your own bot to your Discord server. Check on your bots and start scripts with simple commands, from anywhere. You choose who may use it."
      onStart={onStart}
    >
      <Flex vertical gap={token.marginLG}>
        {CHAT.map((message) => (
          <Message key={message.text} {...message} />
        ))}
      </Flex>
    </FeatureWelcome>
  );
};

export default DiscordWelcome;

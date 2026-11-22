import React from 'react';
import { Button, Card, Col, Flex, Row, Typography, theme } from 'antd';
import { ArrowRightOutlined } from '@ant-design/icons';
import { LuSparkles } from 'react-icons/lu';

const { Title, Text, Paragraph } = Typography;

type Message = { from: 'you' | 'ai'; text: string; tool?: string };

const CHAT: Message[] = [
  { from: 'you', text: 'How are my bots doing?' },
  {
    from: 'ai',
    tool: 'Checked 4 bots',
    text: '3 of 4 are online. Farmer_2 was kicked 10 minutes ago. Reconnect it?',
  },
  { from: 'you', text: 'Yes, and start the farm script on all of them.' },
  { from: 'ai', tool: 'Started 4 scripts', text: 'Done. All 4 bots are online and farming.' },
];

const Bubble: React.FC<Message> = ({ from, text, tool }) => {
  const { token } = theme.useToken();
  const you = from === 'you';
  return (
    <Flex vertical align={you ? 'flex-end' : 'flex-start'} gap={token.marginXXS}>
      {tool && (
        <Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          <LuSparkles style={{ verticalAlign: -2, marginInlineEnd: token.marginXXS }} />
          {tool}
        </Text>
      )}
      <div
        style={{
          maxWidth: '85%',
          padding: `${token.paddingSM}px ${token.padding}px`,
          borderRadius: token.borderRadiusLG,
          fontSize: token.fontSizeLG,
          lineHeight: token.lineHeightLG,
          background: you ? token.colorPrimary : token.colorFillQuaternary,
          color: you ? token.colorTextLightSolid : token.colorText,
        }}
      >
        {text}
      </div>
    </Flex>
  );
};

/** Shown before anything is connected: what chatting with your bots looks like, and one way in. */
const McpWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const { token } = theme.useToken();
  return (
    <Row
      gutter={[token.marginXXL, token.marginXL]}
      align="middle"
      style={{ maxWidth: 1080, margin: '0 auto', paddingBlock: token.paddingXL }}
    >
      <Col xs={24} lg={10}>
        <Title level={2} style={{ marginTop: 0 }}>
          Chat with your bots
        </Title>
        <Paragraph type="secondary" style={{ fontSize: token.fontSizeLG, marginBottom: token.marginXL }}>
          Connect an AI assistant and run JNbot in your own words. You decide what it may do.
        </Paragraph>
        <Flex vertical align="flex-start" gap={token.marginSM}>
          <Button type="primary" size="large" icon={<ArrowRightOutlined />} iconPlacement="end" onClick={onStart}>
            Get started
          </Button>
          <Text type="secondary">Free with Claude. Also works with ChatGPT and other AI apps.</Text>
        </Flex>
      </Col>
      <Col xs={24} lg={14}>
        <Card styles={{ body: { padding: token.paddingXL } }}>
          <Flex vertical gap={token.marginLG}>
            {CHAT.map((message) => (
              <Bubble key={message.text} {...message} />
            ))}
          </Flex>
        </Card>
      </Col>
    </Row>
  );
};

export default McpWelcome;

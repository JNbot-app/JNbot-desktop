import React, { useState } from 'react';
import { Avatar, Button, Card, Col, Flex, Row, Typography, theme } from 'antd';
import { ArrowRightOutlined } from '@ant-design/icons';
import { LuSparkles } from 'react-icons/lu';

const { Title, Text, Paragraph } = Typography;

type Props = {
  title: string;
  description: string;
  /** Short line under the button. */
  note?: string;
  action?: string;
  onStart: () => void;
  /** Shown under the button, e.g. a video. */
  extra?: React.ReactNode;
  /** A small example of the feature in use. */
  children: React.ReactNode;
};

/** First-run page for a feature: what using it looks like, and one way in. */
const FeatureWelcome: React.FC<Props> = ({ title, description, note, action = 'Get started', onStart, extra, children }) => {
  const { token } = theme.useToken();
  return (
    <Row
      gutter={[token.marginXXL, token.marginXL]}
      align="middle"
      style={{ maxWidth: 1080, margin: '0 auto', paddingBlock: token.paddingXL }}
    >
      <Col xs={24} lg={10}>
        <Title level={2} style={{ marginTop: 0 }}>
          {title}
        </Title>
        <Paragraph type="secondary" style={{ fontSize: token.fontSizeLG, marginBottom: token.marginXL }}>
          {description}
        </Paragraph>
        <Flex vertical align="flex-start" gap={token.marginSM}>
          <Button type="primary" size="large" icon={<ArrowRightOutlined />} iconPlacement="end" onClick={onStart}>
            {action}
          </Button>
          {note && <Text type="secondary">{note}</Text>}
        </Flex>
        {extra && <div style={{ marginTop: token.marginXL }}>{extra}</div>}
      </Col>
      <Col xs={24} lg={14}>
        <Card styles={{ body: { padding: token.paddingXL } }}>{children}</Card>
      </Col>
    </Row>
  );
};

export type ChatMessage = { from: 'you' | 'other'; text: React.ReactNode; tool?: string };

/** A chat message; yours on the right, the other side on the left. */
export const ChatBubble: React.FC<ChatMessage> = ({ from, text, tool }) => {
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

/** One player or bot in an example list: head, name, a status line and an optional action. */
export const PlayerRow: React.FC<{ name: string; status: React.ReactNode; extra?: React.ReactNode }> = ({
  name,
  status,
  extra,
}) => {
  const { token } = theme.useToken();
  return (
    <Flex align="center" gap={token.marginSM}>
      <Avatar shape="square" style={{ background: token.colorFillSecondary, color: token.colorText, flex: 'none' }}>
        {name[0]}
      </Avatar>
      <Flex vertical style={{ flex: 1, minWidth: 0 }}>
        <Text strong>{name}</Text>
        <Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          {status}
        </Text>
      </Flex>
      {extra}
    </Flex>
  );
};

/**
 * Whether to show a feature's welcome page. It shows while `needed`, until "Get started" is clicked.
 * With a `rememberKey`, that click is remembered, so it only ever shows once.
 */
export const useWelcome = (needed: boolean, rememberKey?: string) => {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return !!rememberKey && localStorage.getItem(`welcome.${rememberKey}`) === '1';
    } catch {
      return false;
    }
  });
  const dismiss = () => {
    setDismissed(true);
    try {
      if (rememberKey) localStorage.setItem(`welcome.${rememberKey}`, '1');
    } catch {
      // Storage can be unavailable; the welcome then shows again next time.
    }
  };
  return [needed && !dismissed, dismiss] as const;
};

export default FeatureWelcome;

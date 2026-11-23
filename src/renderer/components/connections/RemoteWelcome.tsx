import React from 'react';
import { Badge, Button, Flex, Typography, theme } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import FeatureWelcome, { PlayerRow } from '../other/FeatureWelcome';

const { Text } = Typography;

const BOTS = [
  { name: 'Farmer_1', online: true },
  { name: 'Farmer_2', online: false },
  { name: 'Miner_1', online: true },
];

/** JNbot opened in a browser on another computer, still running on your own PC. */
const Browser = () => {
  const { token } = theme.useToken();
  return (
    <div style={{ border: `1px solid ${token.colorBorder}`, borderRadius: token.borderRadiusLG, overflow: 'hidden' }}>
      <Flex
        align="center"
        gap={token.marginSM}
        style={{ padding: token.paddingXS, background: token.colorFillQuaternary }}
      >
        <Flex gap={token.marginXXS}>
          {[token.colorError, token.colorWarning, token.colorSuccess].map((color) => (
            <span key={color} style={{ width: 10, height: 10, borderRadius: '50%', background: color }} />
          ))}
        </Flex>
        <Text
          type="secondary"
          style={{
            flex: 1,
            padding: `0 ${token.paddingSM}px`,
            borderRadius: token.borderRadius,
            background: token.colorBgContainer,
            fontSize: token.fontSizeSM,
          }}
        >
          <LockOutlined /> Your private link
        </Text>
      </Flex>
      <Flex vertical gap={token.marginMD} style={{ padding: token.paddingLG }}>
        <Badge status="success" text={<Text strong>Running on Home PC</Text>} />
        {BOTS.map(({ name, online }) => (
          <PlayerRow
            key={name}
            name={name}
            status={online ? 'Online' : 'Kicked'}
            extra={!online && <Button size="small" type="primary">Reconnect</Button>}
          />
        ))}
      </Flex>
    </div>
  );
};

const RemoteWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => (
  <FeatureWelcome
    title="Use JNbot from any browser"
    description="Open JNbot on another computer, like a laptop at school or work, and control the bots running on your own PC. Only people you give a link can connect."
    onStart={onStart}
  >
    <Browser />
  </FeatureWelcome>
);

export default RemoteWelcome;

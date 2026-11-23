import React from 'react';
import { Avatar, Flex, Tag, Typography, theme } from 'antd';
import { ArrowRightOutlined, CloudServerOutlined, DesktopOutlined, RobotOutlined } from '@ant-design/icons';
import jnbotIcon from '../../assets/jnbot.png';
import FeatureWelcome from '../other/FeatureWelcome';

const { Text } = Typography;

const Node: React.FC<{ icon: React.ReactNode; label: string; children?: React.ReactNode }> = ({
  icon,
  label,
  children,
}) => {
  const { token } = theme.useToken();
  return (
    <Flex vertical align="center" gap={token.marginXS} style={{ width: 120 }}>
      <Avatar
        shape="square"
        size={56}
        icon={icon}
        style={{ background: token.colorFillSecondary, color: token.colorText }}
      />
      <Text strong>{label}</Text>
      {children}
    </Flex>
  );
};

/** Your Minecraft and your bots all reach the server through JNbot. */
const ProxyWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const { token } = theme.useToken();
  const arrow = <ArrowRightOutlined style={{ color: token.colorTextTertiary, marginTop: 20 }} />;
  return (
    <FeatureWelcome
      title="Play through JNbot"
      description="Join a server through JNbot instead of directly. Jump into any of your bots' accounts, switch between them without logging out, and use plugins that add extra features in game."
      onStart={onStart}
    >
      <Flex justify="center" align="flex-start" gap={token.marginSM}>
        <Node icon={<DesktopOutlined />} label="Your Minecraft" />
        {arrow}
        <Node icon={<img src={jnbotIcon} alt="" />} label="JNbot">
          {['Miner_1', 'Farmer_1'].map((name) => (
            <Tag key={name} icon={<RobotOutlined />} style={{ margin: 0 }}>
              {name}
            </Tag>
          ))}
        </Node>
        {arrow}
        <Node icon={<CloudServerOutlined />} label="Server" />
      </Flex>
    </FeatureWelcome>
  );
};

export default ProxyWelcome;

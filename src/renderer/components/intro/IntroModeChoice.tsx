import type { ReactNode } from 'react';
import { Flex, Typography, theme } from 'antd';
import { CheckCircleFilled } from '@ant-design/icons';
import VersionScene from '../mcLauncher/VersionScene';
import { useSettingsStore, updateAppSetting } from '../../redux/settings';

const { Text } = Typography;

type Token = ReturnType<typeof theme.useToken>['token'];

/** Simple mode in miniature: the world, a few big tabs and one big button. */
const SimplePreview = ({ token }: { token: Token }) => (
  <div style={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
    <VersionScene version="1.21.6" />
    <Flex gap={4} justify="center" style={{ position: 'absolute', top: 8, left: 0, right: 0 }}>
      {[true, false, false, false].map((on, i) => (
        <span key={i} style={{ width: 22, height: 8, borderRadius: 4, background: on ? token.colorPrimary : `${token.colorBgContainer}cc` }} />
      ))}
    </Flex>
    <span style={{ position: 'absolute', left: 10, bottom: 10, width: 64, height: 18, borderRadius: 6, background: token.colorPrimary }} />
  </div>
);

/** The standard app in miniature: a side bar, and lists of everything. */
const StandardPreview = ({ token }: { token: Token }) => (
  <Flex style={{ height: '100%', background: token.colorBgLayout }}>
    <Flex vertical gap={5} style={{ width: 34, padding: 6, background: token.colorBgContainer }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} style={{ height: 6, borderRadius: 3, background: i === 1 ? token.colorPrimary : token.colorFillSecondary }} />
      ))}
    </Flex>
    <Flex vertical gap={5} style={{ flex: 1, padding: 8 }}>
      <Flex gap={5}>
        {[0, 1, 2].map((i) => (
          <span key={i} style={{ flex: 1, height: 22, borderRadius: 4, background: token.colorFillSecondary }} />
        ))}
      </Flex>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} style={{ height: 8, borderRadius: 3, width: `${90 - i * 12}%`, background: token.colorFillTertiary }} />
      ))}
    </Flex>
  </Flex>
);

const Mode = ({ active, preview, title, text, onClick }: { active: boolean; preview: ReactNode; title: string; text: string; onClick: () => void }) => {
  const { token } = theme.useToken();
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        flex: 1,
        minWidth: 0,
        padding: 0,
        textAlign: 'start',
        cursor: 'pointer',
        fontFamily: 'inherit',
        color: token.colorText,
        overflow: 'hidden',
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
        border: `2px solid ${active ? token.colorPrimary : token.colorBorderSecondary}`,
        transition: `border-color ${token.motionDurationMid}`,
      }}
    >
      <div style={{ height: 96, borderBottom: `1px solid ${token.colorBorderSecondary}` }}>{preview}</div>
      <Flex vertical gap={2} style={{ padding: token.paddingSM }}>
        <Flex align="center" justify="space-between">
          <Text strong>{title}</Text>
          {active && <CheckCircleFilled style={{ color: token.colorPrimary }} />}
        </Flex>
        <Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          {text}
        </Text>
      </Flex>
    </button>
  );
};

/** Pick how JNbot looks: simple (big buttons over a living world) or standard (every tool). */
const IntroModeChoice = () => {
  const { token } = theme.useToken();
  const simple = useSettingsStore((s) => s.appSettings?.simpleMode === true);
  return (
    <Flex vertical gap={token.marginXS}>
      <Flex gap={token.marginSM}>
        <Mode
          active={simple}
          preview={<SimplePreview token={token} />}
          title="Simple"
          text="Big buttons, your bots walking around in a pixel world. Start a plugin in one tap."
          onClick={() => updateAppSetting('simpleMode', true)}
        />
        <Mode
          active={!simple}
          preview={<StandardPreview token={token} />}
          title="Standard"
          text="Every tool and setting: editors, automations, proxies and more."
          onClick={() => updateAppSetting('simpleMode', false)}
        />
      </Flex>
      <Text type="secondary" style={{ fontSize: token.fontSizeSM, textAlign: 'center' }}>
        You can switch any time in Settings.
      </Text>
    </Flex>
  );
};

export default IntroModeChoice;

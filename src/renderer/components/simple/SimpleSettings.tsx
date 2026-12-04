import React from 'react';
import { Flex, Switch, Typography, theme } from 'antd';
import { Themes } from '../../../common/CommonEnums';
import { useSettingsStore, updateAppSetting } from '../../redux/settings';
import useApp from '../../hooks/useApp';
import { Press, Sheet } from './ui';

const label = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The few settings simple mode needs: look, motion, and the way back to the full app. */
const SimpleSettings: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { token } = theme.useToken();
  const { setTheme } = useApp();
  const current = useSettingsStore((s) => s.appSettings?.theme);
  const reduceMotion = useSettingsStore((s) => s.appSettings?.reduceMotion === true);

  return (
    <Sheet open={open} onClose={onClose} title="Settings" width={480}>
      <Flex vertical gap={token.marginXL}>
        <Flex wrap gap={token.marginXS}>
          {Object.values(Themes).map((t) => (
            <Press key={t} size={40} tone={t === current ? 'primary' : 'soft'} aria-pressed={t === current} onClick={() => setTheme(t)}>
              {label(t)}
            </Press>
          ))}
        </Flex>
        <Flex align="center" justify="space-between">
          <Typography.Text style={{ fontSize: 15 }}>Less motion</Typography.Text>
          <Switch checked={reduceMotion} onChange={(v) => updateAppSetting('reduceMotion', v)} />
        </Flex>
        <Press block tone="soft" size={48} onClick={() => updateAppSetting('simpleMode', false)}>
          Switch to the full app
        </Press>
      </Flex>
    </Sheet>
  );
};

export default SimpleSettings;

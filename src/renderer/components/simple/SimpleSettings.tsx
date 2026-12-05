import React from 'react';
import { Flex, Input, Switch, Typography, theme } from 'antd';
import { useSettingsStore, updateAppSetting } from '../../redux/settings';
import { Press, Sheet } from './ui';
import WorldPicker from './world/WorldPicker';

/** A text setting saved when you leave the field or press Enter. */
const TextSetting: React.FC<{ setting: 'ip' | 'port'; placeholder: string; style?: React.CSSProperties }> = ({ setting, placeholder, style }) => {
  const value = useSettingsStore((s) => String(s.appSettings?.[setting] ?? ''));
  const save = (e: React.SyntheticEvent<HTMLInputElement>) => {
    const next = e.currentTarget.value.trim();
    if (next !== value) updateAppSetting(setting, setting === 'port' ? Number(next) || 25565 : next);
  };
  return <Input key={value} size="large" defaultValue={value} placeholder={placeholder} onBlur={save} onPressEnter={save} style={style} />;
};

/** The few settings simple mode needs: the server, the world, motion and the way back to the full app. */
const SimpleSettings: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { token } = theme.useToken();
  const reduceMotion = useSettingsStore((s) => s.appSettings?.reduceMotion === true);

  return (
    <Sheet open={open} onClose={onClose} title="Settings" width={560}>
      <Flex vertical gap={token.marginXL}>
        <Flex vertical gap={token.marginSM}>
          <Typography.Text style={{ fontSize: 15 }}>Server</Typography.Text>
          <Flex gap={token.marginSM}>
            <TextSetting setting="ip" placeholder="Server IP" style={{ flex: 1 }} />
            <TextSetting setting="port" placeholder="25565" style={{ width: 110 }} />
          </Flex>
        </Flex>
        <Flex vertical gap={token.marginSM}>
          <Typography.Text style={{ fontSize: 15 }}>World</Typography.Text>
          <WorldPicker />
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

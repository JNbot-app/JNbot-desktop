import React from 'react';
import { Segmented, Tooltip } from 'antd';
import { LuLayoutDashboard, LuLeaf } from 'react-icons/lu';
import { useSettingsStore, updateAppSetting } from '../../redux/settings';

/** Switches between simple and standard mode, from either top bar. `iconOnly` for narrow windows. */
const ModeSwitch: React.FC<{ size?: 'small' | 'middle' | 'large'; iconOnly?: boolean }> = ({ size = 'small', iconOnly }) => {
  const simple = useSettingsStore((s) => s.appSettings?.simpleMode === true);
  const option = (value: string, label: string, icon: React.ReactNode) => ({
    value,
    icon,
    label: iconOnly ? undefined : label,
    title: label,
  });
  return (
    <Tooltip title={iconOnly ? undefined : 'Switch between simple and standard mode'} mouseEnterDelay={0.6}>
      <Segmented
        className="no-drag"
        size={size}
        value={simple ? 'simple' : 'standard'}
        onChange={(v) => updateAppSetting('simpleMode', v === 'simple')}
        options={[option('simple', 'Simple', <LuLeaf />), option('standard', 'Standard', <LuLayoutDashboard />)]}
      />
    </Tooltip>
  );
};

export default ModeSwitch;

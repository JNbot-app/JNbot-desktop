import { FC } from 'react';
import { Button, Tooltip } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import { EXTENSION_OPTIONS_TAB, type ExtensionOptionsPanelData } from '../other/botSideBar/panelTabs';
import { useExtensionSurfaces } from './useExtensionSurfaces';

/** Opens the options of the active profile's UI extension; hidden when it has none. */
const ExtensionOptionsButton: FC = () => {
  const { pluginId, name, config } = useExtensionSurfaces();
  const { setPanel } = usePanelContext();
  if (!pluginId || !config) return null;
  const data: ExtensionOptionsPanelData = { pluginId, name: name || 'Options', config };
  return (
    <Tooltip title="Options">
      <Button
        type="text"
        size="small"
        icon={<SettingOutlined />}
        aria-label="Options"
        onClick={() => setPanel({ active: true, tab: EXTENSION_OPTIONS_TAB, data })}
      />
    </Tooltip>
  );
};

export default ExtensionOptionsButton;

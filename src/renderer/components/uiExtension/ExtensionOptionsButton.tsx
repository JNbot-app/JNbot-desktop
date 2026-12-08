import type { FC } from 'react';
import { Button, Tooltip } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import type { UiExtensionInfo } from 'common/uiExtension';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import { EXTENSION_OPTIONS_TAB, type ExtensionOptionsPanelData } from '../other/botSideBar/panelTabs';

/** Opens the options of a UI extension; hidden when it has none. */
const ExtensionOptionsButton: FC<{ extension: UiExtensionInfo }> = ({ extension }) => {
  const { setPanel } = usePanelContext();
  const { pluginId, title, config } = extension;
  if (!config) return null;
  const data: ExtensionOptionsPanelData = { pluginId, name: title, config };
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

import type { FC } from 'react';
import { Button, Tooltip, type ButtonProps } from 'antd';
import { EyeInvisibleOutlined, EyeOutlined } from '@ant-design/icons';
import { usePluginActions } from '../macros/usePluginActions';
import { useExtensionEnabled } from './useExtensions';

/** Shows or hides a UI extension on the active profile; `compact` is an icon button. */
const ExtensionToggle: FC<{ pluginId: string; compact?: boolean } & Pick<ButtonProps, 'type' | 'size'>> = ({
  pluginId,
  compact,
  ...button
}) => {
  const enabled = useExtensionEnabled(pluginId);
  const { setExtension } = usePluginActions();
  const label = enabled ? 'Hide on this profile' : 'Show on this profile';
  return (
    <Tooltip title={compact ? label : undefined}>
      <Button
        {...button}
        icon={enabled ? <EyeInvisibleOutlined /> : <EyeOutlined />}
        aria-label={label}
        onClick={() => setExtension(pluginId, !enabled)}
      >
        {!compact && label}
      </Button>
    </Tooltip>
  );
};

export default ExtensionToggle;

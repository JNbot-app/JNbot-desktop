import React, { useEffect } from 'react';
import { Avatar, Button, Divider, Flex, Tooltip, theme } from 'antd';
import { PlusOutlined, SettingOutlined } from '@ant-design/icons';
import { modLoader, type LauncherInstallation } from '../../../common/launcher';
import { useInstallationMods } from '../../hooks/useInstallationMods';
import { searchMods } from './modrinthCache';

const SHOWN = 5;

interface InstallationDockProps {
  installation: LauncherInstallation;
  onOpenMods: () => void;
  onOpenSettings: () => void;
}

/** The installation's mod icons, a + to add mods and a gear for its settings. */
const InstallationDock: React.FC<InstallationDockProps> = ({
  installation,
  onOpenMods,
  onOpenSettings,
}) => {
  const { token } = theme.useToken();
  const { mods, modpacks } = useInstallationMods(installation);
  const items = [...modpacks, ...mods];
  const loader = modLoader(installation.launcherFlags);
  const canMod = !!loader;

  // Load the mods panel's list ahead of time, so it opens filled.
  useEffect(() => {
    if (loader) searchMods(installation.version, loader, '').promise.catch(() => undefined);
  }, [installation.version, loader]);
  const tile = { width: 44, height: 44, borderRadius: token.borderRadius };

  return (
    <Flex
      align="center"
      gap={token.marginXS}
      style={{
        padding: token.paddingXS,
        borderRadius: token.borderRadiusLG,
        background: `${token.colorBgContainer}cc`,
        backdropFilter: 'blur(12px)',
        border: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      {canMod && (
        <>
          {items.slice(0, SHOWN).map((mod) => (
            <Tooltip key={mod.id} title={mod.name}>
              <Avatar shape="square" src={mod.iconUrl} style={tile}>
                {mod.name[0]}
              </Avatar>
            </Tooltip>
          ))}
          {items.length > SHOWN && (
            <Tooltip title={items.slice(SHOWN).map((m) => m.name).join(', ')}>
              <Avatar shape="square" style={{ ...tile, background: token.colorFillSecondary, color: token.colorTextSecondary }}>
                +{items.length - SHOWN}
              </Avatar>
            </Tooltip>
          )}
          <Tooltip title="Mods">
            <Button aria-label="Mods" type="dashed" icon={<PlusOutlined />} onClick={onOpenMods} style={tile} />
          </Tooltip>
          <Divider orientation="vertical" style={{ height: 28, marginInline: token.marginXXS }} />
        </>
      )}
      <Tooltip title="Installation settings">
        <Button
          aria-label="Installation settings"
          type="text"
          icon={<SettingOutlined style={{ fontSize: 18 }} />}
          onClick={onOpenSettings}
          style={tile}
        />
      </Tooltip>
    </Flex>
  );
};

export default InstallationDock;

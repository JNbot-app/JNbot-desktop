import React from 'react';
import { Button, Flex, Tooltip, theme } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import {
  FaBolt,
  FaCube,
  FaEye,
  FaFeatherAlt,
  FaHammer,
  FaMoon,
  FaPaw,
  FaRobot,
} from 'react-icons/fa';
import type { IconType } from 'react-icons';
import { MinecraftLauncherTypes } from '../../../common/CommonEnums';
import type { LauncherInstallation } from '../../../common/launcher';

const LOADER_ICONS: Record<MinecraftLauncherTypes, IconType> = {
  [MinecraftLauncherTypes.VANILLA]: FaCube,
  [MinecraftLauncherTypes.JNBOT_CLIENT]: FaRobot,
  [MinecraftLauncherTypes.FABRIC]: FaFeatherAlt,
  [MinecraftLauncherTypes.OPTIFINE]: FaEye,
  [MinecraftLauncherTypes.FORGE]: FaHammer,
  [MinecraftLauncherTypes.QUILT]: FaBolt,
  [MinecraftLauncherTypes.LABYMOD]: FaPaw,
  [MinecraftLauncherTypes.LUNAR]: FaMoon,
};

export const LoaderIcon: React.FC<{ flags: MinecraftLauncherTypes; size?: number }> = ({
  flags,
  size = 20,
}) => {
  const Icon = LOADER_ICONS[flags] ?? FaCube;
  return <Icon size={size} />;
};

interface InstallationRailProps {
  installations: LauncherInstallation[];
  selected: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
}

/** Square tiles to switch installation, like games in a game launcher. */
const InstallationRail: React.FC<InstallationRailProps> = ({
  installations,
  selected,
  onSelect,
  onAdd,
}) => {
  const { token } = theme.useToken();
  const tile: React.CSSProperties = {
    width: 52,
    height: 52,
    borderRadius: token.borderRadiusLG,
  };

  return (
    <Flex
      vertical
      align="center"
      gap={token.margin}
      style={{
        width: 80,
        flexShrink: 0,
        padding: `${token.paddingLG}px 0`,
        overflowY: 'auto',
        position: 'relative',
        background: `${token.colorBgContainer}d9`,
        backdropFilter: 'blur(12px)',
        borderRight: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      {installations.map((installation) => {
        const active = installation.id === selected;
        return (
          <Tooltip key={installation.id} title={installation.name} placement="right">
            <Button
              aria-label={installation.name}
              aria-pressed={active}
              type="text"
              onClick={() => onSelect(installation.id)}
              icon={<LoaderIcon flags={installation.launcherFlags} size={22} />}
              style={{
                ...tile,
                flexShrink: 0,
                color: active ? token.colorText : token.colorTextSecondary,
                background: active ? token.colorFillSecondary : token.colorFillQuaternary,
                border: `2px solid ${active ? token.colorPrimary : 'transparent'}`,
              }}
            />
          </Tooltip>
        );
      })}
      <Tooltip title="New installation" placement="right">
        <Button
          aria-label="New installation"
          type="dashed"
          icon={<PlusOutlined />}
          onClick={onAdd}
          style={{ ...tile, flexShrink: 0, background: 'transparent' }}
        />
      </Tooltip>
    </Flex>
  );
};

export default InstallationRail;

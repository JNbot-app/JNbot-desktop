import React from 'react';
import { Button, Flex, Tooltip, theme } from 'antd';
import { CaretRightFilled, FileTextOutlined, WarningFilled } from '@ant-design/icons';
import LaunchLogsModal from './LaunchLogsModal';
import CrashReportModal from './CrashReportModal';
import { useMinecraftLauncher } from '../../hooks/useMinecraftLauncher';
import type { LauncherState } from '../../hooks/launcherState';
import useAppApi from '../../hooks/useAppApi';

const LABELS: Partial<Record<LauncherState['kind'], string>> = {
  preparing: 'Preparing',
  starting: 'Starting',
};

interface PlayButtonProps {
  installationId: string;
  username: string;
  /** `large` is the launcher's hero button. */
  size?: 'default' | 'large';
}

/** Launches the installation; progress shows on the button itself. */
const PlayButton: React.FC<PlayButtonProps> = ({ installationId, username, size = 'large' }) => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const launcher = useMinecraftLauncher({ installationId, username, message });
  const { launchState, isLaunching } = launcher;
  const large = size === 'large';

  const label =
    launchState.kind === 'downloading'
      ? `${Math.round(launchState.percent)}%`
      : (isLaunching && LABELS[launchState.kind]) || 'Play';
  const percent = launchState.kind === 'downloading' ? launchState.percent : 0;

  return (
    <Flex gap={token.marginXS} align="stretch" style={large ? undefined : { width: '100%' }}>
      <Button
        type="primary"
        onClick={launcher.handlePlay}
        disabled={window.web || !username}
        loading={isLaunching && launchState.kind !== 'downloading'}
        icon={!isLaunching && <CaretRightFilled />}
        style={{
          flex: large ? undefined : 1,
          width: large ? 240 : undefined,
          height: large ? 64 : 40,
          fontSize: large ? 20 : 15,
          fontWeight: 700,
          letterSpacing: large ? 2 : 0.5,
          textTransform: 'uppercase',
          // Download progress fills the button from the left.
          backgroundImage: percent
            ? `linear-gradient(90deg, ${token.colorPrimaryActive} ${percent}%, transparent ${percent}%)`
            : undefined,
        }}
      >
        {label}
      </Button>
      {launchState.kind === 'failed' && (
        <Tooltip title={launchState.message}>
          <Button
            danger
            aria-label="Why it failed"
            icon={<WarningFilled />}
            onClick={launchState.crashInfo ? launcher.openCrashReport : launcher.openLogs}
            style={{ height: large ? 64 : 40, width: large ? 64 : 40 }}
          />
        </Tooltip>
      )}
      {launchState.kind !== 'idle' && launchState.kind !== 'failed' && (
        <Tooltip title="Launch log">
          <Button
            aria-label="Launch log"
            icon={<FileTextOutlined />}
            onClick={launcher.openLogs}
            style={{ height: large ? 64 : 40, width: large ? 64 : 40 }}
          />
        </Tooltip>
      )}
      <LaunchLogsModal
        open={launcher.isLogsOpen}
        onClose={launcher.closeLogs}
        snapshot={launcher.logsSnapshot}
        onClear={launcher.clearLogs}
      />
      <CrashReportModal
        open={launcher.isCrashReportOpen}
        crashInfo={launchState.kind === 'failed' ? (launchState.crashInfo ?? null) : null}
        onClose={launcher.closeCrashReport}
      />
    </Flex>
  );
};

export default PlayButton;

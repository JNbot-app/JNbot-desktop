import React from 'react';
import { Button, Flex, Form, Input, Popconfirm, Slider, Switch, theme } from 'antd';
import { DeleteOutlined, FolderOpenOutlined } from '@ant-design/icons';
import { DEFAULT_MAX_MEMORY_MB } from '../../../common/launcher';
import type { SelectDirectoryResult } from '../../../main/src/platform/PlatformAdapter';
import { useLauncherSettings } from '../../hooks/useLauncherSettings';

/** Side-panel settings of the selected installation. */
const InstallationPanel: React.FC = () => {
  const { token } = theme.useToken();
  const { launcher, installation, update, updateInstallation, removeInstallation } =
    useLauncherSettings();
  const edit = (patch: Parameters<typeof updateInstallation>[1]) =>
    updateInstallation(installation.id, patch);

  const chooseDirectory = async () => {
    const result = await window.ipcRenderer.get<SelectDirectoryResult>('SELECT_DIRECTORY');
    if (result?.path) update({ minecraftDirectory: result.path });
  };

  const memoryGb = (installation.maxMemoryMB ?? DEFAULT_MAX_MEMORY_MB) / 1024;

  return (
    <Form layout="vertical" style={{ padding: token.padding }}>
      <Form.Item label="Name">
        <Input
          value={installation.name}
          maxLength={32}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={`Memory · ${memoryGb} GB`}>
        <Slider
          min={1}
          max={16}
          step={0.5}
          value={memoryGb}
          onChange={(gb) => edit({ maxMemoryMB: Math.round(gb * 1024) })}
        />
      </Form.Item>
      <Form.Item label="Fullscreen">
        <Switch
          checked={installation.fullscreen ?? false}
          onChange={(fullscreen) => edit({ fullscreen })}
        />
      </Form.Item>
      <Form.Item label="JVM arguments">
        <Input
          value={installation.extraJvmArgs}
          placeholder="-XX:+UseZGC"
          onChange={(e) => edit({ extraJvmArgs: e.target.value || undefined })}
        />
      </Form.Item>
      <Form.Item label="Game folder" tooltip="Shared by every installation">
        <Flex gap={token.marginXS}>
          <Input readOnly value={launcher.minecraftDirectory} placeholder="Default" />
          <Button aria-label="Choose folder" icon={<FolderOpenOutlined />} onClick={chooseDirectory} />
          {launcher.minecraftDirectory && (
            <Button onClick={() => update({ minecraftDirectory: undefined })}>Reset</Button>
          )}
        </Flex>
      </Form.Item>
      {launcher.installations.length > 1 && (
        <Popconfirm
          title={`Delete ${installation.name}?`}
          okText="Delete"
          okButtonProps={{ danger: true }}
          onConfirm={() => removeInstallation(installation.id)}
        >
          <Button danger block icon={<DeleteOutlined />}>
            Delete installation
          </Button>
        </Popconfirm>
      )}
    </Form>
  );
};

export default InstallationPanel;

import React from 'react';
import { Alert, Flex, Popconfirm, Segmented, Typography, theme } from 'antd';
import { CaretRightFilled, DeleteOutlined, EyeInvisibleOutlined, EyeOutlined } from '@ant-design/icons';
import type { MacroInfo } from '../../../main/src/types';
import type { ProfileScript } from '../../../common/profileScripts';
import { chainIdFromPluginId } from '../../../common/chains';
import { DEFAULT_PRESET, pluginPresets, selectedPresetId } from '../../../common/pluginPresets';
import { useSettingsStore, selectPluginPreset, selectMacroById } from '../../redux/settings';
import { usePluginActions } from '../macros/usePluginActions';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import ScriptSettings from '../general/scriptSettings/ScriptSettings';
import type { ScriptSettingsSection } from '../general/scriptSettings/ScriptSettingsProps.d';
import ScriptArt from '../general/ScriptArt';
import { Press, Sheet } from './ui';
import { useRunState } from './useRunState';
import { ALT_KINDS } from './AltPicker';
import { useExtensionEnabled, useExtensions } from '../uiExtension/useExtensions';

export type PluginSheetData = { plugin: MacroInfo; profileScript?: ProfileScript };

/** One plugin: pick a preset, tune its options, start it. */
const PluginSheet: React.FC<{ data: PluginSheetData; onClose: () => void }> = ({ data, onClose }) => {
  const { token } = theme.useToken();
  const { plugin, profileScript } = data;
  const live = useSettingsStore(selectMacroById(plugin.pluginId));
  const info = !profileScript && live ? live : plugin;
  // A chain's options are saved under its own id, not its plugin id.
  const settingsId = chainIdFromPluginId(info.pluginId) ?? info.pluginId;
  const stored = useSettingsStore((s) => s.settings.scripts?.[settingsId]);
  const presets = pluginPresets(stored);
  const presetId = selectedPresetId(stored);
  const run = useRunState(info, !!profileScript);
  const actions = usePluginActions();
  const canDelete = !profileScript && !!live;
  // A UI extension isn't started but shown on the profile; its options come from its code once it runs.
  const isExtension = info.scriptType === 'profileUi';
  const extensionShown = useExtensionEnabled(info.pluginId);
  const { extensions } = useExtensions();
  const extensionConfig = isExtension ? extensions?.find((e) => e.pluginId === info.pluginId)?.config : undefined;
  const config = (extensionConfig ?? info.config) as unknown as ScriptSettingsSection[] | undefined;
  const hasOptions = !!config?.length;
  const presetIds = Object.keys(presets);
  // Options the plugin refused when it started: said up top, and marked on the field itself.
  const { optionErrors, clearOptionError } = usePanelContext();
  const errors = optionErrors[settingsId];
  const problems = Object.entries(errors ?? {});
  const labelOf = (field: string) =>
    config?.flatMap((s) => s.options).find((o) => o.id === field)?.label ?? field;

  return (
    <Sheet
      open
      onClose={onClose}
      width={hasOptions ? 680 : 520}
      title={
        // What it does sits under its name, so the options start right away.
        <Flex align="center" gap={token.marginSM} style={{ minWidth: 0 }}>
          <ScriptArt name={info.name} banner={info.banner} size={48} />
          <Flex vertical style={{ minWidth: 0 }}>
            <Typography.Text strong ellipsis style={{ fontSize: 20 }}>
              {info.name}
            </Typography.Text>
            {info.description && (
              <Typography.Text type="secondary" ellipsis={{ tooltip: info.description }} style={{ fontSize: 14, fontWeight: 400 }}>
                {info.description}
              </Typography.Text>
            )}
          </Flex>
        </Flex>
      }
      footer={
        <Flex gap={token.marginSM}>
          {isExtension ? (
            <Press
              size={64}
              tone={extensionShown ? 'soft' : 'primary'}
              icon={extensionShown ? <EyeInvisibleOutlined /> : <EyeOutlined />}
              onClick={() => actions.setExtension(info.pluginId, !extensionShown)}
              style={{ flex: 1 }}
            >
              {extensionShown ? 'HIDE FROM PROFILE' : 'SHOW ON PROFILE'}
            </Press>
          ) : (
            <Press
              size={64}
              tone={run.running ? 'danger' : 'primary'}
              icon={run.running ? undefined : <CaretRightFilled />}
              disabled={run.busy}
              fill={run.percent}
              onClick={() => (run.running ? run.stop() : run.start().then(onClose))}
              style={{ flex: 1 }}
            >
              {run.running ? (run.progress ? `STOP · ${run.progress}` : 'STOP') : 'START'}
            </Press>
          )}
          {canDelete && (
            <Popconfirm
              title={`Delete "${info.name}"?`}
              okText="Delete"
              okButtonProps={{ danger: true }}
              cancelText="Cancel"
              placement="topRight"
              onConfirm={() => void actions.deletePlugin(info)}
            >
              <Press
                size={64}
                tone="soft"
                icon={<DeleteOutlined />}
                aria-label="Delete plugin"
                style={{ color: token.colorError }}
              />
            </Popconfirm>
          )}
        </Flex>
      }
    >
      <Flex vertical gap={token.marginLG}>
        {problems.length > 0 && (
          <Alert
            type="error"
            showIcon
            message={problems.length === 1 ? 'Fix this option to start' : 'Fix these options to start'}
            description={problems.map(([field, message]) => (
              <div key={field}>
                <Typography.Text strong>{labelOf(field)}</Typography.Text>: {message}
              </div>
            ))}
            style={{ borderRadius: 16 }}
          />
        )}

        {presetIds.length > 0 && (
          <Segmented
            size="large"
            value={presetId}
            onChange={(id) => selectPluginPreset(info.pluginId, String(id))}
            options={[DEFAULT_PRESET, ...presetIds].map((id) => ({ value: id, label: id === DEFAULT_PRESET ? 'Default' : presets[id].name }))}
            style={{ alignSelf: 'flex-start', maxWidth: '100%', overflowX: 'auto' }}
          />
        )}

        {hasOptions && (
          // The form reads its values on mount, so it remounts per preset.
          <ScriptSettings
            key={presetId}
            friendly
            kinds={ALT_KINDS}
            options={config}
            scriptName={settingsId}
            errors={errors}
            onClearError={(field) => clearOptionError(settingsId, field)}
          />
        )}
      </Flex>
    </Sheet>
  );
};

export default PluginSheet;

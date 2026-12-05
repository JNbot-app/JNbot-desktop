import React from 'react';
import { Flex, Popconfirm, Typography, theme } from 'antd';
import { CaretRightFilled, DeleteOutlined } from '@ant-design/icons';
import type { MacroInfo } from '../../../main/src/types';
import type { ProfileScript } from '../../../common/profileScripts';
import { chainIdFromPluginId } from '../../../common/chains';
import { DEFAULT_PRESET, pluginPresets, selectedPresetId } from '../../../common/pluginPresets';
import { useSettingsStore, selectPluginPreset, selectMacroById } from '../../redux/settings';
import { usePluginActions } from '../macros/usePluginActions';
import ScriptSettings from '../general/scriptSettings/ScriptSettings';
import type { ScriptSettingsSection } from '../general/scriptSettings/ScriptSettingsProps.d';
import ScriptArt from '../general/ScriptArt';
import { Press, Sheet } from './ui';
import { useRunState } from './useRunState';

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
  const hasOptions = !!info.config?.length;
  const presetIds = Object.keys(presets);

  return (
    <Sheet
      open
      onClose={onClose}
      width={hasOptions ? 640 : 520}
      title={
        <Flex align="center" gap={token.marginSM}>
          <ScriptArt name={info.name} banner={info.banner} size={44} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info.name}</span>
        </Flex>
      }
      footer={
        <Flex gap={token.marginSM}>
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
        {info.description && (
          <Typography.Paragraph type="secondary" style={{ margin: 0, fontSize: 15 }} ellipsis={{ rows: 3 }}>
            {info.description}
          </Typography.Paragraph>
        )}

        {presetIds.length > 0 && (
          <Flex wrap gap={token.marginXS}>
            {[DEFAULT_PRESET, ...presetIds].map((id) => (
              <Press
                key={id}
                size={44}
                tone={id === presetId ? 'primary' : 'soft'}
                aria-pressed={id === presetId}
                onClick={() => selectPluginPreset(info.pluginId, id)}
              >
                {id === DEFAULT_PRESET ? 'Default' : presets[id].name}
              </Press>
            ))}
          </Flex>
        )}

        {hasOptions && (
          // The form reads its values on mount, so it remounts per preset.
          <ScriptSettings key={presetId} options={info.config as unknown as ScriptSettingsSection[]} scriptName={settingsId} />
        )}
      </Flex>
    </Sheet>
  );
};

export default PluginSheet;

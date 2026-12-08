import type { FC } from 'react';
import { useEffect, useState } from 'react';
import { Card, Empty, Flex, Segmented, Select, Space, theme } from 'antd';
import { EyeOutlined } from '@ant-design/icons';
import {
  useSettingsStore,
  selectActiveServerId,
  selectAlts,
  selectMacros,
} from '../../../redux/settings';
import ProfileActionPicker from '../scripts/ProfileActionPicker';
import SectionHeader from '../SectionHeader';
import ExtensionSurface from '../../uiExtension/ExtensionSurface';
import type { ProfileScript } from '../../../../common/profileScripts';
import type { UiPreviewSource } from '../../../../common/uiExtension';

interface Props {
  value: ProfileScript[];
  onChange: (next: ProfileScript[]) => void;
}

/** Loads the code of a library plugin so it can be previewed before the profile is saved. */
function usePluginSource(script: ProfileScript | undefined) {
  const [source, setSource] = useState<UiPreviewSource>();
  const pluginId = script?.source.kind === 'plugin' ? script.source.pluginId : undefined;
  useEffect(() => {
    setSource(undefined);
    if (!pluginId) return undefined;
    let active = true;
    window.ipcRenderer
      .get<{ info?: { language?: string }; code?: { code?: string } }>('MACRO_CODE', pluginId)
      .then((plugin) => {
        if (active && typeof plugin?.code?.code === 'string')
          setSource({ code: plugin.code.code, language: plugin.info?.language === 'ts' ? 'ts' : 'js', pluginId });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [pluginId]);
  return source;
}

const CREATE_MODAL = {
  title: 'Create profile UI plugin',
  defaultName: 'My profile UI',
  defaultDescription: 'Adds custom views for this profile.',
  helpText: 'Creates a plugin with a working example. Use Edit code afterwards to customize it.',
};

/** Wizard step that binds Profile UI extensions to the profile, with a preview of a player view. */
const StepProfileUi: FC<Props> = ({ value, onChange }) => {
  const { token } = theme.useToken();
  const alts = useSettingsStore(selectAlts);
  const macros = useSettingsStore(selectMacros).list;
  const profileKey = useSettingsStore(selectActiveServerId) ?? '';
  const [username, setUsername] = useState(alts[0]?.username ?? 'Notch');
  const [previewed, setPreviewed] = useState(0);
  const preview = value[Math.min(previewed, value.length - 1)];
  const source = usePluginSource(preview);
  // An empty picker at the end adds an extension; clearing a picker removes it.
  const pick = (index: number, script: ProfileScript | undefined) =>
    onChange(script ? Object.assign([...value], { [index]: script }) : value.filter((_, i) => i !== index));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div>
        <SectionHeader title="Profile UI">
          Extensions that add this server's own views: player stats,
          dashboard sections, bot panels. Leave empty for the basic view.
        </SectionHeader>
        <Flex vertical gap={8}>
          {[...value, undefined].map((script, index) => (
            <ProfileActionPicker
              key={script?.id ?? 'new'}
              scriptType="profileUi"
              value={script}
              onChange={(next) => pick(index, next)}
              placeholder={script || !value.length ? 'Select a profile UI plugin' : 'Add another profile UI plugin'}
              createModal={CREATE_MODAL}
            />
          ))}
        </Flex>
      </div>

      {preview && (
        <Card
          size="small"
          title={
            <Space>
              <EyeOutlined /> Preview
              {value.length > 1 && (
                <Segmented
                  size="small"
                  value={value.indexOf(preview)}
                  onChange={setPreviewed}
                  options={value.map((script, index) => ({ value: index, label: macros.find((macro) => macro.pluginId === script.pluginId)?.name ?? script.pluginId }))}
                />
              )}
              {alts.length > 0 && (
                <Select
                  size="small"
                  value={username}
                  onChange={setUsername}
                  options={alts.map((alt) => ({ value: alt.username, label: alt.username }))}
                  style={{ minWidth: 160 }}
                />
              )}
            </Space>
          }
          styles={{ body: { background: token.colorBgLayout } }}
        >
          {source ? (
            <ExtensionSurface profileKey={profileKey} surface="player" props={{ username }} preview={source} />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Open the plugin in the code editor to preview it" />
          )}
        </Card>
      )}
    </div>
  );
};

export default StepProfileUi;

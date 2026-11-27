import { FC, useEffect, useState } from 'react';
import { Card, Empty, Select, Space, theme } from 'antd';
import { EyeOutlined } from '@ant-design/icons';
import {
  useSettingsStore,
  selectActiveServerId,
  selectAlts,
} from '../../../redux/settings';
import ProfileActionPicker from '../scripts/ProfileActionPicker';
import SectionHeader from '../SectionHeader';
import ExtensionSurface from '../../uiExtension/ExtensionSurface';
import type { ProfileScript } from '../../../../common/profileScripts';
import type { UiPreviewSource } from '../../../../common/uiExtension';

interface Props {
  value: ProfileScript | undefined;
  onChange: (next: ProfileScript | undefined) => void;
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

/** Wizard step that binds a Profile UI extension to the profile, with a preview of its player view. */
const StepProfileUi: FC<Props> = ({ value, onChange }) => {
  const { token } = theme.useToken();
  const alts = useSettingsStore(selectAlts);
  const profileKey = useSettingsStore(selectActiveServerId) ?? '';
  const [username, setUsername] = useState(alts[0]?.username ?? 'Notch');
  const source = usePluginSource(value);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div>
        <SectionHeader title="Profile UI">
          An extension that adds this server's own views: player stats,
          a dashboard, bot panels. Leave empty for the basic view.
        </SectionHeader>
        <ProfileActionPicker
          scriptType="profileUi"
          value={value}
          onChange={onChange}
          placeholder="Select a profile UI plugin"
          createModal={{
            title: 'Create profile UI plugin',
            defaultName: 'My profile UI',
            defaultDescription: 'Adds custom views for this profile.',
            helpText:
              'Creates a plugin with a working example. Use Edit code afterwards to customize it.',
          }}
        />
      </div>

      {value && (
        <Card
          size="small"
          title={
            <Space>
              <EyeOutlined /> Preview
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

import type { FC } from 'react';
import { useMemo } from 'react';
import { Button, Flex, Popconfirm, Typography } from 'antd';
import { DeleteOutlined, EditOutlined } from '@ant-design/icons';
import {
  deleteAlt,
  selectAlts,
  useSettingsStore,
} from 'renderer/redux/settings';
import { ALT_EDITOR_TAB } from 'renderer/components/other/botSideBar/panelTabs';
import ExtensionOptionsButton from 'renderer/components/uiExtension/ExtensionOptionsButton';
import ExtensionSurface from 'renderer/components/uiExtension/ExtensionSurface';
import { useSurfaceExtensions } from 'renderer/components/uiExtension/useExtensions';
import { usePanelContext } from '../SidePanelContextProvider';
import type { AccountProfilePanelData } from './accountProfileTab';
import DefaultPlayerView from './DefaultPlayerView';

const AccountProfilePanel: FC<{ data: AccountProfilePanelData }> = ({
  data,
}) => {
  const { setPanel } = usePanelContext();
  const alts = useSettingsStore(selectAlts);
  const { profileKey, extensions } = useSurfaceExtensions('player');
  // One extension's options sit in the header; several each get a titled section.
  const single = extensions?.length === 1 ? extensions[0] : undefined;
  const alt = useMemo(
    () =>
      alts.find(
        (candidate) =>
          candidate.username.toLowerCase() === data.username.toLowerCase(),
      ),
    [alts, data.username],
  );
  const props = useMemo(() => ({ username: data.username }), [data.username]);

  const editAlt = () => {
    setPanel({
      active: true,
      tab: ALT_EDITOR_TAB,
      data: { originalUsername: data.username },
    });
  };

  const removeAlt = () => {
    deleteAlt(data.username);
    setPanel((panel) => ({ ...panel, active: false }));
  };

  return (
    <div>
      <Flex
        align="center"
        justify="space-between"
        gap={8}
        style={{ marginBottom: 12 }}
      >
        <Typography.Text strong ellipsis>
          {data.username}
        </Typography.Text>
        <Flex gap={4} align="center">
          {single && <ExtensionOptionsButton extension={single} />}
          {alt && (
            <>
              <Button variant="filled" icon={<EditOutlined />} onClick={editAlt}>
                Edit
              </Button>
              <Popconfirm
                title={`Delete ${data.username}?`}
                description="This account will be removed from the profile."
                okText="Delete"
                okButtonProps={{ danger: true }}
                onConfirm={removeAlt}
              >
                <Button
                  type="text"
                  danger
                  aria-label={`Delete ${data.username}`}
                  icon={<DeleteOutlined />}
                />
              </Popconfirm>
            </>
          )}
        </Flex>
      </Flex>
      {extensions?.length ? (
        <Flex vertical gap={16}>
          {extensions.map((extension) => (
            <div key={extension.pluginId}>
              {!single && (
                <Flex align="center" justify="space-between">
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    {extension.title}
                  </Typography.Title>
                  <ExtensionOptionsButton extension={extension} />
                </Flex>
              )}
              <ExtensionSurface
                profileKey={profileKey}
                pluginId={extension.pluginId}
                surface="player"
                props={props}
                fallback={single && <DefaultPlayerView username={data.username} alt={alt} />}
              />
            </div>
          ))}
        </Flex>
      ) : extensions ? (
        <DefaultPlayerView username={data.username} alt={alt} />
      ) : null}
    </div>
  );
};

export default AccountProfilePanel;

import React, { useMemo } from 'react';
import { Avatar, Button, Dropdown, Tooltip, theme } from 'antd';
import { GlobalOutlined, StopOutlined } from '@ant-design/icons';
import { getServerMeta } from '../../../common/serverInfo';
import { selectJNDataByServer, selectJNdata, useSettingsStore } from '../../redux/settings';

const address = (ip: string, port: number) => (port === 25565 ? ip : `${ip}:${port}`);

interface ServerButtonProps {
  /** `host:port`; '' joins nothing; undefined joins the active profile's server. */
  value: string | undefined;
  onChange: (server: string | undefined) => void;
}

/** The server Minecraft joins on start. */
const ServerButton: React.FC<ServerButtonProps> = ({ value, onChange }) => {
  const { token } = theme.useToken();
  const jndata = useSettingsStore(selectJNdata);
  const { server: profileServer } = useSettingsStore(selectJNDataByServer);

  const servers = useMemo(
    () =>
      (jndata.serverList ?? [])
        .map((id) => getServerMeta(jndata, id))
        .filter((meta) => meta.defaultIp)
        .map((meta) => ({ ...meta, address: address(meta.defaultIp, meta.defaultPort) })),
    [jndata],
  );

  const current =
    value === undefined
      ? servers.find((s) => s.id === profileServer)
      : servers.find((s) => s.address === value);
  const none = value === '';

  const icon = (src: string | null | undefined, size: number) => (
    <Avatar shape="square" size={size} src={src || undefined} icon={src ? undefined : <GlobalOutlined />} />
  );

  return (
    <Dropdown
      trigger={['click']}
      menu={{
        selectable: true,
        selectedKeys: [none ? '' : (current?.address ?? value ?? '')],
        items: [
          ...servers.map((s) => ({ key: s.address, label: s.name, icon: icon(s.icon, 20) })),
          { type: 'divider' as const },
          { key: '', label: 'Main menu', icon: <StopOutlined /> },
        ],
        onClick: ({ key }) =>
          onChange(key === '' ? '' : servers.find((s) => s.address === key)?.id === profileServer ? undefined : key),
      }}
    >
      <Tooltip title={none ? 'Main menu' : current?.name ?? value} placement="bottom">
        <Button size="large" aria-label="Server to join" style={{ width: 64, height: 64, padding: 0 }}>
          {none ? (
            <StopOutlined style={{ fontSize: 20, color: token.colorTextSecondary }} />
          ) : (
            icon(current?.icon, 40)
          )}
        </Button>
      </Tooltip>
    </Dropdown>
  );
};

export default ServerButton;

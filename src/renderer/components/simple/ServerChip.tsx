import React from 'react';
import { Avatar, Dropdown, theme } from 'antd';
import { DownOutlined, GlobalOutlined } from '@ant-design/icons';
import { useSettingsStore, selectAppSettings, selectInstalledServers, switchServer } from '../../redux/settings';
import type { ServerMeta } from '../../../common/serverInfo';
import { Press } from './ui';

const ServerIcon: React.FC<{ meta: ServerMeta; size: number }> = ({ meta, size }) => (
  <Avatar shape="square" size={size} src={meta.icon || undefined} icon={!meta.icon && <GlobalOutlined />} style={{ background: meta.color, flexShrink: 0 }} />
);

/** The server being played; switch to another installed one. */
const ServerChip: React.FC = () => {
  const { token } = theme.useToken();
  const servers = useSettingsStore(selectInstalledServers);
  const serverId = useSettingsStore(selectAppSettings)?.server;
  const current = servers.find((s) => s.id === serverId) ?? servers[0];
  if (!current) return null;

  return (
    <Dropdown
      trigger={['click']}
      disabled={servers.length < 2}
      menu={{
        selectable: true,
        selectedKeys: [current.id],
        items: servers.map((meta) => ({
          key: meta.id,
          icon: <ServerIcon meta={meta} size={20} />,
          label: meta.name,
          onClick: () => meta.id !== current.id && switchServer(meta.id),
        })),
      }}
    >
      <Press tone="ghost" size={44} style={{ paddingInline: token.paddingXS, maxWidth: 220 }}>
        <ServerIcon meta={current} size={28} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{current.name}</span>
        {servers.length > 1 && <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />}
      </Press>
    </Dropdown>
  );
};

export default ServerChip;

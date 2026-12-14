import React from 'react';
import { Avatar, Dropdown, theme } from 'antd';
import { DownOutlined, GlobalOutlined } from '@ant-design/icons';
import { useSettingsStore, selectAppSettings, selectInstalledServers, switchServer } from '../../redux/settings';
import type { ServerMeta } from '../../../common/serverInfo';
import { Press } from './ui';

const ServerIcon: React.FC<{ meta: ServerMeta; size: number }> = ({ meta, size }) => (
  <Avatar shape="square" size={size} src={meta.icon || undefined} icon={!meta.icon && <GlobalOutlined />} style={{ background: meta.color, flexShrink: 0 }} />
);

/** The server being played; switch to another installed one. Compact shows the icon only. */
const ServerChip: React.FC<{ compact?: boolean }> = ({ compact }) => {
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
          label: <span style={{ marginInlineStart: token.marginXXS }}>{meta.name}</span>,
          onClick: () => meta.id !== current.id && switchServer(meta.id),
        })),
      }}
    >
      <Press className="no-drag" tone="ghost" size={44} aria-label={compact ? current.name : undefined} style={{ paddingInline: token.paddingXS, maxWidth: 220 }}>
        <ServerIcon meta={current} size={28} />
        {!compact && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{current.name}</span>}
        {!compact && servers.length > 1 && <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />}
      </Press>
    </Dropdown>
  );
};

export default ServerChip;

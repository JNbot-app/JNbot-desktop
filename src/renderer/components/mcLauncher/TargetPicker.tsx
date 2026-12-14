import React, { useMemo, useState } from 'react';
import { Flex, Popover, Select, Spin, theme } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { MinecraftLauncherTypes } from '../../../common/CommonEnums';
import { loaderName, type LauncherInstallation } from '../../../common/launcher';
import { useVersions, type VersionItem } from '../../hooks/useVersions';
import { useRetargetInstallation } from '../../hooks/useLauncherSettings';
import { LoaderIcon } from './InstallationRail';
import VersionScene from './VersionScene';
import './launcher.css';

const CLIENTS = [
  MinecraftLauncherTypes.VANILLA,
  MinecraftLauncherTypes.JNBOT_CLIENT,
  MinecraftLauncherTypes.FABRIC,
  MinecraftLauncherTypes.QUILT,
  MinecraftLauncherTypes.FORGE,
  MinecraftLauncherTypes.OPTIFINE,
  MinecraftLauncherTypes.LABYMOD,
  MinecraftLauncherTypes.LUNAR,
];

const numbers = (id: string) => id.split(/[.-]/).map((part) => Number(part) || 0);
const newestFirst = (a: string, b: string) => {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  }
  return 0;
};
/** 1.21.4 → 1.21, 26.1 → 26: one card per update. */
const update = (id: string) => (id.startsWith('1.') ? id.split('.').slice(0, 2).join('.') : id.split('.')[0]);

/** The newest release of each update, plus the current version when the client has it. */
const featured = (versions: VersionItem[], current: string) => {
  const releases = versions.filter((v) => v.type !== 'snapshot').map((v) => v.id).sort(newestFirst);
  const picked = new Map<string, string>();
  for (const id of releases) if (!picked.has(update(id))) picked.set(update(id), id);
  if (versions.some((v) => v.id === current)) picked.set(update(current), current);
  return [...picked.values()].sort(newestFirst);
};

const glass = (token: ReturnType<typeof theme.useToken>['token']): React.CSSProperties => ({
  background: `${token.colorBgContainer}d9`,
  backdropFilter: 'blur(12px)',
  border: `1px solid ${token.colorBorderSecondary}`,
});

/** Pick the client first, then one of its versions. */
const PickerContent: React.FC<{ installation: LauncherInstallation; onDone: () => void }> = ({
  installation,
  onDone,
}) => {
  const { token } = theme.useToken();
  const { versions, loading } = useVersions();
  const retarget = useRetargetInstallation();
  const [client, setClient] = useState(installation.launcherFlags);

  const clients = useMemo(
    () => CLIENTS.filter((flags) => versions.some((v) => v.launcherType === flags)),
    [versions],
  );
  const available = useMemo(() => versions.filter((v) => v.launcherType === client), [versions, client]);
  const cards = useMemo(() => featured(available, installation.version), [available, installation.version]);

  const choose = (version: string) => {
    onDone();
    if (version !== installation.version || client !== installation.launcherFlags) {
      void retarget(installation.id, { version, launcherFlags: client });
    }
  };

  const isCurrent = (id: string) => id === installation.version && client === installation.launcherFlags;
  const card: React.CSSProperties = {
    position: 'relative',
    height: 80,
    padding: 0,
    overflow: 'hidden',
    cursor: 'pointer',
    borderRadius: token.borderRadiusLG,
    background: token.colorBgContainer,
  };

  if (loading && !versions.length) return <Spin style={{ margin: token.margin }} />;

  return (
    <Flex vertical gap={token.margin} style={{ width: 'min(760px, calc(100vw - 220px))', padding: token.paddingXXS }}>
      <Flex gap={token.marginXS} wrap align="center">
        {clients.map((flags) => {
          const active = flags === client;
          return (
            <button
              key={flags}
              type="button"
              className="jn-tile"
              aria-pressed={active}
              onClick={() => setClient(flags)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: token.marginXS,
                height: 40,
                padding: `0 ${token.paddingSM}px`,
                cursor: 'pointer',
                borderRadius: token.borderRadiusLG,
                border: `1px solid ${active ? token.colorPrimary : token.colorBorderSecondary}`,
                background: active ? token.colorFillSecondary : 'transparent',
                color: active ? token.colorText : token.colorTextSecondary,
                fontWeight: active ? token.fontWeightStrong : undefined,
              }}
            >
              <LoaderIcon flags={flags} size={16} />
              {loaderName(flags)}
            </button>
          );
        })}
        <Select
          showSearch
          aria-label="All versions"
          placeholder="All versions"
          value={null}
          onChange={choose}
          popupMatchSelectWidth={200}
          // Keep the list inside the popover so picking from it doesn't close the popover first.
          getPopupContainer={(trigger) => trigger.parentElement ?? document.body}
          style={{ width: 160, marginInlineStart: 'auto' }}
          options={[
            { label: 'Releases', options: available.filter((v) => v.type !== 'snapshot').map((v) => ({ value: v.id, label: v.id })) },
            { label: 'Snapshots', options: available.filter((v) => v.type === 'snapshot').map((v) => ({ value: v.id, label: v.id })) },
          ].filter((group) => group.options.length)}
        />
      </Flex>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))',
          gap: token.marginSM,
          maxHeight: 3 * 80 + 2 * token.marginSM + 2 * token.paddingXXS,
          overflowY: 'auto',
          padding: token.paddingXXS,
        }}
      >
        {cards.map((id) => (
          <button
            key={`${client}-${id}`}
            type="button"
            className="jn-card"
            aria-pressed={isCurrent(id)}
            onClick={() => choose(id)}
            style={{
              ...card,
              border: `2px solid ${isCurrent(id) ? token.colorPrimary : token.colorBorderSecondary}`,
              opacity: isCurrent(id) ? 1 : 0.85,
            }}
          >
            <VersionScene version={id} />
            <span
              style={{
                position: 'absolute',
                insetInline: 0,
                bottom: 0,
                padding: `${token.paddingLG}px ${token.paddingSM}px ${token.paddingXS}px`,
                textAlign: 'start',
                color: token.colorText,
                fontWeight: token.fontWeightStrong,
                background: `linear-gradient(${token.colorBgLayout}00, ${token.colorBgLayout}e6)`,
              }}
            >
              {id}
            </span>
          </button>
        ))}
      </div>
    </Flex>
  );
};

/** The installation's client and version; opens the picker to change them. */
const TargetPicker: React.FC<{ installation: LauncherInstallation }> = ({ installation }) => {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  useVersions(); // start loading so the picker opens filled

  return (
    <Popover
      trigger="click"
      placement="topLeft"
      arrow={false}
      open={open}
      onOpenChange={setOpen}
      destroyOnHidden
      content={<PickerContent installation={installation} onDone={() => setOpen(false)} />}
    >
      <button
        type="button"
        className="jn-tile"
        aria-label="Client and version"
        style={{
          ...glass(token),
          display: 'inline-flex',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: token.marginXS,
          height: 32,
          padding: `0 ${token.paddingSM}px`,
          borderRadius: token.borderRadiusLG,
          cursor: 'pointer',
          color: token.colorText,
        }}
      >
        <LoaderIcon flags={installation.launcherFlags} size={14} />
        <span style={{ fontWeight: token.fontWeightStrong }}>{loaderName(installation.launcherFlags)}</span>
        <span style={{ color: token.colorTextSecondary }}>{installation.version}</span>
        <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />
      </button>
    </Popover>
  );
};

export default TargetPicker;

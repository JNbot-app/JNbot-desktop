import React, { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Flex, Input, Spin, theme } from 'antd';
import { ArrowLeftOutlined, CheckOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import type { SearchResultHit } from '@xmcl/modrinth';
import { modLoader } from '../../../common/launcher';
import type { ModInfo } from '../../../main/src/types';
import { useLauncherSettings } from '../../hooks/useLauncherSettings';
import { useInstallationMods } from '../../hooks/useInstallationMods';
import useAppApi from '../../hooks/useAppApi';
import MinecraftProjectPanel from './tabs/MinecraftProjectPanel';
import { cachedMods, modProject, searchMods } from './modrinthCache';
import './launcher.css';

type Tile = { projectId: string; name: string; iconUrl?: string };

const fromHit = (hit: SearchResultHit): Tile => ({
  projectId: hit.project_id,
  name: hit.title,
  iconUrl: hit.icon_url,
});

/** Side-panel mod browser: Modrinth mods that fit the selected installation. */
const ModsPanel: React.FC = () => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const { installation } = useLauncherSettings();
  const { mods, isActive, add, remove } = useInstallationMods(installation);
  const loader = modLoader(installation.launcherFlags);
  const [query, setQuery] = useState('');
  const term = query.trim();
  const [hits, setHits] = useState<Tile[] | undefined>(() =>
    loader ? cachedMods(installation.version, loader, '')?.map(fromHit) : undefined,
  );
  // Toggles show at once; the installation's saved lists catch up after.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<Tile>();

  useEffect(() => {
    if (!loader) return;
    let active = true;
    const ready = cachedMods(installation.version, loader, term);
    if (ready) {
      setHits(ready.map(fromHit));
      return;
    }
    // Only typing waits a moment before searching.
    const timer = setTimeout(
      () =>
        searchMods(installation.version, loader, term)
          .promise.then((list) => active && setHits(list.map(fromHit)))
          .catch(() => active && setHits([])),
      term ? 200 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [term, installation.version, loader]);

  const on = (projectId: string) => pending[projectId] ?? isActive(projectId, 'mod');

  // Forget a pending toggle once the saved list agrees with it.
  useEffect(() => {
    setPending((current) => {
      const left = Object.fromEntries(
        Object.entries(current).filter(([id, value]) => isActive(id, 'mod') !== value),
      );
      return Object.keys(left).length === Object.keys(current).length ? current : left;
    });
  }, [isActive]);

  // Installed mods first, then results that are not installed yet.
  const tiles = useMemo(() => {
    const installed: Tile[] = mods.map((m) => ({ projectId: m.projectId, name: m.name, iconUrl: m.iconUrl }));
    const q = term.toLowerCase();
    const shown = q ? installed.filter((t) => t.name.toLowerCase().includes(q)) : installed;
    const seen = new Set(shown.map((t) => t.projectId));
    return [...shown, ...(hits ?? []).filter((t) => !seen.has(t.projectId))];
  }, [mods, hits, term]);

  if (!loader) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="Mods need a Fabric, Quilt or Forge installation"
        style={{ marginTop: token.marginXL }}
      />
    );
  }

  const toggle = async (tile: Tile, next = !on(tile.projectId)) => {
    setPending((current) => ({ ...current, [tile.projectId]: next }));
    try {
      if (next) await add(tile.projectId, 'mod');
      else await remove(tile.projectId, 'mod');
    } catch (error) {
      setPending(({ [tile.projectId]: _, ...rest }) => rest);
      message.error(error instanceof Error ? error.message : `Couldn't change ${tile.name}`);
      throw error;
    }
  };

  if (opened) {
    const modInfo: ModInfo = {
      id: opened.projectId,
      projectId: opened.projectId,
      name: opened.name,
      iconUrl: opened.iconUrl,
      mcVersion: installation.version,
      versionNumber: '',
      file: { id: '', filename: '', url: '' },
    };
    return (
      <Flex vertical gap={token.marginSM} style={{ padding: token.padding }}>
        <Button
          type="text"
          aria-label="Back to mods"
          icon={<ArrowLeftOutlined />}
          onClick={() => setOpened(undefined)}
          style={{ alignSelf: 'flex-start' }}
        />
        <MinecraftProjectPanel
          data={{
            kind: 'launcher',
            title: opened.name,
            modInfo,
            type: 'mod',
            isActive: on(opened.projectId),
            canManage: true,
            onAdd: () => toggle(opened, true),
            onRemove: () => toggle(opened, false),
          }}
        />
      </Flex>
    );
  }

  return (
    <Flex vertical gap={token.margin} style={{ padding: token.padding }}>
      <Input
        size="large"
        allowClear
        prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
        placeholder="Search mods"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <Spin spinning={!hits && !tiles.length}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
            gap: token.marginSM,
            minHeight: 120,
          }}
        >
          {tiles.map((tile) => {
            const added = on(tile.projectId);
            return (
              <div key={tile.projectId} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="jn-tile"
                  onClick={() => setOpened(tile)}
                  onMouseEnter={() => void modProject(tile.projectId).promise.catch(() => undefined)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: token.marginXS,
                    width: '100%',
                    padding: `${token.paddingMD}px ${token.paddingXS}px ${token.paddingSM}px`,
                    cursor: 'pointer',
                    color: token.colorText,
                    borderRadius: token.borderRadiusLG,
                    background: token.colorFillQuaternary,
                    border: `1px solid ${added ? token.colorPrimaryBorder : token.colorBorderSecondary}`,
                  }}
                >
                  {tile.iconUrl ? (
                    <img
                      src={tile.iconUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      width={56}
                      height={56}
                      style={{ borderRadius: token.borderRadius, objectFit: 'cover' }}
                    />
                  ) : (
                    <span
                      style={{
                        display: 'grid',
                        placeItems: 'center',
                        width: 56,
                        height: 56,
                        borderRadius: token.borderRadius,
                        background: token.colorFillSecondary,
                        fontWeight: token.fontWeightStrong,
                      }}
                    >
                      {tile.name[0]}
                    </span>
                  )}
                  <span
                    style={{
                      maxWidth: '100%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontSize: token.fontSizeSM,
                    }}
                  >
                    {tile.name}
                  </span>
                </button>
                <Button
                  size="small"
                  shape="circle"
                  type={added ? 'primary' : 'default'}
                  aria-label={added ? `Remove ${tile.name}` : `Add ${tile.name}`}
                  icon={added ? <CheckOutlined /> : <PlusOutlined />}
                  onClick={() => toggle(tile).catch(() => undefined)}
                  style={{ position: 'absolute', top: token.paddingXXS, right: token.paddingXXS }}
                />
              </div>
            );
          })}
        </div>
      </Spin>
    </Flex>
  );
};

export default ModsPanel;

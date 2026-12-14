import React, { useEffect, useMemo, useState } from 'react';
import { Empty, Flex, Input, Skeleton, Typography, theme } from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  DownloadOutlined,
  GlobalOutlined,
  ReloadOutlined,
  RightOutlined,
  SafetyCertificateFilled,
  SearchOutlined,
} from '@ant-design/icons';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  SHARE_KINDS,
  SHARE_KIND_INFO,
  SHARE_KIND_LABELS,
  shareInstallKey,
  shareInstallState,
  shareMatchesServer,
  shareSummary,
  type MarketEntry,
  type ShareInstallState,
  type ShareKind,
} from '../../../common/share';
import { useQuickInstall, useOpenInstalled } from '../share/useInstallShare';
import { useOpenShareLink } from '../share/useShareTarget';
import { selectActiveServerId, selectJNdata, useSettingsStore } from '../../redux/settings';
import { initShares, loadMarket, useMarket, useShares } from '../../redux/shares';
import ScriptArt from '../general/ScriptArt';
import { Page, Press, Sheet } from './ui';

const SECTION_PREVIEW = 6;
const GRID_STYLE = (gap: number): React.CSSProperties => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(176px, 1fr))',
  gap,
});

const matches = (entry: MarketEntry, query: string) => {
  if (!query) return true;
  const { listing } = entry;
  return [
    listing.title,
    listing.description,
    entry.publisher.name,
    ...listing.items.map((item) => item.name),
  ].some((text) => text.toLowerCase().includes(query));
};

const MarketTile: React.FC<{
  entry: MarketEntry;
  state: ShareInstallState;
  onSelect: () => void;
}> = ({ entry, state, onSelect }) => {
  const { token } = theme.useToken();
  const { listing, publisher } = entry;

  return (
    <button
      type="button"
      className="sp-press"
      onClick={onSelect}
      style={
        {
          '--sp-ledge': '2px',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          gap: token.marginXS,
          padding: token.paddingXS,
          paddingBottom: token.paddingSM,
          border: 0,
          borderRadius: 22,
          cursor: 'pointer',
          textAlign: 'start',
          fontFamily: 'inherit',
          color: token.colorText,
          background: token.colorFillQuaternary,
        } as React.CSSProperties
      }
    >
      <div style={{ position: 'relative', width: '100%' }}>
        <ScriptArt name={listing.title} banner={entry.bannerUrl} size="100%" />
        {(state === 'installed' || state === 'update') && (
          <span
            aria-label={state === 'update' ? 'Update available' : 'Installed'}
            style={{
              position: 'absolute',
              top: 8,
              right: 8,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: token.colorBgElevated,
              color: state === 'update' ? token.colorPrimary : token.colorSuccess,
              fontSize: 15,
              boxShadow: token.boxShadowSecondary,
            }}
          >
            <CheckCircleFilled />
          </span>
        )}
      </div>
      <div style={{ paddingInline: token.paddingXXS, minWidth: 0 }}>
        <div
          style={{
            fontSize: 15,
            fontWeight: 700,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {listing.title}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 13,
            fontWeight: 600,
            color: token.colorTextSecondary,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {publisher.official && (
            <SafetyCertificateFilled style={{ color: token.colorPrimary, flexShrink: 0 }} />
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{publisher.name}</span>
        </div>
      </div>
    </button>
  );
};

const MarketItemSheet: React.FC<{
  entry: MarketEntry;
  state: ShareInstallState;
  localRef?: string;
  busy: boolean;
  onInstall: () => void;
  onOpenInstalled: () => void;
  onClose: () => void;
}> = ({ entry, state, localRef, busy, onInstall, onOpenInstalled, onClose }) => {
  const { token } = theme.useToken();
  const { listing, publisher } = entry;
  const summary = shareSummary(listing);
  const meta = [SHARE_KIND_LABELS[entry.kind], summary].filter(Boolean).join(' · ');

  const footer = !entry.canInstall ? (
    <Press block size={56} tone="soft" disabled>
      Needs JNbot {listing.minAppVersion}
    </Press>
  ) : state === 'own' ? (
    <Press block size={56} tone="soft" disabled>
      Yours
    </Press>
  ) : state === 'installed' && localRef ? (
    <Press block size={64} tone="soft" onClick={onOpenInstalled}>
      OPEN
    </Press>
  ) : (
    <Press
      block
      size={64}
      tone="primary"
      icon={<DownloadOutlined />}
      disabled={busy}
      onClick={onInstall}
    >
      {busy ? 'INSTALLING…' : state === 'update' ? 'UPDATE' : 'GET'}
    </Press>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      width={540}
      title={
        <Flex align="center" gap={token.marginSM}>
          <ScriptArt name={listing.title} banner={entry.bannerUrl} size={44} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {listing.title}
          </span>
        </Flex>
      }
      footer={footer}
    >
      <Flex vertical gap={token.margin}>
        <Flex align="center" gap={token.marginXS} wrap style={{ fontSize: 14, color: token.colorTextSecondary }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, color: token.colorText }}>
            {publisher.official && <SafetyCertificateFilled style={{ color: token.colorPrimary }} />}
            {publisher.name}
          </span>
          {meta && <span>· {meta}</span>}
        </Flex>

        {listing.description && (
          <Typography.Paragraph style={{ margin: 0, fontSize: 15, whiteSpace: 'pre-wrap' }}>
            {listing.description}
          </Typography.Paragraph>
        )}

        {listing.items.length > 1 && (
          <Flex wrap gap={token.marginXS}>
            {listing.items.map((item, idx) => (
              <span
                key={`${item.name}-${idx}`}
                style={{
                  padding: `4px ${token.paddingSM}px`,
                  borderRadius: 12,
                  fontSize: 13,
                  fontWeight: 600,
                  background: token.colorFillSecondary,
                  color: token.colorText,
                }}
              >
                {item.name}
              </span>
            ))}
          </Flex>
        )}
      </Flex>
    </Sheet>
  );
};

/** Simple mode marketplace: tile grid over the world, tap a tile to inspect and install in a sheet. */
const SimpleMarketplace: React.FC = () => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const { entries, loading, error } = useMarket();
  const installed = useShares((s) => s.installed);
  const appVersion = useShares((s) => s.appVersion);
  const serverId = useSettingsStore(selectActiveServerId);
  const profileName = useSettingsStore((s) =>
    serverId ? selectJNdata(s)?.data?.[serverId]?.name : undefined,
  );
  const location = useLocation();
  const quickInstall = useQuickInstall();
  const openInstalled = useOpenInstalled();
  const openShare = useOpenShareLink();

  const [kind, setKind] = useState<ShareKind | 'all'>('all');
  const [scope, setScope] = useState<'current' | 'all'>('current');
  // The plugins page hands over what was searched there.
  const [search, setSearch] = useState<string>(() => (location.state as { search?: string } | null)?.search ?? '');
  const [picked, setPicked] = useState<MarketEntry | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    initShares();
    void loadMarket();
  }, []);

  const query = search.trim().toLowerCase();

  const scoped = useMemo(
    () =>
      (entries ?? [])
        .filter(
          (entry) =>
            scope === 'all' ||
            entry.kind === 'profile' ||
            shareMatchesServer(entry.listing.servers, serverId),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [entries, scope, serverId],
  );

  const availableKinds = useMemo(
    () => SHARE_KINDS.filter((k) => scoped.some((e) => e.kind === k)),
    [scoped],
  );

  const activeKind = kind === 'all' || availableKinds.includes(kind) ? kind : 'all';

  const byKind = useMemo(
    () =>
      Object.fromEntries(
        SHARE_KINDS.map((k) => [
          k,
          scoped.filter((entry) => entry.kind === k && matches(entry, query)),
        ]),
      ) as Record<ShareKind, MarketEntry[]>,
    [scoped, query],
  );

  const visibleKinds = useMemo(
    () => SHARE_KINDS.filter((k) => byKind[k].length > 0),
    [byKind],
  );

  const shown = activeKind === 'all' ? visibleKinds.flatMap((k) => byKind[k]) : byKind[activeKind];

  const stateOf = (entry: MarketEntry): ShareInstallState =>
    shareInstallState(
      installed[shareInstallKey(entry.id, entry.kind, serverId)],
      entry.revision,
      entry.listing.minAppVersion,
      appVersion,
      entry.publisher.own,
    );

  const handleInstall = async (entry: MarketEntry) => {
    setBusyId(entry.id);
    try {
      const done = await quickInstall(entry);
      if (done) {
        setPicked(null);
      } else {
        setPicked(null);
        openShare(entry.id, { entry });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Page>
      <Flex vertical gap={token.marginLG}>
        <Flex align="center" gap={token.marginSM} wrap>
          <Press
            size={44}
            icon={<ArrowLeftOutlined />}
            aria-label="Back to plugins"
            onClick={() => navigate('/plugins')}
          />
          <Input
            allowClear
            size="large"
            prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
            placeholder="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 320, borderRadius: 14 }}
          />
          <Flex gap={token.marginXS} align="center" style={{ marginInlineStart: 'auto' }}>
            {serverId && (
              <Press
                size={44}
                tone={scope === 'all' ? 'primary' : 'plain'}
                icon={<GlobalOutlined />}
                aria-pressed={scope === 'all'}
                onClick={() => setScope(scope === 'current' ? 'all' : 'current')}
              >
                {scope === 'all' ? 'All servers' : profileName ?? 'This server'}
              </Press>
            )}
            <Press
              size={44}
              icon={<ReloadOutlined spin={loading} />}
              aria-label="Refresh"
              disabled={loading}
              onClick={() => void loadMarket(true)}
            />
          </Flex>
        </Flex>

        {availableKinds.length > 1 && (
          <Flex wrap gap={token.marginXS}>
            <Press
              size={40}
              tone={activeKind === 'all' ? 'primary' : 'plain'}
              aria-pressed={activeKind === 'all'}
              onClick={() => setKind('all')}
            >
              All
            </Press>
            {availableKinds.map((k) => (
              <Press
                key={k}
                size={40}
                tone={activeKind === k ? 'primary' : 'plain'}
                aria-pressed={activeKind === k}
                onClick={() => setKind(k)}
              >
                {SHARE_KIND_INFO[k].plural}
              </Press>
            ))}
          </Flex>
        )}

        {loading && !entries ? (
          <div style={GRID_STYLE(token.margin)}>
            {Array.from({ length: 8 }, (_, idx) => (
              <Skeleton.Button
                key={idx}
                active
                block
                style={{ height: 224, borderRadius: 22 }}
              />
            ))}
          </div>
        ) : error && !entries ? (
          <Flex vertical align="center" gap={token.margin} style={{ padding: token.paddingXL }}>
            <Typography.Text type="secondary" style={{ fontSize: 15 }}>
              {error}
            </Typography.Text>
            <Press size={44} tone="primary" onClick={() => void loadMarket(true)}>
              Try again
            </Press>
          </Flex>
        ) : shown.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              query
                ? 'No matches'
                : scope === 'current'
                  ? `Nothing for ${profileName ?? 'this server'} yet`
                  : 'Nothing here yet'
            }
          >
            {!query && scope === 'current' && (
              <Press size={44} onClick={() => setScope('all')}>
                Show all servers
              </Press>
            )}
          </Empty>
        ) : activeKind === 'all' ? (
          <Flex vertical gap={token.marginXL}>
            {visibleKinds.map((k) => {
              const list = byKind[k];
              const preview = query ? list : list.slice(0, SECTION_PREVIEW);
              return (
                <Flex key={k} vertical gap={token.marginSM}>
                  <Flex align="center" justify="space-between" gap={token.marginSM}>
                    <Flex align="baseline" gap={token.marginXS}>
                      <Typography.Title level={4} style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        {SHARE_KIND_INFO[k].plural}
                      </Typography.Title>
                      <Typography.Text type="secondary" style={{ fontSize: 13, fontWeight: 600 }}>
                        {list.length}
                      </Typography.Text>
                    </Flex>
                    {list.length > preview.length && (
                      <Press
                        size={36}
                        tone="ghost"
                        onClick={() => setKind(k)}
                        style={{ color: token.colorTextSecondary, padding: `0 ${token.paddingSM}px` }}
                      >
                        See all
                        <RightOutlined style={{ fontSize: 11 }} />
                      </Press>
                    )}
                  </Flex>
                  <div style={GRID_STYLE(token.margin)}>
                    {preview.map((entry) => (
                      <MarketTile
                        key={entry.id}
                        entry={entry}
                        state={stateOf(entry)}
                        onSelect={() => setPicked(entry)}
                      />
                    ))}
                  </div>
                </Flex>
              );
            })}
          </Flex>
        ) : (
          <div style={GRID_STYLE(token.margin)}>
            {shown.map((entry) => (
              <MarketTile
                key={entry.id}
                entry={entry}
                state={stateOf(entry)}
                onSelect={() => setPicked(entry)}
              />
            ))}
          </div>
        )}
      </Flex>

      {picked && (
        <MarketItemSheet
          entry={picked}
          state={stateOf(picked)}
          localRef={installed[shareInstallKey(picked.id, picked.kind, serverId)]?.localRef}
          busy={busyId === picked.id}
          onInstall={() => void handleInstall(picked)}
          onOpenInstalled={() => {
            const ref = installed[shareInstallKey(picked.id, picked.kind, serverId)]?.localRef;
            setPicked(null);
            if (ref) openInstalled(picked.kind, ref);
          }}
          onClose={() => setPicked(null)}
        />
      )}
    </Page>
  );
};

export default SimpleMarketplace;

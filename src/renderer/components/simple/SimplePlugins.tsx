import React, { useState } from 'react';
import { Empty, Flex, Input, theme } from 'antd';
import { SearchOutlined, ShopOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useResolvedScript } from '../dashboard/profileScripts/useResolvedScript';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import ScriptArt from '../general/ScriptArt';
import { Page, Press } from './ui';
import { useRunnables, type Runnable } from './useRunnables';
import { useRunState } from './useRunState';

const tileStyle = (token: ReturnType<typeof theme.useToken>['token']): React.CSSProperties =>
  ({
    '--sp-ledge': '2px',
    display: 'flex',
    flexDirection: 'column',
    gap: token.marginSM,
    padding: token.paddingXS,
    paddingBottom: token.paddingSM,
    border: 0,
    borderRadius: 22,
    cursor: 'pointer',
    textAlign: 'start',
    fontFamily: 'inherit',
    color: token.colorText,
    background: token.colorFillQuaternary,
  }) as React.CSSProperties;

/** One plugin; hidden while it doesn't match the search (profile scripts only know their name once loaded). */
const Tile: React.FC<{ runnable: Runnable; query: string }> = ({ runnable, query }) => {
  const { token } = theme.useToken();
  const { setPanel } = usePanelContext();
  const { info } = useResolvedScript(runnable.script, runnable.info);
  const { running } = useRunState(info ?? undefined);
  const profileScript = runnable.info ? undefined : runnable.script;
  if (query && !`${info?.name ?? ''} ${info?.description ?? ''}`.toLowerCase().includes(query)) return null;

  return (
    <button
      type="button"
      className="sp-press"
      disabled={!info}
      onClick={() => info && setPanel({ active: true, tab: 'plugin', data: { plugin: info, profileScript } })}
      style={tileStyle(token)}
    >
      <ScriptArt name={info?.name} banner={info?.banner} size="100%" />
      <span style={{ display: 'flex', alignItems: 'center', gap: token.marginXS, paddingInline: token.paddingXXS, minWidth: 0 }}>
        {running && <span aria-label="Running" style={{ width: 10, height: 10, flexShrink: 0, borderRadius: '50%', background: token.colorSuccess }} />}
        <span style={{ fontSize: 15, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {info?.name ?? ' '}
        </span>
      </span>
    </button>
  );
};

/** Everything you can run, as tiles; tap one to start it. Search them, or find more in the marketplace. */
const SimplePlugins: React.FC = () => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const runnables = useRunnables();
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();

  return (
    <Page>
      <Flex vertical gap={token.marginLG}>
        <Flex align="center" gap={token.marginSM}>
          <Input
            allowClear
            autoFocus
            size="large"
            prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
            placeholder="Search plugins"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 360, borderRadius: 14 }}
          />
          <Press
            size={44}
            tone={runnables.length ? 'plain' : 'primary'}
            icon={<ShopOutlined />}
            onClick={() => navigate('/marketplace', { state: { search } })}
            style={{ marginInlineStart: 'auto' }}
          >
            {query ? 'Search the marketplace' : 'Marketplace'}
          </Press>
        </Flex>
        {runnables.length ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(176px, 1fr))', gap: token.margin }}>
            {runnables.map((r) => (
              <Tile key={r.script.id} runnable={r} query={query} />
            ))}
          </div>
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No plugins yet" />
        )}
      </Flex>
    </Page>
  );
};

export default SimplePlugins;

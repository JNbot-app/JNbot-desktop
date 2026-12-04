import React, { useContext, useMemo, useState } from 'react';
import { Empty, Flex, Input, theme } from 'antd';
import { ImportOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { useSettingsStore, selectAlts } from '../../redux/settings';
import { AppContext } from '../../redux/appContext';
import ImportAlts from '../alts/ImportAlts';
import { Page, Press, Skin } from './ui';

/** Every account as a small head; tap one to join, edit or remove it. */
const SimpleAccounts: React.FC = () => {
  const { token } = theme.useToken();
  const alts = useSettingsStore(selectAlts);
  const playing = useSettingsStore((s) => s.activeBots);
  const { openAccountProfile, openAltEditor } = useContext(AppContext);
  const [query, setQuery] = useState('');

  const online = useMemo(() => new Set(playing.map((b) => b.username)), [playing]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? alts.filter((a) => a.username.toLowerCase().includes(q)) : alts;
  }, [alts, query]);

  return (
    <Page>
      <Flex vertical gap={token.marginLG}>
        <Flex gap={token.marginSM} align="center">
          {alts.length > 12 && (
            <Input
              allowClear
              size="large"
              prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
              placeholder={`Search ${alts.length} accounts`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ maxWidth: 320, borderRadius: 14 }}
            />
          )}
          <Flex gap={token.marginXS} align="center" style={{ marginInlineStart: 'auto' }}>
            <ImportAlts
              trigger={(open) => (
                <Press size={44} icon={<ImportOutlined />} onClick={open}>
                  Import
                </Press>
              )}
            />
            <Press tone="primary" size={44} icon={<PlusOutlined />} onClick={() => openAltEditor()}>
              Add
            </Press>
          </Flex>
        </Flex>

        {shown.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={alts.length ? 'No matches' : 'No accounts yet'} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: token.marginXS }}>
            {shown.map(({ username }) => (
              <button
                key={username}
                type="button"
                className="sp-press"
                title={online.has(username) ? `${username} · playing` : username}
                onClick={() => openAccountProfile(username)}
                style={{
                  '--sp-ledge': '2px',
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: token.marginXS,
                  padding: `${token.paddingSM}px ${token.paddingXS}px`,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  fontSize: 13,
                  fontWeight: 600,
                  color: token.colorText,
                  borderRadius: 16,
                  border: 0,
                  background: token.colorFillQuaternary,
                  contentVisibility: 'auto',
                  containIntrinsicSize: '104px',
                } as React.CSSProperties}
              >
                <Skin username={username} size={48} style={{ borderRadius: 8 }} />
                <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{username}</span>
                {online.has(username) && (
                  <span
                    aria-label="Playing"
                    style={{ position: 'absolute', top: 8, right: 8, width: 10, height: 10, borderRadius: '50%', background: token.colorSuccess }}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </Flex>
    </Page>
  );
};

export default SimpleAccounts;

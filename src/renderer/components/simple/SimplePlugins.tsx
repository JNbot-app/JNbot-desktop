import React from 'react';
import { theme } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useResolvedScript } from '../dashboard/profileScripts/useResolvedScript';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import ScriptArt from './ScriptArt';
import { Page } from './ui';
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

const Tile: React.FC<{ runnable: Runnable }> = ({ runnable }) => {
  const { token } = theme.useToken();
  const { setPanel } = usePanelContext();
  const { info } = useResolvedScript(runnable.script, runnable.info);
  const { running } = useRunState(info ?? undefined);
  const profileScript = runnable.info ? undefined : runnable.script;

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

/** Everything you can run, as tiles; tap one to start it. */
const SimplePlugins: React.FC = () => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const runnables = useRunnables();

  return (
    <Page>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(176px, 1fr))', gap: token.margin }}>
        {runnables.map((r) => (
          <Tile key={r.script.id} runnable={r} />
        ))}
        <button
          type="button"
          className="sp-press"
          onClick={() => navigate('/marketplace')}
          style={{ ...tileStyle(token), justifyContent: 'center', alignItems: 'center', minHeight: 200, background: 'transparent', border: `2px dashed ${token.colorBorder}`, fontSize: 15, fontWeight: 700, color: token.colorTextSecondary }}
        >
          <PlusOutlined style={{ fontSize: 28 }} />
          Get more
        </button>
      </div>
    </Page>
  );
};

export default SimplePlugins;

import React, { useState } from 'react';
import { Flex, Grid, Tooltip, Typography, theme } from 'antd';
import { CaretRightFilled, PauseOutlined, PlusOutlined, SlidersOutlined, StepBackwardOutlined, StepForwardOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useSettingsStore } from '../../redux/settings';
import { pluginPresets, selectedPresetId, DEFAULT_PRESET } from '../../../common/pluginPresets';
import { ScriptControl } from '../../../common/CommonEnums';
import { useResolvedScript } from '../dashboard/profileScripts/useResolvedScript';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import ScriptArt from '../general/ScriptArt';
import HomeDock from './HomeDock';
import { Press, onWorld } from './ui';
import { useRunnables, type Runnable } from './useRunnables';
import { useRunState } from './useRunState';
import { dragAction } from './dropAction';

/** The run controls that take the options button's place. */
const STEPS = ScriptControl.PREVIOUS | ScriptControl.SKIP | ScriptControl.PAUSE | ScriptControl.RESUME;

const PICKED_KEY = 'simplePicked';
const SHELF_TILE = 96;

const shelfTileStyle = (token: ReturnType<typeof theme.useToken>['token']): React.CSSProperties =>
  ({
    '--sp-ledge': '2px',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    width: SHELF_TILE,
    flexShrink: 0,
    padding: token.paddingXS,
    borderRadius: 18,
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: 13,
    fontWeight: 600,
    color: token.colorText,
  }) as React.CSSProperties;

/** One plugin on the shelf; a dot shows it runs. */
const ShelfTile: React.FC<{ runnable: Runnable; active: boolean; onPick: () => void }> = ({ runnable, active, onPick }) => {
  const { token } = theme.useToken();
  const { info } = useResolvedScript(runnable.script, runnable.info);
  const { running } = useRunState(info ?? undefined);
  const name = info?.name ?? runnable.script.pluginId ?? '';
  const action = info?.scriptType === 'action' || info?.scriptType === 'botExtension';

  return (
    <button
      type="button"
      {...(action && info ? dragAction(info.pluginId) : undefined)}
      className="sp-press"
      aria-pressed={active}
      aria-label={running ? `${name} · Running` : name}
      onClick={onPick}
      style={{
        ...shelfTileStyle(token),
        background: active ? token.colorPrimaryBg : token.colorFillQuaternary,
        border: `3px solid ${active ? token.colorPrimary : 'transparent'}`,
      }}
    >
      <ScriptArt name={info?.name} banner={info?.banner} size={56} />
      <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      {running && (
        <span
          aria-hidden
          style={{
            position: 'absolute',
            top: 4,
            right: 4,
            width: 14,
            height: 14,
            borderRadius: '50%',
            background: token.colorSuccess,
            border: `3px solid ${token.colorBgLayout}`,
          }}
        />
      )}
    </button>
  );
};

/** Everything you can run, in a row: tap one to put it up front. */
const Shelf: React.FC<{ runnables: Runnable[]; current: string; onPick: (id: string) => void }> = ({ runnables, current, onPick }) => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  return (
    <Flex gap={token.marginSM} className="sp-scroll" style={{ overflowX: 'auto', paddingBottom: token.paddingXXS }}>
      {runnables.map((r) => (
        <ShelfTile key={r.script.id} runnable={r} active={r.script.id === current} onPick={() => onPick(r.script.id)} />
      ))}
      <Tooltip title="Get more">
        <button
          type="button"
          className="sp-press"
          aria-label="Get more"
          onClick={() => navigate('/marketplace')}
          style={{
            ...shelfTileStyle(token),
            fontSize: 22,
            color: token.colorTextSecondary,
            background: 'transparent',
            border: `2px dashed ${token.colorBorder}`,
          }}
        >
          <PlusOutlined />
        </button>
      </Tooltip>
    </Flex>
  );
};

/** The picked plugin, big, with START and its options. */
const Starter: React.FC<{ current: Runnable }> = ({ current }) => {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const { info } = useResolvedScript(current.script, current.info);
  const profileScript = current.info ? undefined : current.script;
  const run = useRunState(info ?? undefined, !!profileScript);
  const { setPanel } = usePanelContext();
  const preset = useSettingsStore((s) => {
    const stored = info?.pluginId ? s.settings.scripts?.[info.pluginId] : undefined;
    const id = selectedPresetId(stored);
    return id === DEFAULT_PRESET ? undefined : pluginPresets(stored)[id]?.name;
  });

  return (
    <Flex vertical gap={token.marginLG} style={{ flex: '1 1 auto', minWidth: 0 }}>
      <Typography.Title level={1} ellipsis style={{ margin: 0, maxWidth: '100%', fontSize: screens.md ? 56 : 36, lineHeight: 1.1, letterSpacing: -1, ...onWorld(token) }}>
        {info?.name ?? ' '}
      </Typography.Title>
      <Flex gap={token.marginSM} align="flex-start">
        <Press
          size={64}
          tone={run.running ? 'danger' : 'primary'}
          icon={run.running ? undefined : <CaretRightFilled />}
          disabled={run.busy}
          fill={run.percent}
          onClick={() => (run.running ? run.stop() : run.start())}
          style={{ minWidth: 240 }}
        >
          {run.running ? (run.progress ? `STOP · ${run.progress}` : 'STOP') : 'START'}
        </Press>
        {/* While it runs, options give way to pausing and stepping back or ahead one alt, when the plugin can. */}
        {run.running && run.controls & STEPS ? (
          <Flex gap={token.marginXXS}>
            {run.controls & ScriptControl.PREVIOUS ? (
              <Tooltip title="Previous alt">
                <Press size={64} icon={<StepBackwardOutlined />} aria-label="Previous alt" onClick={() => run.control(ScriptControl.PREVIOUS)} />
              </Tooltip>
            ) : null}
            {run.controls & (ScriptControl.PAUSE | ScriptControl.RESUME) ? (
              <Tooltip title={run.paused ? 'Resume' : 'Pause'}>
                <Press
                  size={64}
                  tone={run.paused ? 'primary' : undefined}
                  icon={run.paused ? <CaretRightFilled /> : <PauseOutlined />}
                  aria-label={run.paused ? 'Resume' : 'Pause'}
                  onClick={run.togglePause}
                />
              </Tooltip>
            ) : null}
            {run.controls & ScriptControl.SKIP ? (
              <Tooltip title="Next alt">
                <Press size={64} icon={<StepForwardOutlined />} aria-label="Next alt" onClick={() => run.control(ScriptControl.SKIP)} />
              </Tooltip>
            ) : null}
          </Flex>
        ) : (
          <Press
            size={64}
            icon={<SlidersOutlined />}
            aria-label="Options"
            disabled={!info}
            onClick={() => info && setPanel({ active: true, tab: 'plugin', data: { plugin: info, profileScript } })}
          >
            {preset}
          </Press>
        )}
      </Flex>
    </Flex>
  );
};

/** Home: the picked plugin up front with START, cooldowns and logs folded in the corner, everything else on the shelf below. */
const HomeStage: React.FC = () => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const runnables = useRunnables();
  const [picked, setPicked] = useState(() => window.localStorage.getItem(PICKED_KEY) ?? undefined);
  const current = runnables.find((r) => r.script.id === picked) ?? runnables[0];

  const pick = (id: string) => {
    window.localStorage.setItem(PICKED_KEY, id);
    setPicked(id);
  };

  return (
    <Flex
      vertical
      justify="flex-end"
      gap={token.marginXL}
      style={{ height: '100%', boxSizing: 'border-box', padding: `${token.paddingLG}px ${token.paddingXL}px ${token.paddingLG}px` }}
    >
      {/* In a narrow window the dock wraps under START instead of covering it. */}
      <Flex wrap align="flex-end" justify="space-between" gap={`${token.marginMD}px ${token.marginXL}px`}>
        {current ? (
          <Starter key={current.script.id} current={current} />
        ) : (
          <Press size={64} tone="primary" icon={<PlusOutlined />} onClick={() => navigate('/marketplace')}>
            Get plugins
          </Press>
        )}
        <HomeDock />
      </Flex>
      {current && <Shelf runnables={runnables} current={current.script.id} onPick={pick} />}
    </Flex>
  );
};

export default HomeStage;

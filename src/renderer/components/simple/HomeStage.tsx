import React, { useState } from 'react';
import { Flex, Grid, Input, Popover, Typography, theme } from 'antd';
import { CaretRightFilled, DownOutlined, LoginOutlined, PlusOutlined, SlidersOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useSettingsStore, updateScriptSettings } from '../../redux/settings';
import { pluginPresets, selectedPresetId, DEFAULT_PRESET } from '../../../common/pluginPresets';
import { useResolvedScript } from '../dashboard/profileScripts/useResolvedScript';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import { AltGrid } from '../mcLauncher/AccountButton';
import ScriptArt from './ScriptArt';
import { Press, Skin, onWorld } from './ui';
import { useRunnables, type Runnable } from './useRunnables';
import { useRunState } from './useRunState';
import { useJoin, useJoinAccount } from './useJoin';

const PICKED_KEY = 'simplePicked';

const PickerTile: React.FC<{ runnable: Runnable; active: boolean; onPick: () => void }> = ({ runnable, active, onPick }) => {
  const { token } = theme.useToken();
  const { info } = useResolvedScript(runnable.script, runnable.info);
  return (
    <button
      type="button"
      className="sp-press"
      aria-pressed={active}
      onClick={onPick}
      style={{
        '--sp-ledge': '1px',
        display: 'flex',
        alignItems: 'center',
        gap: token.marginSM,
        padding: token.paddingXS,
        border: 0,
        borderRadius: 14,
        cursor: 'pointer',
        textAlign: 'start',
        fontFamily: 'inherit',
        fontSize: 15,
        fontWeight: 600,
        color: token.colorText,
        background: active ? token.colorPrimaryBg : 'transparent',
      } as React.CSSProperties}
    >
      <ScriptArt name={info?.name} banner={info?.banner} size={40} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info?.name ?? runnable.script.pluginId}</span>
    </button>
  );
};

const Picker: React.FC<{ runnables: Runnable[]; current: string; onPick: (id: string) => void }> = ({ runnables, current, onPick }) => {
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q
    ? runnables.filter((r) => (r.info?.name ?? r.script.pluginId ?? r.script.id).toLowerCase().includes(q))
    : runnables;

  return (
    <Flex vertical gap={token.marginSM} style={{ width: 480, maxWidth: '80vw' }}>
      {runnables.length > 8 && (
        <Input size="large" autoFocus allowClear placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <div className="sp-scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 2, maxHeight: 380, overflowY: 'auto' }}>
        {shown.map((r) => (
          <PickerTile key={r.script.id} runnable={r} active={r.script.id === current} onPick={() => onPick(r.script.id)} />
        ))}
      </div>
      <Press tone="ghost" size={40} icon={<PlusOutlined />} onClick={() => navigate('/marketplace')}>
        Get more
      </Press>
    </Flex>
  );
};

/** The account standing in the world, ready to join. */
const Joiner: React.FC<{ height: number }> = ({ height }) => {
  const { token } = theme.useToken();
  const username = useJoinAccount();
  const online = useSettingsStore((s) => s.activeBots.some((b) => b.username === username));
  const { join, joining } = useJoin();
  const [open, setOpen] = useState(false);

  return (
    <Flex vertical align="center" gap={token.marginSM} style={{ flexShrink: 0 }}>
      <Skin username={username} kind="body" size={height} style={{ filter: `drop-shadow(0 8px 20px ${token.colorBgLayout})` }} />
      <Popover
        trigger="click"
        placement="leftBottom"
        arrow={false}
        open={open}
        onOpenChange={setOpen}
        content={
          <AltGrid
            username={username}
            onSelect={(name) => {
              setOpen(false);
              updateScriptSettings({ optionId: 'username', value: name, scriptName: 'chat' });
            }}
          />
        }
      >
        <Press size={40} style={{ maxWidth: 200 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{username || 'Pick an account'}</span>
          <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />
        </Press>
      </Popover>
      <Press size={48} icon={<LoginOutlined />} disabled={!username || online || joining} onClick={() => join(username)}>
        {online ? 'Playing' : 'Join'}
      </Press>
    </Flex>
  );
};

/** The picked plugin, big, with START and its options. */
const Starter: React.FC<{ runnables: Runnable[]; current: Runnable; onPick: (id: string) => void }> = ({ runnables, current, onPick }) => {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const [open, setOpen] = useState(false);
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
    <>
      <Flex vertical align="flex-start" gap={token.marginSM} style={{ minWidth: 0 }}>
        <Typography.Title level={1} ellipsis style={{ margin: 0, maxWidth: '100%', fontSize: screens.md ? 56 : 36, lineHeight: 1.1, letterSpacing: -1, ...onWorld(token) }}>
          {info?.name ?? '\u00a0'}
        </Typography.Title>
        <Popover
          trigger="click"
          placement="topLeft"
          arrow={false}
          open={open}
          onOpenChange={setOpen}
          content={
            <Picker
              runnables={runnables}
              current={current.script.id}
              onPick={(id) => {
                setOpen(false);
                onPick(id);
              }}
            />
          }
        >
          <Press size={36} style={{ paddingInline: token.paddingSM, fontSize: 14 }}>
            Something else
            <DownOutlined style={{ fontSize: 10, color: token.colorTextTertiary }} />
          </Press>
        </Popover>
      </Flex>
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
        <Press
          size={64}
          icon={<SlidersOutlined />}
          aria-label="Options"
          disabled={!info}
          onClick={() => info && setPanel({ active: true, tab: 'plugin', data: { plugin: info, profileScript } })}
        >
          {preset}
        </Press>
      </Flex>
    </>
  );
};

/** Home: pick what to do and press START; your account waits on the right to join. */
const HomeStage: React.FC = () => {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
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
      align="flex-end"
      justify="space-between"
      gap={token.marginXL}
      style={{ height: '100%', boxSizing: 'border-box', padding: `${token.paddingLG}px ${token.paddingXL}px ${token.paddingXL + token.paddingSM}px` }}
    >
      <Flex vertical gap={token.marginLG} style={{ minWidth: 0 }}>
        {current ? (
          <Starter key={current.script.id} runnables={runnables} current={current} onPick={pick} />
        ) : (
          <Press size={64} tone="primary" icon={<PlusOutlined />} onClick={() => navigate('/marketplace')}>
            Get plugins
          </Press>
        )}
      </Flex>
      {screens.lg && <Joiner height={screens.xl ? 288 : 224} />}
    </Flex>
  );
};

export default HomeStage;

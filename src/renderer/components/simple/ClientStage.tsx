import React, { useCallback, useEffect, useState } from 'react';
import { Flex, Grid, Input, Segmented, Slider, Typography, theme } from 'antd';
import { MessageOutlined } from '@ant-design/icons';
import { LuMousePointerClick, LuPower } from 'react-icons/lu';
import type { ActiveBotsType } from '../../../main/src/types';
import type { McClientControl as Control, McClientControlState, McMouseButton } from '../../../main/src/functions/minecraft/McClientControls';
import { useSettingsStore, selectScripts } from '../../redux/settings';
import useAppApi from '../../hooks/useAppApi';
import { Press, Sheet, onWorld } from './ui';

type Bot = ActiveBotsType[number];
type Mode = 'off' | 'hold' | 'auto';

const IDLE: McClientControlState = { held: { left: false, right: false }, cps: { left: 0, right: 0 } };
const DEFAULT_CPS = 10;

/** Talks to the player's own client; every answer is its control state, so the buttons stay in sync. */
const useClientControls = (clientId: string) => {
  const { message } = useAppApi();
  const [state, setState] = useState(IDLE);
  const send = useCallback(
    (control: Control) =>
      window.ipcRenderer
        .get<McClientControlState>('MC_CLIENT_CONTROL', { ...control, clientId })
        .then(setState, (error: unknown) => message.error(error instanceof Error ? error.message : String(error))),
    [clientId, message],
  );
  useEffect(() => {
    void send({ action: 'state' });
  }, [send]);
  return { state, send };
};

const modeOf = (state: McClientControlState, button: McMouseButton): Mode =>
  state.held[button] ? 'hold' : state.cps[button] ? 'auto' : 'off';

/** One mouse button: let go, hold it down (mining, eating) or click it for you. */
const ButtonControl: React.FC<{ button: McMouseButton; state: McClientControlState; send: (c: Control) => unknown }> = ({ button, state, send }) => {
  const { token } = theme.useToken();
  const mode = modeOf(state, button);
  const [cps, setCps] = useState(state.cps[button] || DEFAULT_CPS);
  const set = (next: Mode, rate = cps) => {
    if (next === 'hold') send({ action: 'hold', button, held: true });
    else if (next === 'auto') send({ action: 'autoClick', button, cps: rate });
    else if (mode === 'hold') send({ action: 'hold', button, held: false });
    else send({ action: 'autoClick', button, cps: 0 });
  };

  return (
    <Flex vertical gap={token.marginSM} style={{ flex: 1, minWidth: 0 }}>
      <Typography.Text strong>{button === 'left' ? 'Left mouse' : 'Right mouse'}</Typography.Text>
      <Segmented
        block
        size="large"
        value={mode}
        onChange={(value) => set(value as Mode)}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'hold', label: 'Hold' },
          { value: 'auto', label: 'Auto click' },
        ]}
      />
      {mode === 'auto' && (
        <Flex vertical>
          <Typography.Text type="secondary">{cps} clicks per second</Typography.Text>
          <Slider min={1} max={20} value={cps} onChange={setCps} onChangeComplete={(rate) => set('auto', rate)} />
        </Flex>
      )}
    </Flex>
  );
};

const ChatSheet: React.FC<{ username: string; send: (c: Control) => Promise<unknown>; onClose: () => void }> = ({ username, send, onClose }) => {
  const [text, setText] = useState('');
  const submit = () => {
    if (!text.trim()) return;
    void send({ action: 'chat', message: text }).then(() => setText(''));
  };
  return (
    <Sheet open onClose={onClose} title={username}>
      {/* Replies show in the game itself, which is already open. */}
      <Input.Search
        autoFocus
        size="large"
        placeholder="Say something or type a /command"
        enterButton="Send"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onSearch={submit}
      />
    </Sheet>
  );
};

/**
 * A game the player launched with the JNbot client: it isn't a bot, so there
 * is no inventory or map, but the app can chat and click for them.
 */
const ClientStage: React.FC<{ bot: Bot }> = ({ bot }) => {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const scripts = useSettingsStore(selectScripts);
  const { state, send } = useClientControls(bot.id);
  const [sheet, setSheet] = useState<'chat' | 'clicker' | null>(null);
  const close = () => setSheet(null);
  const clicking = state.held.left || state.held.right || !!state.cps.left || !!state.cps.right;
  const game = Object.values(scripts.raw).find((script) => script.minecraft?.clientId === bot.id);

  return (
    <Flex
      data-world-through
      vertical
      justify="flex-end"
      gap={token.marginLG}
      style={{ height: '100%', boxSizing: 'border-box', padding: `${token.paddingLG}px ${token.paddingXL}px ${token.paddingXL + token.paddingSM}px` }}
    >
      <Flex data-world-through vertical gap={token.marginSM} style={{ minWidth: 0 }}>
        <Typography.Title level={1} ellipsis style={{ alignSelf: 'flex-start', maxWidth: '100%', margin: 0, fontSize: screens.md ? 56 : 36, lineHeight: 1.1, letterSpacing: -1, ...onWorld(token) }}>
          {bot.username}
        </Typography.Title>
        <Typography.Text style={{ fontSize: 15, color: token.colorTextSecondary, ...onWorld(token) }}>Playing in Minecraft {bot.version}</Typography.Text>
      </Flex>
      <Flex data-world-through gap={token.marginSM} wrap>
        <Press size={64} tone="primary" icon={<MessageOutlined />} onClick={() => setSheet('chat')} style={{ minWidth: 200 }}>
          CHAT
        </Press>
        <Press size={64} tone={clicking ? 'primary' : 'plain'} icon={<LuMousePointerClick />} onClick={() => setSheet('clicker')}>
          {clicking ? 'Clicking' : 'Clicker'}
        </Press>
        {game && (
          <Press size={64} icon={<LuPower />} onClick={() => scripts.stop(game.instanceId)} style={{ color: token.colorError }}>
            Close game
          </Press>
        )}
      </Flex>

      {sheet === 'chat' && <ChatSheet username={bot.username} send={send} onClose={close} />}
      {sheet === 'clicker' && (
        <Sheet open onClose={close} title="Clicker">
          <Flex gap={token.marginLG}>
            <ButtonControl button="left" state={state} send={send} />
            <ButtonControl button="right" state={state} send={send} />
          </Flex>
        </Sheet>
      )}
    </Flex>
  );
};

export default ClientStage;

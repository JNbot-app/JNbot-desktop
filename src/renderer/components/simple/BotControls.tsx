import React, { useEffect, useState } from 'react';
import { Flex, Select, Typography, theme } from 'antd';
import { ArrowDownOutlined, KeyOutlined, ArrowLeftOutlined, ArrowRightOutlined, ArrowUpOutlined, RedoOutlined, UndoOutlined } from '@ant-design/icons';
import { LuSquare } from 'react-icons/lu';
import botEvents from '../../utils/botEvents';
import { useSettingsStore, selectJNDataByServer } from '../../redux/settings';
import type { MovementData } from '../bot/types';
import { Press } from './ui';

type Mouse = { left: boolean; right: boolean };
type Key = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'sneak';

const TURN = Math.PI / 4;

/** Left and right mouse buttons: tap to click, Hold to keep pressing (mining, eating, drawing a bow). */
const MouseButtons: React.FC<{ botId: number }> = ({ botId }) => {
  const { token } = theme.useToken();
  const [held, setHeld] = useState<Mouse>({ left: false, right: false });
  const mouse = (data?: { button: keyof Mouse; mode: 'click' | 'press' | 'release' }) =>
    botEvents.actionAsync(botId, 'mouse', data).then((state) => state && setHeld(state), () => {});

  useEffect(() => {
    mouse();
  }, [botId]);

  return (
    <Flex gap={token.marginSM}>
      {(['left', 'right'] as const).map((button) => (
        <Flex key={button} vertical gap={token.marginXS} style={{ flex: 1 }}>
          <Press block size={48} onClick={() => mouse({ button, mode: 'click' })}>
            {button === 'left' ? 'Left click' : 'Right click'}
          </Press>
          <Press block size={36} tone={held[button] ? 'primary' : 'soft'} aria-pressed={held[button]} onClick={() => mouse({ button, mode: held[button] ? 'release' : 'press' })}>
            Hold
          </Press>
        </Flex>
      ))}
    </Flex>
  );
};

/** Walk, strafe, turn, jump and sneak; each tap toggles, the middle stops everything. */
const MovePad: React.FC<{ botId: number }> = ({ botId }) => {
  const { token } = theme.useToken();
  const [move, setMove] = useState<MovementData>();

  useEffect(() => {
    setMove(undefined);
    const unsub = botEvents.subscribe(botId, 'movement-state', (data: MovementData) => data && setMove(data));
    botEvents.action(botId, 'movementPacket');
    return unsub;
  }, [botId]);

  const key = (k: Key, icon: React.ReactNode, label: string) => (
    <Press
      size={52}
      icon={icon}
      tone={move?.[k] ? 'primary' : 'plain'}
      aria-pressed={!!move?.[k]}
      aria-label={label}
      onClick={() => botEvents.action(botId, 'toggleMovement', k)}
    />
  );
  const turn = (by: number, icon: React.ReactNode, label: string) => (
    <Press size={52} tone="soft" icon={icon} aria-label={label} disabled={!move} onClick={() => move && botEvents.action(botId, 'setHeadRotation', { yaw: move.yaw + by, pitch: move.pitch })} />
  );

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 52px)', gap: token.marginXS, justifyContent: 'center' }}>
      {turn(TURN, <UndoOutlined />, 'Turn left')}
      {key('forward', <ArrowUpOutlined />, 'Forward')}
      {turn(-TURN, <RedoOutlined />, 'Turn right')}
      {key('left', <ArrowLeftOutlined />, 'Left')}
      <Press size={52} tone="soft" icon={<LuSquare />} aria-label="Stop" onClick={() => botEvents.action(botId, 'stopMovement')} />
      {key('right', <ArrowRightOutlined />, 'Right')}
      {key('jump', <span style={{ fontSize: 13 }}>Jump</span>, 'Jump')}
      {key('back', <ArrowDownOutlined />, 'Back')}
      {key('sneak', <span style={{ fontSize: 13 }}>Sneak</span>, 'Sneak')}
    </div>
  );
};

/** Join one of the server's gamemodes. */
const Gamemode: React.FC<{ botId: number }> = ({ botId }) => {
  const { token } = theme.useToken();
  const { gamemodes, defaultGamemode } = useSettingsStore(selectJNDataByServer).data;
  const [gamemode, setGamemode] = useState(defaultGamemode || gamemodes[0]);
  const [joining, setJoining] = useState(false);
  if (!gamemodes.length) return null;

  const join = () => {
    setJoining(true);
    botEvents
      .actionAsync(botId, 'joinGamemode', gamemode)
      .catch(() => {})
      .finally(() => setJoining(false));
  };

  return (
    <Flex vertical gap={token.marginXS}>
      <Typography.Text type="secondary" style={{ fontSize: 13 }}>
        Gamemode
      </Typography.Text>
      <Flex gap={token.marginXS}>
        <Select size="large" value={gamemode} onChange={setGamemode} options={gamemodes.map((gm) => ({ value: gm, label: gm }))} style={{ flex: 1, minWidth: 0 }} />
        <Press size={40} tone="primary" disabled={!gamemode || joining} onClick={join}>
          {joining ? 'Joining…' : 'Join'}
        </Press>
      </Flex>
    </Flex>
  );
};

/** Drive the bot by hand, beside its map: mouse buttons, walking, the server's gamemodes and logging in. */
const BotControls: React.FC<{ botId: number }> = ({ botId }) => {
  const { token } = theme.useToken();
  return (
    <Flex vertical gap={token.marginLG} style={{ width: 260, flexShrink: 0 }}>
      <MouseButtons botId={botId} />
      <MovePad botId={botId} />
      <Gamemode botId={botId} />
      {/* Logs in with the account's saved password (asks for it when there is none), without showing it. */}
      <Press block size={44} tone="soft" icon={<KeyOutlined />} onClick={() => botEvents.action(botId, 'login')}>
        Authenticate
      </Press>
    </Flex>
  );
};

export default BotControls;

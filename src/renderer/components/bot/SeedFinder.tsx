import React, { useEffect, useState } from 'react';
import { Button, Card, Flex, Input, InputNumber, Popover, Progress, Select, Spin, Tag, Tooltip, Typography, theme } from 'antd';
import { CheckCircleFilled, LoadingOutlined, PlusOutlined, PoweroffOutlined, SearchOutlined, SnippetsOutlined, StopOutlined } from '@ant-design/icons';
import { SEED_FINDER_TOPIC, parseStructures, structureName as setName, type SeedFinderState } from '../../../common/seedFinder';
import botEvents from '../../utils/botEvents';
import type { BotInfo } from './types';

/** Finds the world seed from the structures the bot sees (and nether bedrock and the server's seed hash). */
const SeedFinder: React.FC<{ selectedBot: BotInfo }> = ({ selectedBot }) => {
  const { botId } = selectedBot;
  const [state, setState] = useState<SeedFinderState | null>(null);

  useEffect(() => {
    setState(null);
    return botEvents.subscribe(botId, SEED_FINDER_TOPIC, setState);
  }, [botId]);

  if (!state) return <Spin />;
  if (state.phase === 'idle') {
    return (
      <Flex vertical gap={12} align="start">
        <Typography.Text type="secondary">Finds the world seed from the structures the bot sees while it explores.</Typography.Text>
        <Button type="primary" icon={<SearchOutlined />} onClick={() => botEvents.action(botId, 'startSeedFinder')}>
          Start
        </Button>
      </Flex>
    );
  }

  const ready = state.ready >= 1;
  const canSearch = ready || state.estimate !== undefined;
  return (
    <Flex vertical gap={12}>
      <Flex align="center" gap={8}>
        <Status state={state} />
        <Tooltip title="Stop looking">
          <Button type="text" size="small" icon={<PoweroffOutlined />} onClick={() => botEvents.action(botId, 'closeSeedFinder')} />
        </Tooltip>
      </Flex>
      <Structures botId={botId} state={state} />
      {state.phase === 'searching' ? (
        <Flex align="center" gap={12}>
          <Progress percent={Math.floor(state.progress * 100)} style={{ flex: 1, margin: 0 }} />
          <Button icon={<StopOutlined />} onClick={() => botEvents.action(botId, 'stopSeedFinder')}>
            Stop
          </Button>
        </Flex>
      ) : (
        <>
          {!ready && <Progress percent={Math.floor(state.ready * 100)} style={{ margin: 0 }} />}
          <Button type="primary" icon={<SearchOutlined />} disabled={!canSearch} onClick={() => botEvents.action(botId, 'findSeed')}>
            {!ready && state.estimate !== undefined ? `Find seed (~${duration(state.estimate)})` : 'Find seed'}
          </Button>
        </>
      )}
      {!state.hashedSeed && !state.floorBedrock && !state.biomes && (
        <Typography.Text type="secondary">
          No seed hash, overworld bedrock, or biomes (1.18+) to read: only the lower 48 bits can be found.
        </Typography.Text>
      )}
      <SeedResult state={state} />
    </Flex>
  );
};

/** What the finder is doing, and what more structures would do. */
function Status({ state }: { state: SeedFinderState }) {
  const { token } = theme.useToken();
  const ready = state.ready >= 1;
  const [icon, title, hint] =
    state.phase === 'searching'
      ? [
          <LoadingOutlined />,
          state.candidates
            ? `Checking ${state.candidates} candidate ${state.candidates === 1 ? 'seed' : 'seeds'}`
            : `Searching with ${state.searchStructures ?? state.structures.length} structures`,
          'Keep exploring: new structures restart the search when that is faster.',
        ]
      : ready
        ? [<CheckCircleFilled style={{ color: token.colorSuccess }} />, state.bedrock ? 'Enough nether bedrock read' : 'Enough structures found', undefined]
        : [
            <LoadingOutlined />,
            'Looking for structures',
            state.estimate !== undefined
              ? 'A search can start now; more structures make it faster.'
              : 'Explore with the bot: villages, shipwrecks, ruined portals, outposts and temples all count.',
          ];
  return (
    <Flex vertical flex={1}>
      <Flex gap={8}>
        {icon}
        <Typography.Text strong>{title}</Typography.Text>
      </Flex>
      {hint && <Typography.Text type="secondary">{hint}</Typography.Text>}
    </Flex>
  );
}

/** The structures found or added, and a way to add one by hand. */
function Structures({ botId, state }: { botId: number; state: SeedFinderState }) {
  return (
    <Flex wrap gap={8} align="center">
      {state.structures.map(({ set, x, z, manual }) => (
        <Tag
          key={`${set}${x},${z}`}
          variant="filled"
          color={manual ? 'blue' : undefined}
          closable={manual}
          onClose={() => botEvents.action(botId, 'removeSeedStructure', { set, x, z })}
          style={{ marginInlineEnd: 0 }}
        >
          {setName(set)} <Typography.Text type="secondary">{`${x}, ${z}`}</Typography.Text>
        </Tag>
      ))}
      <AddStructure botId={botId} sets={state.sets} />
      <PasteStructures botId={botId} sets={state.sets} />
    </Flex>
  );
}

function AddStructure({ botId, sets }: { botId: number; sets: string[] }) {
  const [open, setOpen] = useState(false);
  const [set, setSet] = useState<string>();
  const [x, setX] = useState<number | null>(null);
  const [z, setZ] = useState<number | null>(null);
  const add = () => {
    botEvents.action(botId, 'addSeedStructures', [{ set: set!, x: x!, z: z! }]);
    setOpen(false);
    setX(null);
    setZ(null);
  };
  const form = (
    <Flex vertical gap={8} style={{ width: 240 }}>
      <Select
        placeholder="Structure"
        value={set}
        onChange={setSet}
        options={sets.map((value) => ({ value, label: setName(value) }))}
      />
      <Flex gap={8}>
        <InputNumber placeholder="X" value={x} onChange={setX} precision={0} style={{ flex: 1 }} />
        <InputNumber placeholder="Z" value={z} onChange={setZ} precision={0} style={{ flex: 1 }} />
      </Flex>
      <Button type="primary" disabled={!set || x === null || z === null} onClick={add}>
        Add
      </Button>
    </Flex>
  );
  return (
    <Popover open={open} onOpenChange={setOpen} trigger="click" content={form}>
      <Button size="small" type="dashed" icon={<PlusOutlined />}>
        Add
      </Button>
    </Popover>
  );
}

/** Adds a pasted list of structures, one per line ("Village -5247, 95448"). */
function PasteStructures({ botId, sets }: { botId: number; sets: string[] }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const { structures, unread } = parseStructures(text, sets);
  const add = () => {
    botEvents.action(botId, 'addSeedStructures', structures);
    setOpen(false);
    setText('');
  };
  const form = (
    <Flex vertical gap={8} style={{ width: 320 }}>
      <Input.TextArea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'Village -5247, 95448\nShipwreck -9004, 86672'}
        autoSize={{ minRows: 4, maxRows: 12 }}
      />
      {unread.length > 0 && <Typography.Text type="danger">Not read: {unread.join(', ')}</Typography.Text>}
      <Button type="primary" disabled={!structures.length} onClick={add}>
        Add {structures.length || ''} {structures.length === 1 ? 'structure' : 'structures'}
      </Button>
    </Flex>
  );
  return (
    <Popover open={open} onOpenChange={setOpen} trigger="click" content={form}>
      <Tooltip title="Paste a list">
        <Button size="small" type="dashed" icon={<SnippetsOutlined />} />
      </Tooltip>
    </Popover>
  );
}

/** A rough search time: "40 s", "12 min", "1.5 h". */
function duration(seconds: number) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

function SeedResult({ state }: { state: SeedFinderState }) {
  const { phase, seeds, partialSeeds } = state;
  if (phase === 'notFound') {
    return <Typography.Text type="danger">No seed matches what the bot saw. A structure may be misread: explore more and search again.</Typography.Text>;
  }
  if (phase !== 'found') return null;
  return (
    <Card size="small">
      <Flex vertical gap={4}>
        {seeds.map((seed) => (
          <Typography.Text key={seed} copyable strong style={{ fontSize: 18 }}>
            {seed}
          </Typography.Text>
        ))}
        {!seeds.length && partialSeeds.length > 0 && (
          <Typography.Text type="secondary">
            {partialSeeds.length > 1 ? 'Possible structure seeds' : 'Structure seed'}: the lower 48 bits of the world seed, which
            place structures the same. Terrain and biomes need the full seed, which the server's seed hash, bedrock or biomes
            did not give.
          </Typography.Text>
        )}
        {partialSeeds.map((seed) => (
          <Typography.Text key={seed} copyable code>
            {seed}
          </Typography.Text>
        ))}
        {state.seconds !== undefined && <Typography.Text type="secondary">Found in {state.seconds.toFixed(1)} s</Typography.Text>}
      </Flex>
    </Card>
  );
}

export default SeedFinder;

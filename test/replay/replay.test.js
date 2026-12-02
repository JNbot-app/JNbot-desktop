/**
 * Replay suite (node:test, run via `npm run test:replay`).
 *
 * 1. Self-test: a synthetic recording made by the engine must replay with zero
 *    mismatches for every tick-boundary mode, so harness bugs show up here.
 * 2. Fixtures: every task in `recordings/` must not get worse than its
 *    `.baseline.json`.
 */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { Vec3 } = require('vec3');
const nbt = require('prismarine-nbt');
const { PlayerState } = require('prismarine-physics');
const registryFor = require('prismarine-registry');
const minecraftData = require('minecraft-data');
const createJavaPhysics = require('../../src/main/src/workers/bot/physics/javaPhysics');
const { loadRecording } = require('./recording');
const { replay } = require('./replay');
const { formatReport } = require('./report');
const { writeSyntheticRecording } = require('./synthetic');
const { listFixtures, readBaseline, compareToBaseline } = require('./fixtures');

/** One version per tick-boundary mode and protocol era. */
const SYNTHETIC_VERSIONS = ['1.8.9', '1.12.2', '1.16.5', '1.20.4', '1.21.4', '1.21.11'];
/** Engine bugs the self-test exposes (reported as todo); the harness reads the wire correctly. */
const KNOWN_ENGINE_BUGS = {};

const CUBE = [0, 0, 0, 1, 1, 1];

function physicsWorld(registry, blockAt) {
  return {
    getBlock(point) {
      const position = point.floored();
      const entry = blockAt(position);
      if (!entry) return null;
      const [name, shape, properties] = entry;
      return { position, name, type: registry.blocksByName[name].id, shapes: shape ? [shape] : [], ...properties };
    },
  };
}

function player(position, velocity, control = {}) {
  return {
    pos: new Vec3(...position),
    vel: new Vec3(...velocity),
    yaw: Math.PI,
    pitch: 0,
    onGround: true,
    jumpTicks: 0,
    control,
  };
}

test('legacy and modern clients step up a half block', () => {
  for (const version of ['1.8.9', '1.20.4', '1.21.11', '26.1']) {
    const registry = registryFor(version);
    const world = physicsWorld(registry, ({ x, y }) => {
      if (y === 0) return ['stone', CUBE];
      if (y === 1 && x === 1) return ['stone', [0, 0, 0, 1, 0.5, 1]];
    });
    const physics = createJavaPhysics(registry, world);
    const state = player([0.6, 1, 0.5], [0.2, -0.0784, 0]);
    physics.simulatePlayer(state, world);
    assert.ok(Math.abs(state.pos.x - 0.8) < 1e-12, version);
    assert.equal(state.pos.y, 1.5, version);
  }
});

test('sneaking checks the ground below the destination even when the path brushes a wall', () => {
  const registry = registryFor('1.21.11');
  const world = physicsWorld(registry, ({ x, y, z }) => {
    if (y === 0 && x === 0 && z === 0) return ['stone', CUBE];
    if (y === 1 && x === 1 && z === 1) return ['stone', CUBE];
  });
  const state = player([1.2, 1, 0.7], [0.4, -0.0784, 0], { sneak: true });
  createJavaPhysics(registry, world).simulatePlayer(state, world);
  assert.ok(state.onGround);
  assert.ok(state.pos.x < 1.3);
});

test('1.16.5 sneaking uses the step height to check ledges', () => {
  const registry = registryFor('1.16.5');
  const world = physicsWorld(registry, ({ x, y }) => {
    if (y === 0 && x === 0) return ['stone', CUBE];
    if (y === 0 && x === 1) return ['stone', [0, 0, 0, 1, 0.125, 1]];
  });
  const state = player([1.18, 1, 0.5], [0.18, -0.0784, 0], { sneak: true });
  createJavaPhysics(registry, world).simulatePlayer(state, world);
  assert.ok(state.onGround);
  assert.ok(state.pos.x < 1.3);
});

test('1.16.5 Soul Speed removes soul sand slowdown', () => {
  const registry = registryFor('1.16.5');
  const world = physicsWorld(registry, ({ y }) =>
    y === 0 ? ['soul_sand', [0, 0, 0, 1, 0.875, 1]] : undefined);
  const physics = createJavaPhysics(registry, world);
  const withoutBoots = player([0.5, 0.875, 0.5], [0.2, -0.0784, 0]);
  const slots = [];
  slots[8] = { nbt: nbt.comp({ Enchantments: nbt.list(nbt.comp([
    { id: nbt.string('minecraft:soul_speed'), lvl: nbt.short(1) },
  ])) }) };
  const bot = {
    registry,
    entity: {
      position: withoutBoots.pos, velocity: withoutBoots.vel, onGround: true,
      yaw: withoutBoots.yaw, pitch: withoutBoots.pitch, effects: {},
    },
    inventory: { slots },
  };
  const withBoots = new PlayerState(bot, {});
  physics.simulatePlayer(withoutBoots, world);
  physics.simulatePlayer(withBoots, world);
  assert.ok(Math.abs(withoutBoots.vel.x / withBoots.vel.x - 0.4) < 1e-12);
});

test('1.16.5 jumps from the ground in shallow water', () => {
  const registry = registryFor('1.16.5');
  const world = physicsWorld(registry, ({ y }) =>
    y === 0 ? ['stone', [0, 0, 0, 1, 0.75, 1], { isWaterlogged: true }] : undefined);
  const state = player([0.5, 0.75, 0.5], [0, -0.0784, 0], { jump: true });
  createJavaPhysics(registry, world).simulatePlayer(state, world);
  assert.ok(state.isInWater);
  assert.ok(Math.abs(state.pos.y - 0.75 - Math.fround(0.42)) < 1e-7);
});

test('1.16.5 applies shallow lava drag and gravity', () => {
  const registry = registryFor('1.16.5');
  const world = physicsWorld(registry, ({ x, y }) => {
    if (y === 0 && x === 0) return ['stone', [0, 0, 0, 1, 0.75, 1]];
    if (y === 0 && x === 1) return ['lava', null, { metadata: 0 }];
  });
  const state = player([0.9, 0.75, 0.5], [0, -0.1, 0]);
  createJavaPhysics(registry, world).simulatePlayer(state, world);
  assert.ok(state.isInLava);
  assert.equal(state.vel.y, -0.025);
});

test('low horizontal velocity is cut off per axis until 1.21.5', () => {
  const displacement = (version) => {
    const world = { getBlock: () => null };
    const state = player([0, 64, 0], [0.0025, 0, 0.0025]);
    state.onGround = false;
    createJavaPhysics(registryFor(version), world).simulatePlayer(state, world);
    return state.pos.x;
  };
  assert.equal(displacement('1.21.4'), 0);
  assert.equal(displacement('1.21.5'), 0.0025);
});

test('26.3 physics applies step height, gravity, and air drag attributes', () => {
  // Synthetic blocks and player state, with protocol 777 from the 26.3 client.
  // The installed Minecraft registry can only decode the protocol through 26.1.
  const base = registryFor('26.1');
  const registry = { ...base, version: { ...base.version, version: 777, minecraftVersion: '26.3' } };
  const world = physicsWorld(registry, ({ x, y }) =>
    y === 0 || (y === 1 && x === 1) ? ['stone', CUBE] : undefined);
  const physics = createJavaPhysics(registry, world);
  const state = player([0.6, 1, 0.5], [0.2, -0.04, 0]);
  state.attributes = {
    'minecraft:step_height': { value: 1.05, modifiers: [] },
    'minecraft:gravity': { value: 0.04, modifiers: [] },
    'minecraft:air_drag_modifier': { value: 0, modifiers: [] },
  };
  physics.simulatePlayer(state, world);
  assert.equal(state.pos.y, 2);
  assert.equal(state.vel.y, -0.04);
  assert.ok(Math.abs(state.vel.x - 0.2 * Math.fround(0.6)) < 1e-12);
});

test('26.3 uses different landing restitution for wool beds, straw beds, and shelf mushrooms', () => {
  const base = registryFor('26.1');
  const registry = {
    ...base,
    version: { ...base.version, version: 777, minecraftVersion: '26.3' },
    blocksByName: {
      ...base.blocksByName,
      straw_bed: { id: 10000, name: 'straw_bed' },
      shelf_mushroom: { id: 10001, name: 'shelf_mushroom' },
    },
  };
  const bounce = (name) => {
    const world = physicsWorld(registry, ({ y }) => y === 0 ? [name, CUBE] : undefined);
    const state = player([0.5, 1, 0.5], [0, -0.4, 0]);
    state.onGround = false;
    createJavaPhysics(registry, world).simulatePlayer(state, world);
    return state.vel.y;
  };
  assert.equal(bounce('red_bed'), (0.4 * 0.75 - 0.08) * Math.fround(0.98));
  assert.equal(bounce('shelf_mushroom'), bounce('red_bed'));
  assert.equal(bounce('straw_bed'), -0.08 * Math.fround(0.98));
});

test('synthetic recordings replay without mismatches', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jnbot-replay-'));
  try {
    for (const version of SYNTHETIC_VERSIONS)
      await t.test(version, { todo: KNOWN_ENGINE_BUGS[version] }, async () => {
        const recording = loadRecording(`${writeSyntheticRecording(version, dir)}.log`);
        const sent = new Set(recording.packets.filter((p) => p.dir === 'c2s').map((p) => p.name));
        for (const name of ['block_dig', 'arm_animation', 'block_place', 'held_item_slot'])
          assert.ok(sent.has(name), `The course sent no ${name}, so the mouse and hotbar went untested`);
        const report = await replay(recording);
        assert.deepStrictEqual(report.tasks.map((t) => t.name), ['move', 'mouse']);
        assert.ok(report.pass, formatReport(report));
      });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('synthetic movement course on every supported protocol', async (t) => {
  const { testedVersions } = require('mineflayer/lib/version');
  const testedProtocols = new Set(SYNTHETIC_VERSIONS.map((version) => registryFor(version).version.version));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jnbot-replay-'));
  try {
    const releases = minecraftData.supportedVersions.pc.filter((version) =>
      /^\d+\.\d+(?:\.\d+)?$/.test(version) && minecraftData(version)?.version.version >= 47);
    for (const version of [...testedVersions, ...releases]) {
      const protocol = registryFor(version).version.version;
      if (testedProtocols.has(protocol)) continue;
      testedProtocols.add(protocol);
      await t.test(version, async () => {
        const recording = loadRecording(`${writeSyntheticRecording(version, dir)}.log`);
        const report = await replay(recording, { task: 'move' });
        assert.ok(report.pass, formatReport(report));
        assert.ok(report.tasks[0].movement.checked >= 100, formatReport(report));
      });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real Java 1.21.11 trajectories stay within 0.003 blocks without task-time corrections', async (t) => {
  const fixtures = new Map([
    ['complex_movement', 628],
    ['sprinting', 509],
    ['swimming', 397],
    ['fly', 365],
    ['movement_survival', 1306],
  ]);
  for (const [task, count] of fixtures) {
    await t.test(task, async () => {
      const file = path.join(__dirname, 'recordings', `${task}-1.21.11.log.gz`);
      const report = await replay(loadRecording(file), { task, sync: false, syncBeforeTask: true, tolerance: 0.003 });
      const { movement, packets, skipped } = report.tasks[0];
      assert.equal(movement.mismatches, 0, formatReport(report));
      assert.equal(movement.checked, count);
      assert.deepEqual(skipped, {});
      const packetLimit = task === 'movement_survival' ? 2 : 0;
      assert.ok(packets.mismatches <= packetLimit, formatReport(report));
    });
  }
});

for (const file of listFixtures())
  test(`fixture ${path.basename(file)}`, async () => {
    const baseline = readBaseline(file);
    assert.ok(baseline, `No baseline for ${path.basename(file)}; run: npm run test:replay -- baseline`);
    const report = await replay(loadRecording(file));
    const { worse, better } = compareToBaseline(report, baseline);
    if (better.length) console.log(`${path.basename(file)} improved (${better.join(', ')}); update with: npm run test:replay -- baseline`);
    assert.deepStrictEqual(worse, [], `${worse.join(', ')}\n\n${formatReport(report)}`);
  });

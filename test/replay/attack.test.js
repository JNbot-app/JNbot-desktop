const assert = require('node:assert/strict');
const test = require('node:test');
const minecraftData = require('minecraft-data');
const { createMineflayerEngine } = require('./engines/mineflayer');
const { courseJoinPackets } = require('./synthetic');

const TARGET = 77;

function tick(engine, packets, input = {}) {
  engine.receive(packets.map(([name, params, state = 'play']) => ({ name, params, state })));
  engine.applyInput(input);
  engine.step();
  assert.deepEqual(engine.errors, []);
  return engine.takeSent();
}

function join(engine, version) {
  const data = minecraftData(version);
  let sent = tick(engine, courseJoinPackets(data));
  if (!data.supportFeature('sendsPlayerLoadedPacket')) return;
  for (let i = 0; i < 100 && !sent.some((packet) => packet.name === 'player_loaded'); i++) sent = tick(engine, []);
}

function spawn(version, name) {
  const uuid = '00000000-0000-0000-0000-000000000077';
  return ['spawn_entity', {
    entityId: TARGET, objectUUID: uuid, type: minecraftData(version).entitiesByName[name].id,
    x: 8.5, y: 64, z: 12.5, yaw: 0, pitch: 0, headPitch: 0, headYaw: 0, objectData: 0, data: 0,
    velocity: { x: 0, y: 0, z: 0 }, velocityX: 0, velocityY: 0, velocityZ: 0,
  }];
}

const sprint = { forward: true, sprint: true };
const actions = (sent) => sent.filter((packet) => packet.name === 'entity_action').map((packet) => packet.params.actionId);

for (const version of ['1.21.11', '1.20.4']) {
  test(`${version} a sprinting knockback hit on a player slows the attacker and stops its sprint`, () => {
    const engine = createMineflayerEngine({ version });
    try {
      join(engine, version);
      tick(engine, [spawn(version, 'player')]);
      for (let i = 0; i < 10; i++) tick(engine, [], sprint);
      const { bot } = engine;
      assert.ok(bot.entity.sprintingLastTick);
      const { x, z } = bot.entity.velocity;
      bot.attack(bot.entities[TARGET]);
      // Player.causeExtraKnockback: velocity * (0.6, 1, 0.6) and setSprinting(false), before the next tick
      assert.equal(bot.entity.velocity.x, x * 0.6);
      assert.equal(bot.entity.velocity.z, z * 0.6);
      assert.equal(bot.entity.sprintingLastTick, false);
      // The sprint key is held, so the next tick sprints again and the server isn't told
      assert.deepEqual(actions(tick(engine, [], sprint)), []);
      assert.ok(bot.entity.sprintingLastTick);
      // The attack strength isn't back yet: no knockback, no slowdown
      tick(engine, [['entity_update_attributes', { entityId: 1234, properties: [{ key: minecraftData(version).attributesByName.attackSpeed.resource, value: 4, modifiers: [] }] }]], sprint);
      const before = bot.entity.velocity.clone();
      bot.attack(bot.entities[TARGET]);
      assert.deepEqual(bot.entity.velocity, before);
      assert.ok(bot.entity.sprintingLastTick);
      // Without the sprint key the hit ends the sprint
      for (let i = 0; i < 10; i++) tick(engine, [], { forward: true });
      bot.attack(bot.entities[TARGET]);
      assert.deepEqual(actions(tick(engine, [], { forward: true })), ['stop_sprinting']);
    } finally {
      engine.close();
    }
  });
}

test('1.21.11 hitting a mob changes nothing on the client (LivingEntity.hurtClient is false)', () => {
  const version = '1.21.11';
  const engine = createMineflayerEngine({ version });
  try {
    join(engine, version);
    tick(engine, [spawn(version, 'zombie')]);
    for (let i = 0; i < 10; i++) tick(engine, [], sprint);
    const { bot } = engine;
    const before = bot.entity.velocity.clone();
    bot.attack(bot.entities[TARGET]);
    assert.deepEqual(bot.entity.velocity, before);
    assert.ok(bot.entity.sprintingLastTick);
    assert.deepEqual(actions(tick(engine, [], sprint)), []);
  } finally {
    engine.close();
  }
});

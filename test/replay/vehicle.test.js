const assert = require('node:assert/strict');
const test = require('node:test');
const minecraftData = require('minecraft-data');
const { createMineflayerEngine } = require('./engines/mineflayer');
const { courseJoinPackets } = require('./synthetic');

const VERSION = '1.16.5';
const PLAYER = 1234;
const VEHICLE = 42;

function tick(engine, packets, input = {}) {
  engine.receive(packets.map(([name, params, state = 'play']) => ({ name, params, state })));
  engine.applyInput(input);
  engine.step();
  assert.deepEqual(engine.errors, []);
  return engine.takeSent();
}

/** Joins; from 1.21.4 the client then waits until it has loaded the level (it sends player_loaded). */
function join(engine, version) {
  const data = minecraftData(version);
  let sent = tick(engine, courseJoinPackets(data));
  if (!data.supportFeature('sendsPlayerLoadedPacket')) return;
  for (let i = 0; i < 100 && !sent.some((packet) => packet.name === 'player_loaded'); i++) sent = tick(engine, []);
  assert.ok(sent.some((packet) => packet.name === 'player_loaded'));
}

function mount(name, version = VERSION, passengers = [PLAYER]) {
  const horse = name === 'horse';
  const uuid = '00000000-0000-0000-0000-000000000042';
  return [
    [horse ? 'spawn_entity_living' : 'spawn_entity', {
      entityId: VEHICLE, entityUUID: uuid, objectUUID: uuid,
      type: minecraftData(version).entitiesByName[name].id,
      x: 8.5, y: 64, z: 7.5, yaw: 0, pitch: 0, headPitch: 0, objectData: 0,
      velocity: { x: 0, y: 0, z: 0 },
    }],
    ['set_passengers', { entityId: VEHICLE, passengers }],
  ];
}

test('1.16.5 rider starts in the minecart seat, even with no player teleport', () => {
  const engine = createMineflayerEngine({ version: VERSION });
  try {
    tick(engine, courseJoinPackets(minecraftData(VERSION)));
    tick(engine, mount('minecart'));
    // Recorded by calling Entity.positionRider in the 1.16.5 client JAR.
    assert.deepEqual(engine.bot.entity.position.toArray(), [8.5, 63.65, 7.5]);
    assert.deepEqual(engine.bot.entity.velocity.toArray(), [0, 0, 0]);
  } finally {
    engine.close();
  }
});

test('1.16.5 minecart retargets a five-tick interpolation and releases the rider on dismount', () => {
  const engine = createMineflayerEngine({ version: VERSION });
  const teleportCart = (x) => ['entity_teleport', {
    entityId: VEHICLE, x, y: 64, z: 7.5, yaw: 0, pitch: 0, onGround: true,
  }];
  try {
    tick(engine, courseJoinPackets(minecraftData(VERSION)));
    tick(engine, mount('minecart'));
    // Captured by invoking the client JAR's AbstractMinecart tick and Entity.positionRider.
    const expected = [8.7, 8.899999999999999, 9.419999999999998, 9.939999999999998,
      10.459999999999999, 10.98, 11.5];
    for (const [i, x] of expected.entries()) {
      const packets = i === 0 ? [teleportCart(9.5)] : i === 2 ? [teleportCart(11.5)] : [];
      const sent = tick(engine, packets);
      assert.equal(engine.bot.entity.position.x, x, `tick ${i + 1}`);
      assert.equal(engine.bot.entity.position.y, 63.65);
      assert.equal(engine.bot.vehicle.position.x, i < 2 ? 9.5 : 11.5);
      assert.deepEqual(sent.map((packet) => packet.name), ['look', 'steer_vehicle']);
    }
    const sent = tick(engine, [['set_passengers', { entityId: VEHICLE, passengers: [] }]]);
    assert.equal(engine.bot.vehicle, null);
    assert.ok(!sent.some((packet) => packet.name === 'steer_vehicle'));
  } finally {
    engine.close();
  }
});

test('1.16.5 accepts and acknowledges a horse position correction without teleporting the player to the vehicle origin', () => {
  const engine = createMineflayerEngine({ version: VERSION });
  try {
    tick(engine, courseJoinPackets(minecraftData(VERSION)));
    tick(engine, mount('horse'));
    const correction = { x: 11.25, y: 64.5, z: 7.25, yaw: 90, pitch: 0 };
    const sent = tick(engine, [['vehicle_move', correction]]);
    assert.equal(sent[0]?.name, 'vehicle_move');
    assert.deepEqual(sent[0]?.params, correction);
    assert.deepEqual(engine.bot.vehicle.position.toArray(), [11.25, 64.5, 7.25]);
    // Rider Y from the JAR was 64.8500000178814 with a vehicle Y of 64.
    assert.deepEqual(engine.bot.entity.position.toArray(), [11.25, 65.3500000178814, 7.25]);
  } finally {
    engine.close();
  }
});

test('1.16.5 riding transmits held movement keys and releases jump on the next tick', () => {
  const engine = createMineflayerEngine({ version: VERSION });
  const steer = (sent) => sent.find((packet) => packet.name === 'steer_vehicle')?.params;
  try {
    tick(engine, courseJoinPackets(minecraftData(VERSION)));
    assert.deepEqual(steer(tick(engine, mount('horse'), { forward: true, left: true, jump: true })), {
      sideways: 0.9800000190734863, forward: 0.9800000190734863, jump: 1,
    });
    assert.deepEqual(steer(tick(engine, [], { back: true })), {
      sideways: 0, forward: -0.9800000190734863, jump: 0,
    });
    assert.deepEqual(steer(tick(engine, [], { sneak: true })), {
      sideways: 0, forward: 0, jump: 2,
    });
  } finally {
    engine.close();
  }
});

test('1.21.11 sends changed riding input before rotation in the same tick', () => {
  const version = '1.21.11';
  const engine = createMineflayerEngine({ version });
  try {
    join(engine, version);
    const sent = tick(engine, mount('minecart', version), { forward: true, jump: true });
    const input = sent.findIndex((packet) => packet.name === 'player_input');
    assert.ok(input >= 0 && input < sent.findIndex((packet) => packet.name === 'look'));
    assert.equal(sent[input].params.inputs.forward, true);
    assert.equal(sent[input].params.inputs.jump, true);
    assert.ok(!sent.some((packet) => packet.name === 'steer_vehicle'));
  } finally {
    engine.close();
  }
});

test('1.21.11 minecart uses passenger and rider attachments from the Java entity types', () => {
  const version = '1.21.11';
  const engine = createMineflayerEngine({ version });
  try {
    join(engine, version);
    tick(engine, mount('minecart', version));
    // The JAR returned seat (8.5, 64.1875, 7.5) and rider attachment (0, 0.6, 0).
    assert.deepEqual(engine.bot.entity.position.toArray(), [8.5, 63.5875, 7.5]);
  } finally {
    engine.close();
  }
});

test('1.16.5 second boat passenger uses the rear seat without taking over vehicle corrections', () => {
  const engine = createMineflayerEngine({ version: VERSION });
  try {
    tick(engine, courseJoinPackets(minecraftData(VERSION)));
    tick(engine, mount('boat', VERSION, [4321, PLAYER]));
    // Captured from Boat.positionRider in the 1.16.5 client JAR.
    assert.deepEqual(engine.bot.entity.position.toArray(), [8.5, 63.55000001192093, 6.899999976158142]);
    const sent = tick(engine, [['vehicle_move', { x: 11, y: 64, z: 7.5, yaw: 0, pitch: 0 }]]);
    assert.ok(!sent.some((packet) => packet.name === 'vehicle_move'));
    assert.equal(engine.bot.vehicle.position.x, 8.5);
  } finally {
    engine.close();
  }
});

test('1.8.9 legacy attach and detach place the rider in the minecart and clear passenger links', () => {
  const version = '1.8.9';
  const engine = createMineflayerEngine({ version });
  const attach = (vehicleId) => ['attach_entity', { entityId: PLAYER, vehicleId, leash: false }];
  try {
    join(engine, version);
    tick(engine, [
      ['spawn_entity', { entityId: VEHICLE, type: 10, x: 272, y: 2048, z: 240, pitch: 0, yaw: 0, objectData: 0 }],
      attach(VEHICLE),
    ]);
    const vehicle = engine.bot.vehicle;
    assert.deepEqual(engine.bot.entity.position.toArray(), [8.5, 63.65, 7.5]);
    assert.deepEqual(vehicle.passengers, [engine.bot.entity]);
    tick(engine, [attach(-1)]);
    assert.equal(engine.bot.vehicle, null);
    assert.deepEqual(vehicle.passengers, []);
    tick(engine, [attach(VEHICLE)]);
    assert.deepEqual(vehicle.passengers, [engine.bot.entity]);
  } finally {
    engine.close();
  }
});

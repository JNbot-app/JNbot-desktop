import { Vec3 } from 'vec3';
import { flatten, rays, swarm } from '../../src/main/src/workers/brain/features';
import { BUILTIN_HEADS, equipItem, hold } from '../../src/main/src/workers/brain/heads';

describe('Brain features', () => {
  it('flatten converts booleans to 0/1, null/undefined to NaN, nested objects to dotted keys, and skips strings', () => {
    const flat = flatten({
      hp: 20,
      sprinting: true,
      sneaking: false,
      missing: undefined,
      empty: null,
      label: 'ignored' as any,
      nested: { a: 3, b: false },
    });

    expect(flat).toEqual({
      hp: 20,
      sprinting: 1,
      sneaking: 0,
      missing: Number.NaN,
      empty: Number.NaN,
      'nested.a': 3,
      'nested.b': 0,
    });
    expect('label' in flat).toBe(false);
  });

  it('swarm buckets hostile entities by ring and wrapped sector angle', () => {
    const obs: any = {
      entities: [
        { hostile: false, dist: 1, angle: 0, dy: 0, approach: 0 }, // filtered out
        { hostile: true, dist: 2, angle: -0.05, dy: 0.5, approach: 1 }, // ring 0, sector 0 (wraps near 0)
        { hostile: true, dist: 6, angle: Math.PI / 2, dy: 0, approach: 0 }, // ring 1, sector 2 (right)
        { hostile: true, dist: 12, angle: 0, dy: 0, approach: 0 }, // beyond outer ring, counted in total
      ],
    };

    const res = swarm(obs, { sectors: 8, rings: [3, 8] });
    expect(res.count).toBe(3);
    expect(res.nearestDist).toBe(2);
    expect(res.r0s0).toBe(1);
    expect(res.r1s2).toBe(1);
  });

  it('rays detects wall, drop-off, and lava hazard distances along facing direction', () => {
    // Facing yaw=0 => dx=0, dz=-1 (negative z)
    const obs: any = {
      self: { x: 0.5, z: 0.5, yaw: 0 },
      block: (bx: number, by: number, bz: number) => {
        const iz = Math.floor(bz);
        const ix = Math.floor(bx);
        // Solid floor everywhere except at iz = -1 (2-block drop)
        if (by === -1 || by === -2) {
          if (ix === 0 && iz === -1) return { name: 'air', solid: false };
          return { name: 'stone', solid: true };
        }
        // Lava hazard at feet at iz = -2, wall at iz = -3
        if (by === 0 && ix === 0 && iz === -2) return { name: 'lava', solid: false };
        if (by === 0 && ix === 0 && iz === -3) return { name: 'stone', solid: true };
        return { name: 'air', solid: false };
      },
    };

    const out = rays(obs, { count: 4, length: 4 }) as Record<string, any>;
    // Ray 0 looks along -z: drop before lava before wall
    expect(out['0'].drop).toBeLessThan(out['0'].hazard);
    expect(out['0'].hazard).toBeLessThan(out['0'].wall);
    expect(out['0'].wall).toBeLessThan(4);
    // Ray 2 looks along +z (clear)
    expect(out['2']).toEqual({ wall: 4, drop: 4, hazard: 4 });
  });
});

describe('Brain heads', () => {
  it('hold enforces SWITCH_MARGIN hysteresis and refuses to switch while using an item', () => {
    const head = hold({ sword: /sword/, bow: /bow/, food: /bread/ });
    const choose = head.choose!;

    // Mid-use: never switch even if another category has probability 1.0
    expect(
      choose([0, 0, 1, 0], { self: { usingItem: true, held: 'diamond_sword' } } as any),
    ).toBe(0);

    // Currently holding sword (category 1); bow (category 2) is only 0.2 ahead (< 0.3 margin) -> stay (0)
    expect(
      choose([0, 0.4, 0.6, 0], { self: { usingItem: false, held: 'diamond_sword' } } as any),
    ).toBe(0);

    // Bow is 0.4 ahead (>= 0.3 margin) -> switch to category 2
    expect(
      choose([0, 0.2, 0.6, 0.2], { self: { usingItem: false, held: 'diamond_sword' } } as any),
    ).toBe(2);

    // Already holding best category -> 0 (keep)
    expect(
      choose([0, 0.8, 0.1, 0.1], { self: { usingItem: false, held: 'diamond_sword' } } as any),
    ).toBe(0);
  });

  it('equipItem uses setQuickBarSlot for hotbar items and bot.equip for main inventory items', () => {
    const hotbarItem = { name: 'diamond_sword', slot: 38 };
    const invItem = { name: 'cooked_beef', slot: 12 };
    const bot: any = {
      inventory: {
        hotbarStart: 36,
        items: () => [hotbarItem, invItem],
      },
      setQuickBarSlot: jest.fn(),
      equip: jest.fn(async () => {}),
    };

    equipItem(bot, (n) => n === 'diamond_sword');
    expect(bot.setQuickBarSlot).toHaveBeenCalledWith(2);
    expect(bot.equip).not.toHaveBeenCalled();

    equipItem(bot, (n) => n === 'cooked_beef');
    expect(bot.equip).toHaveBeenCalledWith(invItem, 'hand');
  });

  it('attack head enforces cooldown and skips unattackable or out-of-reach entities', () => {
    jest.useFakeTimers();
    jest.setSystemTime(1000);
    try {
      const zombie = { id: 1, name: 'zombie', position: new Vec3(0, 0, 2) };
      const arrow = { id: 2, name: 'arrow', position: new Vec3(0, 0, 1) };
      const farZombie = { id: 3, name: 'zombie', position: new Vec3(0, 0, 10) };

      const bot: any = {
        entity: { position: new Vec3(0, 0, 0), height: 1.8 },
        entities: { 1: zombie, 2: arrow, 3: farZombie },
        entityAtCursor: () => null,
        attack: jest.fn(),
      };

      // Unattackable entity (arrow) is skipped
      BUILTIN_HEADS.attack.apply(bot, 1, { target: { kind: 'entity', id: 2 } } as any);
      expect(bot.attack).not.toHaveBeenCalled();

      // Out-of-reach entity (> 3.5) is skipped
      BUILTIN_HEADS.attack.apply(bot, 1, { target: { kind: 'entity', id: 3 } } as any);
      expect(bot.attack).not.toHaveBeenCalled();

      // Valid target attacked once, then blocked by 600ms cooldown
      BUILTIN_HEADS.attack.apply(bot, 1, { target: { kind: 'entity', id: 1 } } as any);
      BUILTIN_HEADS.attack.apply(bot, 1, { target: { kind: 'entity', id: 1 } } as any);
      expect(bot.attack).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(650);
      BUILTIN_HEADS.attack.apply(bot, 1, { target: { kind: 'entity', id: 1 } } as any);
      expect(bot.attack).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

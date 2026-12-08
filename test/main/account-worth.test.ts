import calcAccountWorth from '../../src/common/accountWorth';

const jndata = {
  prison: {
    gkits: { miner: 10, warrior: 25 },
    ranks: { vip: { price: 100 } },
  },
  skyblock: { gkits: { farmer: 5 } },
} as any;

describe('calcAccountWorth', () => {
  it('adds gkit and rank prices per gamemode, ignoring case', () => {
    expect(
      calcAccountWorth({ Prison: ['miner', 'warrior'], skyblock: ['farmer'] }, { PRISON: 'VIP' }, jndata),
    ).toBe(140);
  });

  it('counts unknown gamemodes, kits and ranks as worthless', () => {
    expect(
      calcAccountWorth({ prison: ['unknown'], factions: ['miner'] }, { skyblock: 'vip', prison: '' }, jndata),
    ).toBe(0);
    expect(calcAccountWorth(undefined, undefined, jndata)).toBe(0);
  });
});

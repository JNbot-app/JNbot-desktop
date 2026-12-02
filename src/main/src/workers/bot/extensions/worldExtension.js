/**
 * World helpers for plugins: find groups of touching blocks (trees, ore
 * veins, crop fields, builds), walk somewhere, and mine a block like a player
 * does (walk into reach, best tool, pick up the drops). They return false
 * instead of throwing when something is in the way, so BotMachine tasks can
 * simply try the next target.
 */
const { Vec3 } = require('vec3');
const { goals } = require('mineflayer-pathfinder');

const REACH = 4.5;
const EYE_HEIGHT = 1.62;

const toVec = (target) => {
  const pos = target?.position ?? target;
  return pos instanceof Vec3 ? pos : new Vec3(pos.x, pos.y, pos.z);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function worldExtension(bot) {
  /** a block filter for findBlocks from names ('oak_log', '*_log'), ids or a function */
  const matcher = (matching) => {
    if (typeof matching === 'function') return matching;
    const list = Array.isArray(matching) ? matching : [matching];
    const ids = new Set();
    for (const entry of list) {
      if (typeof entry === 'number') ids.add(entry);
      else if (entry.includes('*')) {
        const pattern = new RegExp(`^${entry.replace(/^minecraft:/, '').split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
        for (const block of bot.registry.blocksArray) if (pattern.test(block.name)) ids.add(block.id);
      } else {
        const block = bot.registry.blocksByName[entry.replace(/^minecraft:/, '')];
        if (block) ids.add(block.id);
      }
    }
    return [...ids];
  };

  /** walk with the pathfinder until within range of the target; false when it can't get there */
  async function goto(target, { range = 1, timeoutMs = 30_000, goal } = {}) {
    const pos = toVec(target);
    const pathGoal = goal ?? new goals.GoalNear(pos.x, pos.y, pos.z, range);
    let timer;
    try {
      await Promise.race([
        bot.pathfinder.goto(pathGoal),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
        }),
      ]);
      return true;
    } catch {
      bot.pathfinder.stop();
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** the inventory item that breaks this block fastest (and drops it), null for the empty hand */
  function bestTool(block) {
    const effects = bot.entity.effects ?? {};
    const time = (item) => block.digTime(item?.type ?? null, false, false, false, item?.enchants ?? [], effects);
    let best = null;
    let bestScore = [block.canHarvest(null), -time(null)];
    for (const item of bot.inventory.items()) {
      const score = [block.canHarvest(item.type), -time(item)];
      if (score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) {
        best = item;
        bestScore = score;
      }
    }
    return best;
  }

  /** item drops near a position */
  const dropsNear = (pos, radius) =>
    Object.values(bot.entities).filter(
      (entity) => (entity.name === 'item' || entity.displayName === 'Item') && entity.position.distanceTo(pos) <= radius,
    );

  /**
   * Break a block (or the block at a position) like a player: walk until it is
   * in reach and visible, hold the best tool, dig, and pick up what dropped.
   * Resolves to false when there is nothing to break or it couldn't.
   */
  async function mine(target, { collect = true, equipTool = true, timeoutMs = 30_000 } = {}) {
    const pos = toVec(target).floored();
    let block = bot.blockAt(pos);
    if (!block || block.name.endsWith('air') || !block.diggable) return false;
    const eyes = () => bot.entity.position.offset(0, EYE_HEIGHT, 0);
    if (eyes().distanceTo(pos.offset(0.5, 0.5, 0.5)) > REACH || !bot.canSeeBlock?.(block)) {
      if (!(await goto(pos, { timeoutMs, goal: new goals.GoalLookAtBlock(pos, bot.world, { reach: REACH }) }))) return false;
      block = bot.blockAt(pos);
      if (!block || block.name.endsWith('air')) return false;
    }
    if (equipTool) {
      const tool = bestTool(block);
      if (tool && bot.heldItem?.type !== tool.type) await bot.equip(tool, 'hand').catch(() => undefined);
    }
    if (!bot.canDigBlock(block)) return false;
    try {
      await bot.dig(block, true);
    } catch {
      return false;
    }
    if (collect) {
      await sleep(250); // the drop spawns a moment later
      for (const drop of dropsNear(pos.offset(0.5, 0.5, 0.5), 4)) {
        if (!bot.entities[drop.id]) continue;
        await goto(drop.position, { range: 0.5, timeoutMs: 5_000 });
      }
    }
    return true;
  }

  /**
   * Loaded blocks that match, as groups of blocks that touch each other (also
   * diagonally): a tree, an ore vein, a field. Nearest group first; each
   * group's blocks are sorted bottom to top, then by distance.
   */
  function findBlockGroups({ matching, maxDistance = 32, count = 10, maxBlocks = 4096 } = {}) {
    const positions = bot.findBlocks({ matching: matcher(matching), maxDistance, count: maxBlocks });
    const seen = new Set();
    const keyOf = (p) => `${p.x},${p.y},${p.z}`;
    const at = new Map(positions.map((p) => [keyOf(p), p]));
    const me = bot.entity.position;
    const groups = [];
    for (const start of positions) {
      if (seen.has(keyOf(start))) continue;
      const blocks = [];
      const queue = [start];
      seen.add(keyOf(start));
      while (queue.length) {
        const p = queue.pop();
        blocks.push(p);
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (let dz = -1; dz <= 1; dz++) {
              const next = at.get(`${p.x + dx},${p.y + dy},${p.z + dz}`);
              if (next && !seen.has(keyOf(next))) {
                seen.add(keyOf(next));
                queue.push(next);
              }
            }
      }
      blocks.sort((a, b) => a.y - b.y || a.distanceTo(me) - b.distanceTo(me));
      groups.push({
        blocks,
        base: blocks[0],
        size: blocks.length,
        distance: Math.min(...blocks.map((p) => p.distanceTo(me))),
      });
    }
    return groups.sort((a, b) => a.distance - b.distance).slice(0, count);
  }

  bot.goto = goto;
  bot.mine = mine;
  bot.bestTool = bestTool;
  bot.findBlockGroups = findBlockGroups;
}

module.exports = worldExtension;

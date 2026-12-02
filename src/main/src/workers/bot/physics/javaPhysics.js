// Adapted from prismarine-physics under the MIT license. See LICENSE-prismarine-physics.txt.
// Follows the vanilla Java client (LocalPlayer.aiStep, LivingEntity.travel, Entity.move) per version, in the same float/double math.
const Vec3 = require('vec3').Vec3
const { box, offset, expandTowards, createBlockCollision, findSupportingBlock, intersectsBlocks, scanShapes } = require('./blockCollision')
const createPlayerMovement = require('./playerMovement')
const createVehicleMovement = require('./vehicleMovement')

const float = Math.fround
const F_0_04 = float(0.04)
const F_0_2 = float(0.2)
const F_0_15 = float(0.15)
const F_0_6 = float(0.6)
const F_0_8 = float(0.8)
const F_0_9 = float(0.9)
const F_0_96 = float(0.96)
const F_0_98 = float(0.98)
const F_0_99 = float(0.99)
const F_EIGHT_NINTHS = float(0.8888889)
const ON_POS_LEGACY = float(0.2)
const ON_POS_MOVEMENT = float(0.500001)
const HORIZONTAL_COLLISION = float(1e-5)
const F_1E_5 = float(1e-5)
const MINOR_COLLISION_ANGLE = float(0.13962634) // 8 degrees
const DEPTH_STRIDER_INERTIA = float(0.54600006)
const FLUID_JUMP_THRESHOLD = 0.4
const HORIZONTAL = [[0, -1], [1, 0], [0, 1], [-1, 0]] // Direction.Plane.HORIZONTAL: north, east, south, west
const LEGACY_FLOW = [[0, -1], [1, 0], [0, 1], [-1, 0]]

/**
 * Block lookups for one tick. A world with `getBlockStateId(x, y, z)` skips building a Block per lookup:
 * each state is described once. Results are memoised until the next tick, which queries the same few blocks many times.
 */
function createBlockAccess (registry) {
  let Block
  const states = []
  // Open-addressing memo, emptied each tick by bumping the generation (cheaper than a Map)
  const SIZE = 4096
  const keys = new Int32Array(SIZE)
  const generations = new Uint32Array(SIZE)
  const values = new Array(SIZE).fill(null)
  let generation = 0
  let used = 0
  const point = new Vec3(0, 0, 0)
  let source = null

  function lookup (x, y, z) {
    if (!source.getBlockStateId) {
      point.set(x, y, z)
      return source.getBlock(point) ?? null
    }
    const id = source.getBlockStateId(x, y, z)
    if (id == null) return null
    let block = states[id]
    if (block === undefined) {
      Block ??= require('prismarine-block')(registry)
      block = states[id] = Block.fromStateId(id, 0)
    }
    return block
  }

  return {
    begin (world) {
      source = world
      used = 0
      if (++generation === 0xffffffff) {
        generations.fill(0)
        generation = 1
      }
    },
    at (x, y, z) {
      // A tick only looks around the player, so 10 bits per axis can't collide.
      const key = ((x & 1023) << 20) | ((y & 1023) << 10) | (z & 1023)
      let slot = (key ^ (key >>> 12)) & (SIZE - 1)
      while (generations[slot] === generation) {
        if (keys[slot] === key) return values[slot]
        slot = (slot + 1) & (SIZE - 1)
      }
      const block = lookup(x, y, z)
      if (++used > SIZE / 2) return block // keep probing short; a tick never gets near this
      generations[slot] = generation
      keys[slot] = key
      values[slot] = block
      return block
    }
  }
}

function createJavaPhysics (mcData, world) {
  const version = mcData.version
  const horizontalNegligibleVelocity = version['>=']('1.21.5')
  const crouchingPose = version['>=']('1.14')
  const velocityBlocksOnCollision = version['<']('1.15')
  const modernFluidCheck = version['>=']('1.13')
  const fluidDepthTravel = version['>=']('1.16')
  const soulSpeedUsesBlockBelow = version['>=']('1.16.2')
  const soulSpeedUsesAttribute = version['>=']('1.21')
  const waterEfficiencyAttribute = version['>=']('1.21')
  const insideBlocksAfterTravel = version['>=']('1.21.2')
  const insideBlocksEpsilon = version['>=']('1.17') ? 1e-7 : 0.001
  const supportingBlock = version['>=']('1.20')
  const legacyCollision = version['<']('1.14')
  const bedsBounce = version['>=']('1.12')
  const climbableTrapdoorFeature = version['>=']('1.9')
  // Java 26.2 (protocol 776) added friction, air drag and bounce attributes.
  const collisionResponseAttributes = version.version >= 776
  const has26_3CollisionResponse = version.version >= 777
  const sprintRules = version['>=']('1.21.5') ? 'modern' : modernFluidCheck ? 'classic' : 'legacy'
  const minorCollisions = version['>=']('1.18')
  const slowedStopsSprint = version['>=']('1.21.4') && version['<']('1.21.5')
  const flyingSprintsInShallowWater = version['>=']('1.21.9')
  // Entity.updateFluidOnEyes looks 0.11111111F below the eyes until 1.20.5
  const eyeFluidOffset = version['>=']('1.20.5') ? 0 : float(0.11111111)
  const collision = createBlockCollision(version)
  const blocks = createBlockAccess(mcData)
  const at = blocks.at
  const blocksByName = mcData.blocksByName
  const idOf = (...names) => names.map((name) => blocksByName[name]?.id).find((id) => id !== undefined) ?? -1
  const idsWhere = (test) => new Set(Object.values(blocksByName).filter(test).map((block) => block.id))

  const blockSlipperiness = {}
  const slimeBlockId = idOf('slime_block', 'slime')
  blockSlipperiness[slimeBlockId] = F_0_8
  for (const name of ['ice', 'packed_ice', 'frosted_ice']) if (blocksByName[name]) blockSlipperiness[blocksByName[name].id] = F_0_98
  if (blocksByName.blue_ice) blockSlipperiness[blocksByName.blue_ice.id] = float(0.989)

  const soulsandId = idOf('soul_sand')
  const soulSoilId = idOf('soul_soil')
  const honeyblockId = idOf('honey_block') // 1.15+
  const bedIds = idsWhere(({ name }) => (name === 'bed' || name.endsWith('_bed')) && name !== 'straw_bed')
  const blockRestitution = new Map()
  if (collisionResponseAttributes) {
    blockRestitution.set(slimeBlockId, 1)
    for (const id of bedIds) blockRestitution.set(id, 0.75)
    if (has26_3CollisionResponse && blocksByName.shelf_mushroom) blockRestitution.set(blocksByName.shelf_mushroom.id, 0.75)
  }
  const webId = idOf('cobweb', 'web')
  const sweetBerryId = idOf('sweet_berry_bush')
  const powderSnowId = idOf('powder_snow')
  const waterIds = new Set([idOf('water'), idOf('flowing_water')])
  const lavaIds = new Set([idOf('lava'), idOf('flowing_lava')])
  const ladderId = idOf('ladder')
  const scaffoldingId = idOf('scaffolding') // 1.14+
  const climbableIds = idsWhere(({ name }) => /^(?:ladder|vine|scaffolding|(?:weeping|twisting|cave)_vines(?:_plant)?)$/.test(name))
  const trapdoorIds = idsWhere(({ name }) => name === 'trapdoor' || name.endsWith('_trapdoor'))
  const fenceIds = idsWhere(({ name }) => name.endsWith('_fence') || name === 'fence')
  const supportItselfIds = idsWhere(({ name }) => name.endsWith('_wall') || name.endsWith('_fence_gate') || name === 'fence_gate')
  const waterLike = new Set([idOf('seagrass'), idOf('tall_seagrass'), idOf('kelp'), idOf('kelp_plant')])
  const bubblecolumnId = idOf('bubble_column') // 1.13+
  waterLike.add(bubblecolumnId)
  waterLike.delete(-1)

  const physics = {
    gravity: 0.08, // blocks/tick^2 https://minecraft.gamepedia.com/Entity#Motion_of_entities
    airdrag: F_0_98, // actually (1 - drag)
    // Max turn in rad/s. The player moves with the yaw it reports, so a slow turn rate widens the turn radius:
    // at 3 rad/s (~9°/tick) a sprinting bot circles around pathfinder nodes instead of reaching them.
    yawSpeed: 40.0,
    pitchSpeed: 40.0,
    lookEase: 0.5, // share of the remaining turn taken each tick (1 = constant speed), so turns settle like a mouse flick
    playerSpeed: 0.1,
    sprintSpeed: 0.3,
    sneakSpeed: 0.3,
    stepHeight: 0.6, // how much height can the bot step on without jump
    negligeableVelocity: version['<=']('1.8.9') ? 0.005 : 0.003,
    soulsandSpeed: 0.4,
    honeyblockSpeed: 0.4,
    honeyblockJumpSpeed: 0.5,
    ladderMaxSpeed: F_0_15,
    ladderClimbSpeed: 0.2,
    // EntityDimensions are floats: the box is pos ± 0.6F / 2 (0.30000001192...) and 1.8F tall
    playerHalfWidth: F_0_6 / 2,
    playerHeight: float(1.8),
    waterInertia: F_0_8,
    lavaInertia: 0.5,
    liquidAcceleration: 0.02,
    airborneInertia: float(0.91),
    airborneAcceleration: 0.02,
    defaultSlipperiness: F_0_6,
    outOfLiquidImpulse: 0.3,
    autojumpCooldown: 10, // ticks (0.5s)
    // Ticks between two forward taps that start sprinting (vanilla: 7). Off by default so toggling forward
    // never sprints by surprise; a player who never double-taps sprints the same way.
    sprintWindow: 0,
    // Replays of clients whose keys are unknown set this: the sprint control is then the sprint state
    followSprintControl: false,
    slowFalling: 0.125,
    movementSpeedAttribute: mcData.attributesByName.movementSpeed.resource,
    sprintingUUID: '662a6b8d-da3e-4c1c-8813-96ea6097278d' // SPEED_MODIFIER_SPRINTING_UUID is from LivingEntity.java
  }
  const movement = createPlayerMovement(mcData, physics, collisionResponseAttributes)
  // Before 1.13 water and lava pull 0.02 a tick
  const legacyFluidGravity = 0.02

  // Height of the pose the simulated player is in this tick (1.13+ swimming 0.6, 1.14+ crouching 1.5)
  let poseHeight = physics.playerHeight
  const poseHeights = {
    standing: physics.playerHeight,
    crouching: crouchingPose ? 1.5 : physics.playerHeight,
    swimming: modernFluidCheck ? F_0_6 : physics.playerHeight,
    fall_flying: F_0_6,
  }

  function playerBox (pos, height = poseHeight) {
    const w = physics.playerHalfWidth
    return box(pos.x - w, pos.y, pos.z - w, pos.x + w, pos.y + height, pos.z + w)
  }
  const deflate = (b, x, y = x, z = x) => box(b[0] + x, b[1] + y, b[2] + z, b[3] - x, b[4] - y, b[5] - z)
  const typeAt = (x, y, z) => at(x, y, z)?.type
  const typeAtPos = (pos) => typeAt(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z))

  /** Player.updatePlayerPose: the wanted pose, or crouching/swimming when it doesn't fit (crawling). */
  function nextPose (entity) {
    const fits = (pose) => !intersectsBlocks(blocks, deflate(playerBox(entity.pos, poseHeights[pose]), 1e-7))
    if (!modernFluidCheck) return 'standing'
    if (!entity.alwaysFlying && !fits('swimming')) return entity.pose ?? 'standing'
    let wanted = 'standing'
    if (entity.swimming) wanted = 'swimming'
    else if (entity.elytraFlying) wanted = 'fall_flying'
    else if (crouchingPose && entity.control.sneak && !entity.flying) wanted = 'crouching'
    if (entity.alwaysFlying || fits(wanted)) return wanted
    return fits('crouching') ? 'crouching' : 'swimming'
  }

  /** Entity.getOnPos: the supporting block, or the block `depth` below the feet. */
  function onPos (entity, depth) {
    const { pos } = entity
    const support = supportingBlock ? entity.supportingBlock : null
    if (!support) return [Math.floor(pos.x), Math.floor(pos.y - depth), Math.floor(pos.z)]
    const type = typeAt(support.x, support.y, support.z)
    const itself = (depth <= 0.5 && fenceIds.has(type)) || supportItselfIds.has(type)
    return itself ? [support.x, support.y, support.z] : [support.x, Math.floor(pos.y - depth), support.z]
  }

  /** Entity.getBlockPosBelowThatAffectsMyMovement */
  function blockAffectingMovement (entity) {
    const { pos } = entity
    if (legacyCollision) return at(Math.floor(pos.x), Math.floor(pos.y) - 1, Math.floor(pos.z))
    if (!supportingBlock) return at(Math.floor(pos.x), Math.floor(pos.y - 0.5000001), Math.floor(pos.z))
    const [x, y, z] = onPos(entity, ON_POS_MOVEMENT)
    return at(x, y, z)
  }

  /** Entity.checkSupportingBlock (1.20+) */
  function updateSupportingBlock (entity, bounds, moved) {
    if (!entity.onGround) {
      entity.onGroundNoBlocks = false
      entity.supportingBlock = null
      return
    }
    const contact = box(bounds[0], bounds[1] - 1e-6, bounds[2], bounds[3], bounds[1], bounds[5])
    const found = findSupportingBlock(blocks, contact, entity.pos)
    if (!found && !entity.onGroundNoBlocks) {
      const back = findSupportingBlock(blocks, offset(contact, -moved[0], 0, -moved[2]), entity.pos)
      entity.supportingBlock = back && { x: back.x, y: back.y, z: back.z }
    } else {
      entity.supportingBlock = found && { x: found.x, y: found.y, z: found.z }
    }
    entity.onGroundNoBlocks = !found
  }

  physics.adjustPositionHeight = (pos) => {
    blocks.begin(world)
    pos.y += collision.clip(blocks, playerBox(pos, physics.playerHeight), [0, -1, 0])[1]
  }

  function stickInBlock (entity, multiplier) {
    entity.stuckSpeed = multiplier
    entity.isInWeb = true
    entity.fallDistance = 0
  }

  /** Entity.move */
  function moveEntity (entity, dx, dy, dz) {
    const vel = entity.vel
    const pos = entity.pos

    if (entity.stuckSpeed) {
      const [sx, sy, sz] = entity.stuckSpeed
      if (sx * sx + sy * sy + sz * sz > 1e-7) {
        dx *= sx
        dy *= sy
        dz *= sz
        vel.set(0, 0, 0)
      }
      entity.stuckSpeed = null
      entity.isInWeb = false
    }

    if (entity.alwaysFlying) {
      pos.translate(dx, dy, dz)
      entity.onGround = false
      entity.isCollidedHorizontally = false
      entity.minorHorizontalCollision = false
      entity.isCollidedVertically = false
      entity.fallDistance = 0
      return
    }

    const start = playerBox(pos)
    const stepHeight = float(movement.attribute(entity, 'stepHeight', physics.stepHeight))
    let move = [dx, dy, dz]
    if (entity.control.sneak && !entity.flying) {
      move = collision.sneakMovement(blocks, start, move, entity.onGround, stepHeight, entity.fallDistance ?? 0)
    }
    const moved = collision.clip(blocks, start, move, entity.onGround, stepHeight)
    const movedSq = moved[0] * moved[0] + moved[1] * moved[1] + moved[2] * moved[2]
    const moveSq = move[0] * move[0] + move[1] * move[1] + move[2] * move[2]
    const from = pos.clone()
    if (legacyCollision || movedSq > 1e-7 || moveSq - movedSq < 1e-7) pos.translate(moved[0], moved[1], moved[2])

    const collidedX = legacyCollision ? moved[0] !== move[0] : !(Math.abs(moved[0] - move[0]) < HORIZONTAL_COLLISION)
    const collidedZ = legacyCollision ? moved[2] !== move[2] : !(Math.abs(moved[2] - move[2]) < HORIZONTAL_COLLISION)
    entity.isCollidedHorizontally = collidedX || collidedZ
    entity.minorHorizontalCollision = minorCollisions && entity.isCollidedHorizontally && isHorizontalCollisionMinor(entity, moved[0], moved[2])
    entity.isCollidedVertically = moved[1] !== move[1]
    entity.onGround = entity.isCollidedVertically && move[1] < 0
    if (supportingBlock) updateSupportingBlock(entity, playerBox(pos), moved)
    if (entity.onGround || entity.isInWater || entity.flying) {
      entity.fallDistance = 0
    } else if (moved[1] < 0) {
      entity.fallDistance = (entity.fallDistance ?? 0) - moved[1]
    }

    const bounce = collisionResponseAttributes && !entity.control.sneak
      ? movement.attribute(entity, 'bounciness', 0)
      : 0
    if (collidedX) vel.x = bounce ? -vel.x * bounce : 0
    if (collidedZ) vel.z = bounce ? -vel.z * bounce : 0
    if (entity.isCollidedVertically) landOn(entity, moved, bounce)

    if (!insideBlocksAfterTravel) {
      if (entity.onGround) stepOn(entity)
      applyInsideBlocks(entity, [deflate(playerBox(pos), insideBlocksEpsilon)])
    }
    if (!velocityBlocksOnCollision && !entity.flying && !entity.elytraFlying) applyBlockSpeed(entity)
    return from
  }

  /** Block.updateEntityMovementAfterFallOn for the block under the feet (Entity.getOnPosLegacy) */
  function landOn (entity, moved, bounce) {
    const vel = entity.vel
    const [x, y, z] = onPos(entity, ON_POS_LEGACY)
    const type = typeAt(x, y, z)
    if (collisionResponseAttributes) {
      let restitution = bounce
      if (entity.onGround && !entity.control.sneak) restitution = Math.max(bounce, blockRestitution.get(type) ?? 0)
      if (restitution > 0) {
        const gravity = effectiveGravity(entity)
        if (entity.onGround && (-vel.y < gravity || (has26_3CollisionResponse && -vel.y === gravity))) restitution = 0
        const fraction = moved[1] / vel.y
        const drag = movement.airDrag(entity, physics.airdrag)
        vel.y = restitution && Number.isFinite(fraction)
          ? (fraction * gravity - vel.y) * (1 + fraction * (drag - 1)) * restitution
          : 0
      } else {
        vel.y = 0
      }
      return
    }
    const bounces = !entity.control.sneak && (type === slimeBlockId || (bedsBounce && bedIds.has(type)))
    if (!bounces) vel.y = 0
    else if (vel.y < 0) vel.y = type === slimeBlockId ? -vel.y : -vel.y * float(0.66)
  }

  /** Block.stepOn: slime slows a walking player */
  function stepOn (entity) {
    const [x, y, z] = onPos(entity, ON_POS_LEGACY)
    if (typeAt(x, y, z) !== slimeBlockId || entity.control.sneak) return
    const speed = Math.abs(entity.vel.y)
    if (speed < 0.1) {
      const factor = 0.4 + speed * 0.2
      entity.vel.x *= factor
      entity.vel.z *= factor
    }
  }

  /** Entity.getBlockSpeedFactor (soul sand, honey), with 1.16 Soul Speed and the 1.21 movement efficiency attribute */
  function applyBlockSpeed (entity) {
    const vel = entity.vel
    const here = typeAtPos(entity.pos)
    let below
    if (!soulSpeedUsesAttribute && entity.soulSpeed > 0) {
      const soulBlock = soulSpeedUsesBlockBelow
        ? (below = blockAffectingMovement(entity))?.type
        : typeAtPos(entity.pos.offset(0, -0.2, 0))
      if (soulBlock === soulsandId || (soulSpeedUsesBlockBelow && soulBlock === soulSoilId)) return
    }
    if (waterIds.has(here) || here === bubblecolumnId) return
    const type = here === soulsandId || here === honeyblockId
      ? here
      : (below === undefined ? blockAffectingMovement(entity) : below)?.type
    const factor = type === soulsandId ? float(physics.soulsandSpeed) : type === honeyblockId ? float(physics.honeyblockSpeed) : 1
    if (factor === 1) return
    const efficiency = float(movement.attribute(entity, 'movementEfficiency', 0))
    const speed = float(factor + float(efficiency * float(1 - factor))) // Mth.lerp
    vel.x *= speed
    vel.z *= speed
  }

  /**
   * Block.entityInside for every block the player is in. 1.21.2+ runs it after travel for the blocks passed on
   * the way (one swept box per axis step); before that during Entity.move for the final box.
   */
  function applyInsideBlocks (entity, boxes) {
    const vel = entity.vel
    // each block applies once, even when several boxes cover it
    const ranges = boxes.map((b) => b.map(Math.floor))
    const seen = (i, x, y, z) => {
      for (let j = 0; j < i; j++) {
        const r = ranges[j]
        if (x >= r[0] && x <= r[3] && y >= r[1] && y <= r[4] && z >= r[2] && z <= r[5]) return true
      }
      return false
    }
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i]
      for (let y = r[1]; y <= r[4]; y++) {
        for (let z = r[2]; z <= r[5]; z++) {
          for (let x = r[0]; x <= r[3]; x++) {
            if (i > 0 && seen(i, x, y, z)) continue
            const block = at(x, y, z)
            if (!block) continue
            const type = block.type
            if (velocityBlocksOnCollision && (type === soulsandId || type === honeyblockId)) {
              vel.x *= physics.soulsandSpeed
              vel.z *= physics.soulsandSpeed
            } else if (type === webId) {
              stickInBlock(entity, entity.weaving ? [0.5, 0.25, 0.5] : [0.25, float(0.05), 0.25])
            } else if (type === sweetBerryId) {
              stickInBlock(entity, [F_0_8, float(0.75), F_0_8])
            } else if (type === powderSnowId) {
              if (typeAtPos(entity.pos) === powderSnowId) stickInBlock(entity, [F_0_9, 1.5, F_0_9])
            } else if (type === bubblecolumnId) {
              if (entity.flying) continue
              const down = !block.metadata
              const above = at(x, y + 1, z)
              const surface = !above?.shapes?.length && !fluidAt(x, y + 1, z)
              if (down) vel.y = Math.max(surface ? -0.9 : -0.3, vel.y - 0.03)
              else vel.y = Math.min(surface ? 1.8 : 0.7, vel.y + (surface ? 0.1 : 0.06))
              if (!surface) entity.fallDistance = 0
            } else if (type === honeyblockId && insideBlocksAfterTravel) {
              slideDownHoney(entity, x, z, y)
            }
          }
        }
      }
    }
  }

  /** HoneyBlock.entityInside: slide down the side of a honey block */
  function slideDownHoney (entity, x, z, y) {
    const { pos, vel } = entity
    if (entity.onGround || pos.y > y + float(0.9375) - 1e-7) return
    const oldDeltaY = (dy) => dy / F_0_98 + 0.08
    if (oldDeltaY(vel.y) >= -0.08) return
    const reach = float(0.4375) + physics.playerHalfWidth
    if (!(Math.abs(x + 0.5 - pos.x) + 1e-7 > reach || Math.abs(z + 0.5 - pos.z) + 1e-7 > reach)) return
    const newDeltaY = (-0.05 - 0.08) * F_0_98
    if (oldDeltaY(vel.y) < -0.13) {
      const factor = -0.05 / oldDeltaY(vel.y)
      vel.set(vel.x * factor, newDeltaY, vel.z * factor)
    } else {
      vel.y = newDeltaY
    }
    entity.fallDistance = 0
  }

  /** The axis steps of a move, swept and deflated by 1e-5 (Entity.checkInsideBlocks, 1.21.2+) */
  function sweptBoxes (from, to) {
    let current = deflate(playerBox(from), 1e-5)
    const result = [current]
    const delta = [to.x - from.x, to.y - from.y, to.z - from.z]
    const order = Math.abs(delta[0]) < Math.abs(delta[2]) ? [1, 2, 0] : [1, 0, 2]
    for (const axis of order) {
      if (delta[axis] === 0) continue
      const next = offset(current, axis === 0 ? delta[0] : 0, axis === 1 ? delta[1] : 0, axis === 2 ? delta[2] : 0)
      result.push(box(Math.min(current[0], next[0]), Math.min(current[1], next[1]), Math.min(current[2], next[2]),
        Math.max(current[3], next[3]), Math.max(current[4], next[4]), Math.max(current[5], next[5])))
      current = next
    }
    return result
  }

  /** LivingEntity.onClimbable (Player: never while flying) */
  function isOnLadder (entity, pos = entity.pos) {
    if (entity.flying) return false
    const x = Math.floor(pos.x)
    const y = Math.floor(pos.y)
    const z = Math.floor(pos.z)
    const block = at(x, y, z)
    if (!block) return false
    if (climbableIds.has(block.type)) return true

    // Since 1.9 an open trapdoor above a ladder facing the same way is climbable too.
    if (climbableTrapdoorFeature && trapdoorIds.has(block.type)) {
      const below = at(x, y - 1, z)
      if (below?.type !== ladderId) return false
      const properties = block.getProperties()
      return Boolean(properties.open) && properties.facing === below.getProperties().facing
    }
    return false
  }

  function effectiveGravity (entity) {
    const baseGravity = movement.attribute(entity, 'gravity', physics.gravity)
    return entity.vel.y <= 0 && entity.slowFalling > 0
      ? Math.min(baseGravity, physics.gravity * physics.slowFalling)
      : baseGravity
  }

  /** Entity.isFree: no block collision and no fluid in the moved box */
  function isFree (entity, dx, dy, dz) {
    const b = offset(playerBox(entity.pos), dx, dy, dz)
    if (intersectsBlocks(blocks, b)) return false
    for (let x = Math.floor(b[0]); x < Math.ceil(b[3]); x++) {
      for (let y = Math.floor(b[1]); y < Math.ceil(b[4]); y++) {
        for (let z = Math.floor(b[2]); z < Math.ceil(b[5]); z++) {
          if (fluidAt(x, y, z)) return false
        }
      }
    }
    return true
  }

  /** LivingEntity.getFluidFallingAdjustedMovement (1.16+) */
  function fluidFalling (entity, gravity, falling) {
    const vel = entity.vel
    if (gravity === 0 || entity.sprinting) return
    const sink = gravity / 16
    vel.y = falling && Math.abs(vel.y - 0.005) >= 0.003 && Math.abs(vel.y - sink) < 0.003 ? -0.003 : vel.y - sink
  }

  function travelInFluid (entity, strafe, forward) {
    const vel = entity.vel
    const pos = entity.pos
    const startY = pos.y
    const falling = vel.y <= 0
    const gravity = effectiveGravity(entity)

    // 1.13+ Player.travel: swimming steers the vertical speed towards the look direction
    if (entity.swimming) {
      const lookY = movement.lookVector(entity).y
      const fluidAbove = fluidAt(Math.floor(pos.x), Math.floor(pos.y + 1 - 0.1), Math.floor(pos.z))
      if (lookY <= 0 || entity.control.jump || fluidAbove) vel.y += (lookY - vel.y) * (lookY < -0.2 ? 0.085 : 0.06)
    }

    if (entity.isInWater) {
      let inertia = modernFluidCheck && entity.sprinting ? F_0_9 : F_0_8
      let acceleration = float(physics.liquidAcceleration)
      let efficiency = waterEfficiencyAttribute
        ? float(movement.attribute(entity, 'waterMovementEfficiency', 0))
        : float(Math.min(entity.depthStrider ?? 0, 3))
      if (!entity.onGround) efficiency = float(efficiency * 0.5)
      if (efficiency > 0) {
        // 1.21+: (a - b) * h; before: (a - b) * h / 3.0F
        const share = (difference) => waterEfficiencyAttribute ? float(difference * efficiency) : float(float(difference * efficiency) / 3)
        inertia = float(inertia + share(float(DEPTH_STRIDER_INERTIA - inertia)))
        acceleration = float(acceleration + share(float(movement.movementSpeed(entity) - acceleration)))
      }
      if (entity.dolphinsGrace > 0) inertia = F_0_96

      movement.accelerate(entity, strafe, forward, acceleration)
      moveEntity(entity, vel.x, vel.y, vel.z)
      if (crouchingPose && entity.isCollidedHorizontally && isOnLadder(entity)) vel.y = physics.ladderClimbSpeed
      vel.x *= inertia
      vel.y *= F_0_8
      vel.z *= inertia
      if (fluidDepthTravel) fluidFalling(entity, gravity, falling)
      else if (!(modernFluidCheck && entity.sprinting)) vel.y -= modernFluidCheck ? gravity / 16 : legacyFluidGravity
    } else {
      movement.accelerate(entity, strafe, forward, physics.liquidAcceleration)
      moveEntity(entity, vel.x, vel.y, vel.z)
      if (fluidDepthTravel && entity.lavaHeight <= FLUID_JUMP_THRESHOLD) {
        vel.x *= 0.5
        vel.y *= F_0_8
        vel.z *= 0.5
        fluidFalling(entity, gravity, falling)
      } else {
        vel.scale(0.5)
      }
      if (gravity !== 0) vel.y -= modernFluidCheck ? gravity / 4 : legacyFluidGravity
    }

    if (entity.isCollidedHorizontally && isFree(entity, vel.x, vel.y + F_0_6 - pos.y + startY, vel.z)) {
      vel.y = physics.outOfLiquidImpulse // jump out of liquid
    }
  }

  /** LivingEntity.updateFallFlyingMovement */
  function travelFallFlying (entity) {
    const vel = entity.vel
    const look = movement.lookVector(entity)
    const pitch = movement.trig.radians(movement.pitchDegrees(entity))
    const lookHorizontal = Math.sqrt(look.x * look.x + look.z * look.z)
    const speed = Math.sqrt(vel.x * vel.x + vel.z * vel.z)
    const cosSquared = Math.cos(pitch) ** 2
    vel.y += effectiveGravity(entity) * (-1 + cosSquared * 0.75)
    if (vel.y < 0 && lookHorizontal > 0) {
      const lift = vel.y * -0.1 * cosSquared
      vel.x += look.x * lift / lookHorizontal
      vel.y += lift
      vel.z += look.z * lift / lookHorizontal
    }
    if (pitch < 0 && lookHorizontal > 0) {
      const climb = speed * -movement.trig.sin(movement.pitchDegrees(entity)) * 0.04
      vel.x += -look.x * climb / lookHorizontal
      vel.y += climb * 3.2
      vel.z += -look.z * climb / lookHorizontal
    }
    if (lookHorizontal > 0) {
      vel.x += (look.x / lookHorizontal * speed - vel.x) * 0.1
      vel.z += (look.z / lookHorizontal * speed - vel.z) * 0.1
    }
    vel.x *= F_0_99
    vel.y *= F_0_98
    vel.z *= F_0_99
    moveEntity(entity, vel.x, vel.y, vel.z)
    if (entity.onGround) entity.elytraFlying = false
  }

  /** LivingEntity.travelInAir */
  function travelInAir (entity, strafe, forward) {
    const vel = entity.vel
    const blockUnder = entity.onGround ? blockAffectingMovement(entity) : null
    const slipperiness = blockSlipperiness[blockUnder?.type] ?? physics.defaultSlipperiness
    const { acceleration, horizontalDrag, verticalDrag } = movement.travelParameters(entity, slipperiness)

    movement.accelerate(entity, strafe, forward, acceleration)
    if (isOnLadder(entity)) {
      entity.fallDistance = 0
      vel.x = Math.min(Math.max(vel.x, -F_0_15), F_0_15)
      vel.z = Math.min(Math.max(vel.z, -F_0_15), F_0_15)
      vel.y = Math.max(vel.y, -F_0_15)
      if (vel.y < 0 && entity.control.sneak && typeAtPos(entity.pos) !== scaffoldingId) vel.y = 0
    }
    moveEntity(entity, vel.x, vel.y, vel.z)
    if ((entity.isCollidedHorizontally || (crouchingPose && entity.control.jump)) && isOnLadder(entity)) {
      vel.y = physics.ladderClimbSpeed // climb ladder
    }

    if (entity.levitation > 0) vel.y += (0.05 * entity.levitation - vel.y) * 0.2
    else vel.y -= effectiveGravity(entity)
    vel.y *= verticalDrag
    vel.x *= horizontalDrag
    vel.z *= horizontalDrag
  }

  /** LivingEntity.travel */
  function travel (entity, strafe, forward) {
    if (!entity.flying && (entity.isInWater || entity.isInLava)) return travelInFluid(entity, strafe, forward)
    if (entity.elytraFlying) {
      if (!isOnLadder(entity)) return travelFallFlying(entity)
      entity.elytraFlying = false
    }
    travelInAir(entity, strafe, forward)
  }

  /** The fluid in a block: water (also waterlogged and water plants) or lava, with its amount (8 is full) */
  function fluidAt (x, y, z) {
    const block = at(x, y, z)
    if (!block) return null
    const type = block.type
    const water = waterIds.has(type)
    if (water || lavaIds.has(type)) {
      const level = block.metadata
      return { lava: !water, amount: level === 0 || level >= 8 ? 8 : 8 - level, falling: level >= 8 }
    }
    if (waterLike.has(type) || block.isWaterlogged) return { lava: false, amount: 8, falling: false }
    return null
  }

  const ownHeight = (fluid) => float(fluid.amount / 9)
  const sameFluid = (a, b) => b && a.lava === b.lava

  /** FlowingFluid.getFlow (1.13+) */
  function getFlow (x, y, z, fluid) {
    let fx = 0
    let fz = 0
    const own = ownHeight(fluid)
    for (const [dx, dz] of HORIZONTAL) {
      const neighbour = fluidAt(x + dx, y, z + dz)
      if (neighbour && !sameFluid(fluid, neighbour)) continue
      let height = neighbour ? ownHeight(neighbour) : 0
      let difference = 0
      if (height === 0) {
        if (!at(x + dx, y, z + dz)?.shapes?.length) {
          const below = fluidAt(x + dx, y - 1, z + dz)
          if (!below || sameFluid(fluid, below)) {
            height = below ? ownHeight(below) : 0
            if (height > 0) difference = float(own - float(height - F_EIGHT_NINTHS))
          }
        }
      } else if (height > 0) {
        difference = float(own - height)
      }
      if (difference !== 0) {
        fx += float(dx * difference)
        fz += float(dz * difference)
      }
    }
    let flow = new Vec3(fx, 0, fz)
    if (fluid.falling) {
      for (const [dx, dz] of HORIZONTAL) {
        if (isSolidFace(x + dx, y, z + dz, fluid) || isSolidFace(x + dx, y + 1, z + dz, fluid)) {
          flow = normalize(flow).translate(0, -6, 0)
          break
        }
      }
    }
    return normalize(flow)
  }

  function isSolidFace (x, y, z, fluid) {
    if (sameFluid(fluid, fluidAt(x, y, z))) return false
    const block = at(x, y, z)
    if (!block || blockSlipperiness[block.type] === F_0_98) return false // ice isn't sturdy
    const [shape] = block.shapes ?? []
    return block.shapes?.length === 1 && shape[0] === 0 && shape[1] === 0 && shape[2] === 0 && shape[3] === 1 && shape[4] === 1 && shape[5] === 1
  }

  /** Vec3.normalize */
  function normalize (v) {
    const length = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
    return length < 1e-5 ? v.set(0, 0, 0) : v.set(v.x / length, v.y / length, v.z / length)
  }

  /** Entity.updateFluidHeightAndDoFluidPushing (1.16+): returns the fluid depth, or -1 when not touching it */
  function pushByFluid (entity, bounds, lava, strength) {
    let depth = 0
    let touching = false
    const push = new Vec3(0, 0, 0)
    let count = 0
    const pushed = !entity.flying
    for (let x = Math.floor(bounds[0]); x < Math.ceil(bounds[3]); x++) {
      for (let y = Math.floor(bounds[1]); y < Math.ceil(bounds[4]); y++) {
        for (let z = Math.floor(bounds[2]); z < Math.ceil(bounds[5]); z++) {
          const fluid = fluidAt(x, y, z)
          if (!fluid || fluid.lava !== lava) continue
          const surface = float(y + (sameFluid(fluid, fluidAt(x, y + 1, z)) ? 1 : ownHeight(fluid)))
          if (surface < bounds[1]) continue
          touching = true
          depth = Math.max(surface - bounds[1], depth)
          if (!pushed) continue
          const flow = getFlow(x, y, z, fluid)
          if (depth < 0.4) flow.scale(depth)
          push.add(flow)
          count++
        }
      }
    }
    if (push.norm() > 0) {
      push.scale(1 / count).scale(strength)
      const vel = entity.vel
      if (Math.abs(vel.x) < 0.003 && Math.abs(vel.z) < 0.003 && push.norm() < 0.0045000000000000005) {
        normalize(push).scale(0.0045000000000000005)
      }
      vel.add(push)
    }
    return touching ? depth : -1
  }

  /** Water check before 1.16: the deepest water surface in the box, pushing along the summed flow */
  function legacyWater (entity, bounds) {
    let depth = -1
    let current = null
    const maxX = modernFluidCheck ? Math.ceil(bounds[3]) - 1 : Math.floor(bounds[3])
    const maxY = modernFluidCheck ? Math.ceil(bounds[4]) - 1 : Math.floor(bounds[4])
    const maxZ = modernFluidCheck ? Math.ceil(bounds[5]) - 1 : Math.floor(bounds[5])
    for (let y = Math.floor(bounds[1]); y <= maxY; y++) {
      for (let z = Math.floor(bounds[2]); z <= maxZ; z++) {
        for (let x = Math.floor(bounds[0]); x <= maxX; x++) {
          const fluid = fluidAt(x, y, z)
          if (!fluid || fluid.lava) continue
          let surface
          if (modernFluidCheck) {
            surface = float(y + (sameFluid(fluid, fluidAt(x, y + 1, z)) ? 1 : ownHeight(fluid)))
            if (surface < bounds[1]) continue
          } else {
            surface = y + 1 - (renderedDepth(at(x, y, z)) + 1) / 9
            if (surface > Math.ceil(bounds[4])) continue
          }
          depth = Math.max(depth, surface - bounds[1], 0)
          current ??= new Vec3(0, 0, 0)
          current.add(modernFluidCheck ? getFlow(x, y, z, fluid) : legacyFlow(x, y, z))
        }
      }
    }
    if (current && !entity.flying) {
      const length = current.norm()
      if (length > 0) entity.vel.add(current.scale(0.014 / length))
    }
    return depth
  }

  function renderedDepth (block) {
    if (!block) return -1
    if (waterLike.has(block.type) || block.isWaterlogged) return 0
    if (!waterIds.has(block.type)) return -1
    return block.metadata >= 8 ? 0 : block.metadata
  }

  /** BlockLiquid.getFlowVector (before 1.13) */
  function legacyFlow (x, y, z) {
    const level = renderedDepth(at(x, y, z))
    const flow = new Vec3(0, 0, 0)
    for (const [dx, dz] of LEGACY_FLOW) {
      const neighbour = at(x + dx, y, z + dz)
      let neighbourLevel = renderedDepth(neighbour)
      if (neighbourLevel < 0) {
        if (!neighbour?.shapes?.length) {
          neighbourLevel = renderedDepth(at(x + dx, y - 1, z + dz))
          if (neighbourLevel >= 0) {
            const f = neighbourLevel - (level - 8)
            flow.translate(dx * f, 0, dz * f)
          }
        }
      } else {
        const f = neighbourLevel - level
        flow.translate(dx * f, 0, dz * f)
      }
    }
    if (at(x, y, z).metadata >= 8) {
      for (const [dx, dz] of LEGACY_FLOW) {
        if (at(x + dx, y, z + dz)?.shapes?.length || at(x + dx, y + 1, z + dz)?.shapes?.length) {
          normalize(flow).translate(0, -6, 0)
          break
        }
      }
    }
    return normalize(flow)
  }

  /** Entity.updateInWaterStateAndDoFluidPushing */
  function updateFluids (entity) {
    const pos = entity.pos
    if (fluidDepthTravel) {
      const bounds = deflate(playerBox(pos), 0.001)
      const water = pushByFluid(entity, bounds, false, 0.014)
      const lava = pushByFluid(entity, bounds, true, entity.fastLava ? 0.007 : 0.0023333333333333335)
      entity.isInWater = water >= 0
      entity.isInLava = lava >= 0
      entity.waterHeight = Math.max(water, 0)
      entity.lavaHeight = Math.max(lava, 0)
    } else {
      const water = legacyWater(entity, deflate(playerBox(pos), 0.001, modernFluidCheck ? 0.001 : 0.401, 0.001))
      entity.isInWater = water >= 0
      entity.waterHeight = Math.max(water, 0)
      entity.isInLava = false
      const lavaBox = deflate(playerBox(pos), 0.1, 0.4, 0.1)
      for (let y = Math.floor(lavaBox[1]); y <= Math.floor(lavaBox[4]) && !entity.isInLava; y++) {
        for (let z = Math.floor(lavaBox[2]); z <= Math.floor(lavaBox[5]) && !entity.isInLava; z++) {
          for (let x = Math.floor(lavaBox[0]); x <= Math.floor(lavaBox[3]); x++) {
            if (lavaIds.has(typeAt(x, y, z))) { entity.isInLava = true; break }
          }
        }
      }
      entity.lavaHeight = 0
    }
    if (entity.isInWater) entity.fallDistance = 0
  }

  /** Entity.updateFluidOnEyes and updateSwimming (1.13+), which run before this tick's input: they see last tick's sprint */
  function updateSwimming (entity) {
    if (!modernFluidCheck) return
    const pos = entity.pos
    const eyeY = pos.y + float({ crouching: 1.27, swimming: 0.4, fall_flying: 0.4 }[entity.pose] ?? 1.62) - eyeFluidOffset
    const ex = Math.floor(pos.x)
    const ey = Math.floor(eyeY)
    const ez = Math.floor(pos.z)
    const eyeFluid = fluidAt(ex, ey, ez)
    const eyeHeight = eyeFluid && !eyeFluid.lava && float(ey + (sameFluid(eyeFluid, fluidAt(ex, ey + 1, ez)) ? 1 : ownHeight(eyeFluid)))
    const eyeInWater = Boolean(eyeFluid && !eyeFluid.lava && eyeHeight > eyeY)
    // Entity.isUnderWater (1.16+) sees the eyes as they were at the end of the last tick
    entity.underWater = (fluidDepthTravel ? Boolean(entity.eyeInWater) : eyeInWater) && entity.isInWater
    entity.eyeInWater = eyeInWater
    if (entity.flying) {
      entity.swimming = false
    } else if (entity.swimming) {
      entity.swimming = Boolean(entity.sprinting && entity.isInWater)
    } else {
      const feet = fluidAt(ex, Math.floor(pos.y), ez)
      entity.swimming = Boolean(entity.sprinting && entity.underWater && entity.isInWater && feet && !feet.lava)
    }
  }

  /**
   * LocalPlayer.aiStep: the client starts and stops sprinting by itself. The sprint key, or tapping forward twice,
   * only asks to start. Runs after the input is read and before the player moves.
   */
  function updateSprinting (entity, movingSlowly) {
    const control = entity.control
    const keyForward = Number(Boolean(control.forward)) - Number(Boolean(control.back))
    const underWater = Boolean(entity.underWater)
    const food = (entity.food ?? 20) > 6 || entity.mayFly
    const blind = entity.blindness > 0
    const slowedByItem = Boolean(entity.usingItem)
    const lastShift = Boolean(entity.lastShiftKey)
    const lastImpulse = entity.lastForwardImpulse ?? 0
    // Until 1.21.5 the forward impulse includes the sneak and item use slowdowns
    let impulse = keyForward
    if (sprintRules !== 'modern') {
      if (movingSlowly) impulse = float(impulse * float(movement.attribute(entity, 'sneakingSpeed', physics.sneakSpeed)))
      if (slowedByItem) impulse = float(impulse * float(entity.itemUseSpeed ?? F_0_2))
    }
    entity.lastForwardImpulse = impulse
    entity.lastShiftKey = Boolean(control.sneak)
    const forwardImpulse = impulse > F_1E_5 // ClientInput.hasForwardImpulse
    const wallStop = entity.isCollidedHorizontally && !(minorCollisions && entity.minorHorizontalCollision)
    entity.sprintTriggerTime = Math.max(0, (entity.sprintTriggerTime ?? 0) - 1)
    let sprinting = Boolean(entity.sprinting)

    if (sprintRules === 'modern') {
      const shallowWater = entity.isInWater && !underWater && !(flyingSprintsInShallowWater && entity.flying)
      const possible = !blind && food // LocalPlayer.isSprintingPossible (1.21.9+), inlined before
      if (lastShift || slowedByItem || control.back) entity.sprintTriggerTime = 0
      const canStart = !sprinting && forwardImpulse && possible && !shallowWater && !slowedByItem &&
        (!entity.elytraFlying || underWater) && (!movingSlowly || underWater)
      if (canStart) {
        if (!(lastImpulse > F_1E_5)) {
          if (entity.sprintTriggerTime > 0) sprinting = true
          else entity.sprintTriggerTime = physics.sprintWindow
        }
        if (control.sprint) sprinting = true
      }
      if (sprinting) {
        const stop = entity.swimming
          ? !possible || !entity.isInWater || (!forwardImpulse && !entity.onGround && !control.sneak)
          : !possible || shallowWater || !forwardImpulse || wallStop
        if (stop) sprinting = false
      }
    } else if (sprintRules === 'classic') {
      // LocalPlayer.hasEnoughImpulseToStartSprinting: any forward under water, almost full forward otherwise
      const enoughImpulse = (value) => underWater ? value > F_1E_5 : value >= 0.8
      // 1.21.4 LocalPlayer.shouldStopSprinting
      if (slowedStopsSprint && sprinting && (entity.elytraFlying || blind || movingSlowly || (slowedByItem && !underWater))) sprinting = false
      if (slowedByItem || lastShift) entity.sprintTriggerTime = 0
      const canStart = !sprinting && enoughImpulse(impulse) && food && !slowedByItem && !blind && !entity.elytraFlying &&
        (!slowedStopsSprint || !movingSlowly || underWater)
      if ((entity.onGround || underWater) && !lastShift && !enoughImpulse(lastImpulse) && canStart) {
        if (entity.sprintTriggerTime <= 0 && !control.sprint) entity.sprintTriggerTime = physics.sprintWindow
        else sprinting = true
      }
      if ((!entity.isInWater || underWater) && canStart && control.sprint) sprinting = true
      if (sprinting) {
        const noImpulse = !forwardImpulse || !food
        const stop = entity.swimming
          ? (!entity.onGround && !control.sneak && noImpulse) || !entity.isInWater
          : noImpulse || wallStop || (entity.isInWater && !underWater)
        if (stop) sprinting = false
      }
    } else {
      // Before 1.13: almost full forward input, and any wall stops the sprint
      const canStart = !sprinting && impulse >= 0.8 && food && !slowedByItem && !blind
      if (slowedByItem) entity.sprintTriggerTime = 0
      if (entity.onGround && !lastShift && !(lastImpulse >= 0.8) && canStart) {
        if (entity.sprintTriggerTime <= 0 && !control.sprint) entity.sprintTriggerTime = physics.sprintWindow
        else sprinting = true
      }
      if (canStart && control.sprint) sprinting = true
      if (sprinting && (impulse < 0.8 || entity.isCollidedHorizontally || !food)) sprinting = false
    }
    entity.sprinting = sprinting
  }

  /** LocalPlayer.isHorizontalCollisionMinor (1.18+): the move was blocked less than 8 degrees off the input direction */
  function isHorizontalCollisionMinor (entity, dx, dz) {
    const yaw = movement.yawDegrees(entity)
    const sin = movement.trig.sin(yaw)
    const cos = movement.trig.cos(yaw)
    const x = entity.xxa * cos - entity.zza * sin
    const z = entity.zza * cos + entity.xxa * sin
    const inputSq = x * x + z * z
    const moveSq = dx * dx + dz * dz
    if (inputSq < F_1E_5 || moveSq < F_1E_5) return false
    return Math.acos((x * dx + z * dz) / Math.sqrt(inputSq * moveSq)) < MINOR_COLLISION_ANGLE
  }

  /** LivingEntity.aiStep: jumping out of fluids and off the ground */
  function handleJump (entity) {
    const vel = entity.vel
    // 1.16+ LivingEntity.isAffectedByFluids: flying players don't jump at all
    if (!(entity.control.jump || entity.jumpQueued) || (fluidDepthTravel && entity.flying)) {
      entity.jumpTicks = 0 // reset autojump cooldown
      return
    }
    if (entity.jumpTicks > 0) entity.jumpTicks--
    const jumpFromGround = () => {
      const honey = typeAtPos(entity.pos) === honeyblockId || blockAffectingMovement(entity)?.type === honeyblockId
      movement.jump(entity, honey ? physics.honeyblockJumpSpeed : 1)
      entity.jumpTicks = physics.autojumpCooldown
    }
    if (fluidDepthTravel) {
      const height = entity.isInLava ? entity.lavaHeight : entity.waterHeight
      const inWater = entity.isInWater && height > 0
      const shallow = entity.onGround && height <= FLUID_JUMP_THRESHOLD
      if ((inWater || entity.isInLava) && !shallow) vel.y += F_0_04
      else if ((entity.onGround || (inWater && height <= FLUID_JUMP_THRESHOLD)) && entity.jumpTicks === 0) jumpFromGround()
    } else if ((entity.isInWater || entity.isInLava) && !entity.flying) {
      vel.y += F_0_04
    } else if (entity.onGround && entity.jumpTicks === 0) {
      jumpFromGround()
    }
  }

  physics.simulatePlayer = (entity, tickWorld = world) => {
    blocks.begin(tickWorld)
    const vel = entity.vel
    poseHeight = poseHeights[entity.pose] ?? physics.playerHeight

    // Entity.baseTick
    updateFluids(entity)
    updateSwimming(entity)
    const crawling = entity.pose === 'swimming' && !entity.isInWater
    const movingSlowly = crouchingPose ? entity.pose === 'crouching' || crawling : entity.control.sneak
    if (physics.followSprintControl) entity.sprinting = Boolean(entity.control.sprint)
    else updateSprinting(entity, movingSlowly)

    // LocalPlayer.aiStep: double tapping jump toggles flight, which moves up and down with jump and sneak
    if (entity.jumpTriggerTime > 0) entity.jumpTriggerTime--
    if (entity.alwaysFlying) {
      entity.flying = true
    } else if (entity.mayFly && entity.control.jump && !entity.wasJumping) {
      if (entity.jumpTriggerTime === 0) {
        entity.jumpTriggerTime = 7
      } else if (!entity.swimming) {
        entity.flying = !entity.flying
        if (entity.flying && entity.onGround) movement.jump(entity, 1)
        entity.jumpTriggerTime = 0
      }
    }
    entity.wasJumping = entity.control.jump
    // 1.13+ holding sneak in water sinks
    if (modernFluidCheck && entity.isInWater && entity.control.sneak && !entity.flying) vel.y -= F_0_04
    if (entity.flying) {
      const direction = Number(Boolean(entity.control.jump)) - Number(Boolean(entity.control.sneak))
      if (direction !== 0) vel.y += float(float(direction * float(entity.flyingSpeed)) * 3)
    }

    // LivingEntity.aiStep: velocity below the threshold is dropped, per axis or (1.21.5+) horizontally as a whole
    if (horizontalNegligibleVelocity) {
      if (vel.x * vel.x + vel.z * vel.z < 9.0E-6) {
        vel.x = 0
        vel.z = 0
      }
    } else {
      if (Math.abs(vel.x) < physics.negligeableVelocity) vel.x = 0
      if (Math.abs(vel.z) < physics.negligeableVelocity) vel.z = 0
    }
    if (Math.abs(vel.y) < physics.negligeableVelocity) vel.y = 0

    const { strafe, forward } = movement.input(entity, movingSlowly)
    // LivingEntity.xxa/zza, which isHorizontalCollisionMinor compares the move with
    entity.xxa = strafe
    entity.zza = forward
    handleJump(entity)
    entity.jumpQueued = false

    entity.elytraFlying = entity.elytraFlying && !entity.flying && entity.elytraEquipped && !entity.onGround && !entity.levitation
    if (entity.fireworkRocketDuration > 0) {
      if (!entity.elytraFlying) {
        entity.fireworkRocketDuration = 0
      } else {
        const look = movement.lookVector(entity)
        vel.x += look.x * 0.1 + (look.x * 1.5 - vel.x) * 0.5
        vel.y += look.y * 0.1 + (look.y * 1.5 - vel.y) * 0.5
        vel.z += look.z * 0.1 + (look.z * 1.5 - vel.z) * 0.5
        --entity.fireworkRocketDuration
      }
    }

    // Player.travel: flight ignores gravity and drag, the vertical speed decays instead
    const flyingVelY = vel.y
    const from = entity.pos.clone()
    travel(entity, strafe, forward)
    if (entity.flying) {
      vel.y = flyingVelY * 0.6
      entity.fallDistance = 0
    }

    // Entity.applyEffectsFromBlocks (1.21.2+)
    if (insideBlocksAfterTravel && !entity.alwaysFlying) {
      if (entity.onGround) stepOn(entity)
      applyInsideBlocks(entity, sweptBoxes(from, entity.pos))
    }
    // LocalPlayer.aiStep: landing ends flight
    if (entity.flying && entity.onGround && !entity.alwaysFlying) entity.flying = false
    entity.pose = nextPose(entity) // takes effect next tick

    return entity
  }

  return Object.assign(physics, createVehicleMovement(mcData.version))
}

module.exports = createJavaPhysics

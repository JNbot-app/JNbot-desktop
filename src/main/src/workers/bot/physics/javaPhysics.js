// Adapted from prismarine-physics under the MIT license. See LICENSE-prismarine-physics.txt.
const Vec3 = require('vec3').Vec3
const AABB = require('prismarine-physics/lib/aabb')
const math = require('prismarine-physics/lib/math')
const { createBlockCollision, findSupportingBlock, intersectsBlocks } = require('./blockCollision')
const createPlayerMovement = require('./playerMovement')
const createVehicleMovement = require('./vehicleMovement')

const FLOW_DIRECTIONS = [[0, 1], [-1, 0], [0, -1], [1, 0]]

function createJavaPhysics (mcData, world) {
  const horizontalNegligibleVelocity = mcData.version['>=']('1.21.5')
  const crouchingPose = mcData.version['>=']('1.14')
  const velocityBlocksOnCollision = mcData.version['<']('1.15')
  const modernFluidCheck = mcData.version['>=']('1.13')
  const fluidDepthTravel = mcData.version['>=']('1.16')
  const soulSpeedUsesBlockBelow = mcData.version['>=']('1.16.2')
  const soulSpeedUsesAttribute = mcData.version['>=']('1.21')
  const supportingBlock = mcData.version['>=']('1.20')
  const legacyCollision = mcData.version['<']('1.14')
  // Java 26.2 (protocol 776) added friction, air drag and bounce attributes.
  const collisionResponseAttributes = mcData.version.version >= 776
  const has26_3CollisionResponse = mcData.version.version >= 777
  const collision = createBlockCollision(mcData.version)
  const blocksByName = mcData.blocksByName

  const blockSlipperiness = {}
  const slimeBlockId = blocksByName.slime_block ? blocksByName.slime_block.id : blocksByName.slime.id
  blockSlipperiness[slimeBlockId] = 0.8
  blockSlipperiness[blocksByName.ice.id] = 0.98
  blockSlipperiness[blocksByName.packed_ice.id] = 0.98
  if (blocksByName.frosted_ice) { // 1.9+
    blockSlipperiness[blocksByName.frosted_ice.id] = 0.98
  }
  if (blocksByName.blue_ice) { // 1.13+
    blockSlipperiness[blocksByName.blue_ice.id] = 0.989
  }

  // Block ids
  const soulsandId = blocksByName.soul_sand.id
  const soulSoilId = blocksByName.soul_soil?.id ?? -1
  const honeyblockId = blocksByName.honey_block ? blocksByName.honey_block.id : -1 // 1.15+
  const blockRestitution = new Map([[slimeBlockId, 1]])
  if (mcData.version['>=']('1.12')) {
    for (const { id, name } of Object.values(blocksByName)) {
      if ((name === 'bed' || name.endsWith('_bed')) && name !== 'straw_bed') {
        blockRestitution.set(id, collisionResponseAttributes ? 0.75 : 0.66)
      }
    }
  }
  if (has26_3CollisionResponse && blocksByName.shelf_mushroom) {
    blockRestitution.set(blocksByName.shelf_mushroom.id, 0.75)
  }
  const webId = blocksByName.cobweb ? blocksByName.cobweb.id : blocksByName.web.id
  const waterIds = [blocksByName.water.id, blocksByName.flowing_water ? blocksByName.flowing_water.id : -1]
  const lavaIds = [blocksByName.lava.id, blocksByName.flowing_lava ? blocksByName.flowing_lava.id : -1]
  const ladderId = blocksByName.ladder.id
  const vineId = blocksByName.vine.id
  const scaffoldingId = blocksByName.scaffolding ? blocksByName.scaffolding.id : -1 // 1.14+

  const trapdoorIds = new Set(Object.values(blocksByName)
    .filter(block => block.name === 'trapdoor' || block.name.endsWith('_trapdoor'))
    .map(block => block.id))

  const waterLike = new Set()
  if (blocksByName.seagrass) waterLike.add(blocksByName.seagrass.id) // 1.13+
  if (blocksByName.tall_seagrass) waterLike.add(blocksByName.tall_seagrass.id) // 1.13+
  if (blocksByName.kelp) waterLike.add(blocksByName.kelp.id) // 1.13+
  if (blocksByName.kelp_plant) waterLike.add(blocksByName.kelp_plant.id) // 1.13+
  const bubblecolumnId = blocksByName.bubble_column ? blocksByName.bubble_column.id : -1 // 1.13+
  if (blocksByName.bubble_column) waterLike.add(bubblecolumnId)

  const physics = {
    gravity: 0.08, // blocks/tick^2 https://minecraft.gamepedia.com/Entity#Motion_of_entities
    airdrag: Math.fround(1 - 0.02), // actually (1 - drag)
    yawSpeed: 3.0,
    pitchSpeed: 3.0,
    playerSpeed: 0.1,
    sprintSpeed: 0.3,
    sneakSpeed: 0.3,
    stepHeight: 0.6, // how much height can the bot step on without jump
    negligeableVelocity: mcData.version['<=']('1.8.9') ? 0.005 : 0.003,
    soulsandSpeed: 0.4,
    honeyblockSpeed: 0.4,
    honeyblockJumpSpeed: 0.4,
    ladderMaxSpeed: 0.15,
    ladderClimbSpeed: 0.2,
    playerHalfWidth: 0.3,
    playerHeight: 1.8,
    waterInertia: 0.8,
    lavaInertia: 0.5,
    liquidAcceleration: 0.02,
    airborneInertia: 0.91,
    airborneAcceleration: 0.02,
    defaultSlipperiness: 0.6,
    outOfLiquidImpulse: 0.3,
    autojumpCooldown: 10, // ticks (0.5s)
    bubbleColumnSurfaceDrag: {
      down: 0.03,
      maxDown: -0.9,
      up: 0.1,
      maxUp: 1.8
    },
    bubbleColumnDrag: {
      down: 0.03,
      maxDown: -0.3,
      up: 0.06,
      maxUp: 0.7
    },
    slowFalling: 0.125,
    movementSpeedAttribute: mcData.attributesByName.movementSpeed.resource,
    sprintingUUID: '662a6b8d-da3e-4c1c-8813-96ea6097278d' // SPEED_MODIFIER_SPRINTING_UUID is from LivingEntity.java
  }
  const movement = createPlayerMovement(mcData, physics, collisionResponseAttributes)

  if (!modernFluidCheck) {
    physics.waterGravity = 0.02
    physics.lavaGravity = 0.02
  } else {
    physics.waterGravity = physics.gravity / 16
    physics.lavaGravity = physics.gravity / 4
  }

  // Height of the pose the simulated player is in this tick (1.13+ swimming 0.6, 1.14+ crouching 1.5)
  let poseHeight = 1.8
  const poseHeights = { standing: 1.8, crouching: crouchingPose ? 1.5 : 1.8, swimming: modernFluidCheck ? 0.6 : 1.8, fall_flying: 0.6 }

  function getPlayerBB (pos, height = poseHeight) {
    const w = physics.playerHalfWidth
    return new AABB(-w, 0, -w, w, height, w).offset(pos.x, pos.y, pos.z)
  }

  /** Player.updatePlayerPose: the wanted pose, or crouching/swimming when it doesn't fit (crawling). */
  function nextPose (entity, world) {
    const fits = (pose) => {
      const bb = getPlayerBB(entity.pos, poseHeights[pose]).contract(1e-7, 1e-7, 1e-7)
      return !intersectsBlocks(world, bb)
    }
    if (!modernFluidCheck) return 'standing'
    let wanted = 'standing'
    if (entity.elytraFlying) wanted = 'fall_flying'
    else if (entity.swimming) wanted = 'swimming'
    else if (crouchingPose && entity.control.sneak && !entity.flying) wanted = 'crouching'
    if (entity.alwaysFlying || fits(wanted)) return wanted
    if (wanted === 'swimming' || wanted === 'fall_flying' || !fits('swimming')) return entity.pose ?? 'standing'
    if (wanted !== 'crouching' && fits('crouching')) return 'crouching'
    return 'swimming'
  }

  function blockAffectingMovement (entity, world) {
    const { pos, onGround } = entity
    if (legacyCollision) return world.getBlock(pos.floored().offset(0, -1, 0))

    const support = supportingBlock && onGround
      ? findSupportingBlock(world, getPlayerBB(pos), pos)
      : null
    if (support && /(?:_fence|_wall|_fence_gate)$/.test(support.name)) return support
    const base = support?.position ?? pos
    return world.getBlock(new Vec3(Math.floor(base.x), Math.floor(pos.y - (supportingBlock ? 0.500001 : 0.5000001)), Math.floor(base.z)))
  }

  physics.adjustPositionHeight = (pos) => {
    const start = getPlayerBB(pos, physics.playerHeight)
    pos.y += collision.clip(world, start, new Vec3(0, -1, 0)).moved.y
  }

  function moveEntity (entity, world, dx, dy, dz) {
    const vel = entity.vel
    const pos = entity.pos

    if (entity.isInWeb) {
      dx *= 0.25
      dy *= 0.05
      dz *= 0.25
      vel.x = 0
      vel.y = 0
      vel.z = 0
      entity.isInWeb = false
    }

    if (entity.alwaysFlying) {
      pos.translate(dx, dy, dz)
      entity.onGround = false
      entity.isCollidedHorizontally = false
      entity.isCollidedVertically = false
      entity.fallDistance = 0
      return
    }

    const playerBox = getPlayerBB(pos)
    const stepHeight = Math.fround(movement.attribute(entity, 'stepHeight', physics.stepHeight))
    const requested = new Vec3(dx, dy, dz)
    const delta = entity.control.sneak && !entity.flying
      ? collision.sneakMovement(world, playerBox, requested, entity.onGround, stepHeight, entity.fallDistance ?? 0)
      : requested
    const { moved, box: playerBB } = collision.clip(world, playerBox, delta, entity.onGround, stepHeight)
    const distanceSquared = moved.dot(moved)
    if (legacyCollision || distanceSquared > 1e-7 || delta.dot(delta) - distanceSquared < 1e-7) {
      pos.add(moved)
    }

    const collidedX = legacyCollision ? moved.x !== delta.x : Math.abs(moved.x - delta.x) >= 1e-5
    const collidedZ = legacyCollision ? moved.z !== delta.z : Math.abs(moved.z - delta.z) >= 1e-5
    entity.isCollidedHorizontally = collidedX || collidedZ
    entity.isCollidedVertically = moved.y !== delta.y
    entity.onGround = entity.isCollidedVertically && delta.y < 0
    if (entity.onGround || entity.isInWater || entity.flying) {
      entity.fallDistance = 0
    } else if (moved.y < 0) {
      entity.fallDistance = (entity.fallDistance ?? 0) - moved.y
    }

    const bounce = collisionResponseAttributes && !entity.control.sneak
      ? movement.attribute(entity, 'bounciness', 0)
      : 0
    if (collidedX) vel.x = bounce ? -vel.x * bounce : 0
    if (collidedZ) vel.z = bounce ? -vel.z * bounce : 0
    if (entity.isCollidedVertically) {
      let restitution = bounce
      if (entity.onGround && !entity.control.sneak) {
        const support = supportingBlock ? findSupportingBlock(world, playerBB, pos) : null
        const blockAtFeet = support ?? world.getBlock(pos.offset(0, -0.2, 0))
        restitution = Math.max(bounce, blockRestitution.get(blockAtFeet?.type) ?? 0)
      }
      if (collisionResponseAttributes && restitution > 0) {
        const gravity = effectiveGravity(entity)
        if (entity.onGround && (-vel.y < gravity || (has26_3CollisionResponse && -vel.y === gravity))) restitution = 0
        const fraction = moved.y / vel.y
        const drag = movement.airDrag(entity, physics.airdrag)
        if (restitution && Number.isFinite(fraction)) {
          vel.y = (fraction * gravity - vel.y) * (1 + fraction * (drag - 1)) * restitution
        } else {
          vel.y = 0
        }
      } else {
        vel.y = restitution ? -vel.y * restitution : 0
      }
    }

    // Finally, apply block collisions (web, soulsand...)
    playerBB.contract(0.001, 0.001, 0.001)
    const cursor = new Vec3(0, 0, 0)
    const minX = Math.floor(playerBB.minX)
    const minY = Math.floor(playerBB.minY)
    const minZ = Math.floor(playerBB.minZ)
    const maxX = Math.floor(playerBB.maxX)
    const maxY = Math.floor(playerBB.maxY)
    const maxZ = Math.floor(playerBB.maxZ)
    const feetX = Math.floor(pos.x)
    const feetY = Math.floor(pos.y)
    const feetZ = Math.floor(pos.z)
    let feetBlock
    for (cursor.y = minY; cursor.y <= maxY; cursor.y++) {
      for (cursor.z = minZ; cursor.z <= maxZ; cursor.z++) {
        for (cursor.x = minX; cursor.x <= maxX; cursor.x++) {
          const block = world.getBlock(cursor)
          if (cursor.x === feetX && cursor.y === feetY && cursor.z === feetZ) feetBlock = block
          if (block) {
            if (velocityBlocksOnCollision) {
              if (block.type === soulsandId) {
                vel.x *= physics.soulsandSpeed
                vel.z *= physics.soulsandSpeed
              } else if (block.type === honeyblockId) {
                vel.x *= physics.honeyblockSpeed
                vel.z *= physics.honeyblockSpeed
              }
            }
            if (block.type === webId) {
              entity.isInWeb = true
            } else if (block.type === bubblecolumnId) {
              const down = !block.metadata
              const aboveBlock = world.getBlock(cursor.offset(0, 1, 0))
              const bubbleDrag = (aboveBlock && aboveBlock.type === 0 /* air */) ? physics.bubbleColumnSurfaceDrag : physics.bubbleColumnDrag
              if (down) {
                vel.y = Math.max(bubbleDrag.maxDown, vel.y - bubbleDrag.down)
              } else {
                vel.y = Math.min(bubbleDrag.maxUp, vel.y + bubbleDrag.up)
              }
            }
          }
        }
      }
    }
    if (!velocityBlocksOnCollision && !entity.flying && !entity.elytraFlying) {
      // The occupied-block scan excludes the bottom 0.001 of the hitbox.
      const here = (feetBlock === undefined ? world.getBlock(pos) : feetBlock)?.type
      let below
      if (!soulSpeedUsesAttribute && entity.soulSpeed > 0) {
        const soulBlock = soulSpeedUsesBlockBelow
          ? (below = blockAffectingMovement(entity, world))?.type
          : world.getBlock(pos.offset(0, -0.2, 0))?.type
        if (soulBlock === soulsandId || (soulSpeedUsesBlockBelow && soulBlock === soulSoilId)) return
      }
      if (waterIds.includes(here) || here === bubblecolumnId) return
      const type = here === soulsandId || here === honeyblockId
        ? here
        : (below ?? blockAffectingMovement(entity, world))?.type
      const factor = type === soulsandId ? physics.soulsandSpeed : type === honeyblockId ? physics.honeyblockSpeed : 1
      if (factor !== 1) {
        const efficiency = movement.attribute(entity, 'movementEfficiency', 0)
        const blockSpeed = factor + efficiency * (1 - factor)
        vel.x *= blockSpeed
        vel.z *= blockSpeed
      }
    }
  }

  function getLookingVector ({ yaw, pitch }) {
    const sinPitch = Math.sin(pitch)
    const cosPitch = Math.cos(pitch)
    const lookDir = new Vec3(-Math.sin(yaw) * cosPitch, sinPitch, -Math.cos(yaw) * cosPitch)
    return { lookDir, pitch, sinPitch, cosPitch }
  }

  const climbableTrapdoorFeature = mcData.version['>=']('1.9')
  function isOnLadder (world, pos) {
    const block = world.getBlock(pos)
    if (!block) { return false }
    if (block.type === ladderId || block.type === vineId) { return true }
    if (scaffoldingId !== -1 && block.type === scaffoldingId) { return true }

    // Since 1.9, when a trapdoor satisfies the following conditions, it also becomes climbable:
    //  1. The trapdoor is placed directly above a ladder.
    //  2. The trapdoor is opened.
    //  3. The trapdoor and the ladder directly below it face the same direction.
    if (climbableTrapdoorFeature && trapdoorIds.has(block.type)) {
      const blockBelow = world.getBlock(pos.offset(0, -1, 0))
      if (blockBelow?.type !== ladderId) { return false } // condition 1.
      const blockProperties = block.getProperties()
      if (!blockProperties.open) { return false } // condition 2.
      if (blockProperties.facing !== blockBelow.getProperties().facing) { return false } // condition 3
      return true
    }

    return false
  }

  function doesNotCollide (world, pos) {
    const pBB = getPlayerBB(pos)
    if (intersectsBlocks(world, pBB)) return false
    const { waterDepth, lavaDepth } = sampleFluids(world, pBB)
    return waterDepth < 0 && lavaDepth < 0
  }

  function effectiveGravity (entity) {
    const baseGravity = movement.attribute(entity, 'gravity', physics.gravity)
    return entity.vel.y <= 0 && entity.slowFalling > 0
      ? Math.min(baseGravity, physics.gravity * physics.slowFalling)
      : baseGravity
  }

  function moveEntityWithHeading (entity, world, strafe, forward, lavaDepth) {
    const vel = entity.vel
    const pos = entity.pos

    const gravity = effectiveGravity(entity)

    if (!entity.flying && (entity.isInWater || entity.isInLava)) {
      // Water / Lava movement
      const lastY = pos.y
      const falling = vel.y <= 0
      let acceleration = physics.liquidAcceleration
      const inertia = entity.isInWater ? physics.waterInertia : physics.lavaInertia
      // 1.13+: sprinting (swimming) in water keeps more speed and ignores water gravity
      const sprintSwim = modernFluidCheck && entity.isInWater && entity.control.sprint
      let horizontalInertia = sprintSwim ? 0.9 : inertia

      // 1.13+ Player.travel: swimming steers the vertical speed towards the look direction
      if (entity.swimming) {
        const lookY = Math.sin(entity.pitch)
        const surfaceAbove = !isWater(world.getBlock(pos.offset(0, 0.9, 0)))
        if (lookY <= 0 || entity.control.jump || !surfaceAbove) vel.y += (lookY - vel.y) * (lookY < -0.2 ? 0.085 : 0.06)
      }

      if (entity.isInWater) {
        let strider = Math.min(entity.depthStrider, 3)
        if (!entity.onGround) {
          strider *= 0.5
        }
        if (strider > 0) {
          horizontalInertia += (0.546 - horizontalInertia) * strider / 3
          acceleration += (movement.movementSpeed(entity) - acceleration) * strider / 3
        }

        if (entity.dolphinsGrace > 0) horizontalInertia = 0.96
      }

      movement.accelerate(entity, strafe, forward, acceleration)
      moveEntity(entity, world, vel.x, vel.y, vel.z)
      if (entity.isInWater && crouchingPose && entity.isCollidedHorizontally && isOnLadder(world, pos)) {
        vel.y = physics.ladderClimbSpeed
      }
      const shallowLava = fluidDepthTravel && !entity.isInWater && lavaDepth <= 0.4
      vel.y *= shallowLava ? Math.fround(0.8) : inertia
      if (!sprintSwim) {
        const scale = modernFluidCheck && physics.gravity !== 0 ? gravity / physics.gravity : 1
        if (entity.isInWater || shallowLava) {
          const sink = physics.waterGravity * scale
          vel.y = fluidDepthTravel && falling && Math.abs(vel.y - 0.005) >= 0.003 && Math.abs(vel.y - sink) < 0.003
            ? -0.003
            : vel.y - sink
        }
        if (!entity.isInWater) vel.y -= physics.lavaGravity * scale
      }
      vel.x *= horizontalInertia
      vel.z *= horizontalInertia

      if (entity.isCollidedHorizontally && doesNotCollide(world, pos.offset(vel.x, vel.y + 0.6 - pos.y + lastY, vel.z))) {
        vel.y = physics.outOfLiquidImpulse // jump out of liquid
      }
    } else if (entity.elytraFlying) {
      const {
        pitch,
        sinPitch,
        cosPitch,
        lookDir
      } = getLookingVector(entity)
      const horizontalSpeed = Math.sqrt(vel.x * vel.x + vel.z * vel.z)
      const cosPitchSquared = cosPitch * cosPitch
      vel.y += gravity * (-1.0 + cosPitchSquared * 0.75)
      // cosPitch is in [0, 1], so cosPitch > 0.0 is just to protect against
      // divide by zero errors
      if (vel.y < 0.0 && cosPitch > 0.0) {
        const movingDownSpeedModifier = vel.y * (-0.1) * cosPitchSquared
        vel.x += lookDir.x * movingDownSpeedModifier / cosPitch
        vel.y += movingDownSpeedModifier
        vel.z += lookDir.z * movingDownSpeedModifier / cosPitch
      }

      if (pitch > 0.0 && cosPitch > 0.0) {
        const lookDownSpeedModifier = horizontalSpeed * sinPitch * 0.04
        vel.x += -lookDir.x * lookDownSpeedModifier / cosPitch
        vel.y += lookDownSpeedModifier * 3.2
        vel.z += -lookDir.z * lookDownSpeedModifier / cosPitch
      }

      if (cosPitch > 0.0) {
        vel.x += (lookDir.x / cosPitch * horizontalSpeed - vel.x) * 0.1
        vel.z += (lookDir.z / cosPitch * horizontalSpeed - vel.z) * 0.1
      }

      vel.x *= 0.99
      vel.y *= 0.98
      vel.z *= 0.99
      moveEntity(entity, world, vel.x, vel.y, vel.z)

      if (entity.onGround) {
        entity.elytraFlying = false
      }
    } else {
      const blockUnder = entity.onGround ? blockAffectingMovement(entity, world) : null
      const slipperiness = blockSlipperiness[blockUnder?.type] ?? physics.defaultSlipperiness
      const { acceleration, horizontalDrag, verticalDrag } = movement.travelParameters(entity, slipperiness)

      movement.accelerate(entity, strafe, forward, acceleration)

      if (isOnLadder(world, pos)) {
        vel.x = math.clamp(-physics.ladderMaxSpeed, vel.x, physics.ladderMaxSpeed)
        vel.z = math.clamp(-physics.ladderMaxSpeed, vel.z, physics.ladderMaxSpeed)
        vel.y = Math.max(vel.y, entity.control.sneak ? 0 : -physics.ladderMaxSpeed)
      }

      moveEntity(entity, world, vel.x, vel.y, vel.z)

      if ((entity.isCollidedHorizontally || (crouchingPose && entity.control.jump)) &&
        isOnLadder(world, pos)) {
        vel.y = physics.ladderClimbSpeed // climb ladder
      }

      // Apply friction and gravity
      if (entity.levitation > 0) {
        vel.y += (0.05 * entity.levitation - vel.y) * 0.2
      } else {
        vel.y -= gravity
      }
      vel.y *= verticalDrag
      vel.x *= horizontalDrag
      vel.z *= horizontalDrag
    }
  }

  function isMaterialInBB (world, queryBB, types) {
    const cursor = new Vec3(0, 0, 0)
    for (cursor.y = Math.floor(queryBB.minY); cursor.y <= Math.floor(queryBB.maxY); cursor.y++) {
      for (cursor.z = Math.floor(queryBB.minZ); cursor.z <= Math.floor(queryBB.maxZ); cursor.z++) {
        for (cursor.x = Math.floor(queryBB.minX); cursor.x <= Math.floor(queryBB.maxX); cursor.x++) {
          const block = world.getBlock(cursor)
          if (block && types.includes(block.type)) return true
        }
      }
    }
    return false
  }

  function getLiquidHeightPcent (block) {
    return (getRenderedDepth(block) + 1) / 9
  }

  function getRenderedDepth (block) {
    if (!block) return -1
    if (waterLike.has(block.type)) return 0
    if (block.isWaterlogged) return 0
    if (!waterIds.includes(block.type)) return -1
    const meta = block.metadata
    return meta >= 8 ? 0 : meta
  }

  function getFlow (world, block) {
    const curlevel = getRenderedDepth(block)
    const flow = new Vec3(0, 0, 0)
    for (const [dx, dz] of FLOW_DIRECTIONS) {
      const adjBlock = world.getBlock(block.position.offset(dx, 0, dz))
      const adjLevel = getRenderedDepth(adjBlock)
      if (adjLevel < 0) {
        if (adjBlock && adjBlock.boundingBox !== 'empty') {
          const adjLevel = getRenderedDepth(world.getBlock(block.position.offset(dx, -1, dz)))
          if (adjLevel >= 0) {
            const f = adjLevel - (curlevel - 8)
            flow.x += dx * f
            flow.z += dz * f
          }
        }
      } else {
        const f = adjLevel - curlevel
        flow.x += dx * f
        flow.z += dz * f
      }
    }

    if (block.metadata >= 8) {
      for (const [dx, dz] of FLOW_DIRECTIONS) {
        const adjBlock = world.getBlock(block.position.offset(dx, 0, dz))
        const adjUpBlock = world.getBlock(block.position.offset(dx, 1, dz))
        if ((adjBlock && adjBlock.boundingBox !== 'empty') || (adjUpBlock && adjUpBlock.boundingBox !== 'empty')) {
          flow.normalize().translate(0, -6, 0)
        }
      }
    }

    return flow.normalize()
  }

  const isWater = (block) => block && (waterIds.includes(block.type) || waterLike.has(block.type) || block.isWaterlogged)

  // 1.13+ FluidState.getHeight: full under more water, else level 0 (source) 8/9 down to 1/9; falling water 8/9
  function getWaterHeight (world, block) {
    if (isWater(world.getBlock(block.position.offset(0, 1, 0)))) return 1
    if (!waterIds.includes(block.type)) return 8 / 9
    const level = block.metadata
    return level >= 8 ? 8 / 9 : (8 - level) / 9
  }

  function sampleFluids (world, bb, velocity) {
    let waterDepth = -1
    let lavaDepth = -1
    let current
    const cursor = new Vec3(0, 0, 0)
    const minX = Math.floor(bb.minX)
    const minZ = Math.floor(bb.minZ)
    const maxX = modernFluidCheck ? Math.ceil(bb.maxX) - 1 : Math.floor(bb.maxX)
    const maxY = modernFluidCheck ? Math.ceil(bb.maxY) - 1 : Math.floor(bb.maxY)
    const maxZ = modernFluidCheck ? Math.ceil(bb.maxZ) - 1 : Math.floor(bb.maxZ)
    for (cursor.y = Math.floor(bb.minY); cursor.y <= maxY; cursor.y++) {
      for (cursor.z = minZ; cursor.z <= maxZ; cursor.z++) {
        for (cursor.x = minX; cursor.x <= maxX; cursor.x++) {
          const block = world.getBlock(cursor)
          if (isWater(block)) {
            const height = modernFluidCheck ? getWaterHeight(world, block) : 1 - getLiquidHeightPcent(block)
            const surface = cursor.y + height
            if (modernFluidCheck ? surface < bb.minY : surface > Math.ceil(bb.maxY)) continue
            waterDepth = Math.max(waterDepth, surface - bb.minY, 0)
            if (velocity) {
              current ??= new Vec3(0, 0, 0)
              current.add(getFlow(world, block))
            }
          } else if (fluidDepthTravel && block && lavaIds.includes(block.type)) {
            const full = world.getBlock(cursor.offset(0, 1, 0))
            const level = block.metadata
            const height = full && lavaIds.includes(full.type) ? 1 : (8 - (level >= 8 ? 0 : level)) / 9
            const depth = cursor.y + height - bb.minY
            if (depth >= 0) lavaDepth = Math.max(lavaDepth, depth)
          }
        }
      }
    }
    if (current) {
      const length = current.norm()
      if (length > 0) velocity.add(current.scale(0.014 / length))
    }
    return { waterDepth, lavaDepth }
  }

  physics.simulatePlayer = (entity, world) => {
    const vel = entity.vel
    const pos = entity.pos
    poseHeight = poseHeights[entity.pose] ?? physics.playerHeight

    const waterBB = getPlayerBB(pos).contract(0.001, modernFluidCheck ? 0.001 : 0.401, 0.001)
    const { waterDepth, lavaDepth } = sampleFluids(world, waterBB, vel)
    entity.isInWater = waterDepth >= 0
    entity.isInLava = fluidDepthTravel
      ? lavaDepth >= 0
      : isMaterialInBB(world, getPlayerBB(pos).contract(0.1, 0.4, 0.1), lavaIds)

    // 1.13+ Entity.updateSwimming: start sprinting with the eyes under water, stop when not sprinting in water.
    // It runs before this tick's input, so it sees whether the player sprinted last tick.
    if (modernFluidCheck && entity.isInWater && !entity.flying && entity.sprinting && !entity.swimming) {
      const eye = pos.offset(0, { crouching: 1.27, swimming: 0.4, fall_flying: 0.4 }[entity.pose] ?? 1.62, 0)
      const eyeBlock = world.getBlock(eye.floored())
      const underWater = isWater(eyeBlock) && Math.floor(eye.y) + getWaterHeight(world, eyeBlock) > eye.y
      entity.swimming = Boolean(underWater && isWater(world.getBlock(pos)))
    } else if (modernFluidCheck) {
      entity.swimming = Boolean(!entity.flying && entity.sprinting && entity.swimming && entity.isInWater)
    }
    entity.sprinting = entity.control.sprint

    // LocalPlayer.aiStep: double tapping jump toggles flight, which moves up and down with jump and sneak
    if (entity.jumpTriggerTime > 0) entity.jumpTriggerTime--
    if (entity.alwaysFlying) {
      entity.flying = true
    } else if (entity.mayFly && entity.control.jump && !entity.wasJumping) {
      if (entity.jumpTriggerTime === 0) {
        entity.jumpTriggerTime = 7
      } else if (!entity.swimming) {
        entity.flying = !entity.flying
        entity.jumpTriggerTime = 0
      }
    }
    entity.wasJumping = entity.control.jump
    if (entity.flying) vel.y += (Number(Boolean(entity.control.jump)) - Number(Boolean(entity.control.sneak))) * entity.flyingSpeed * 3

    // Reset velocity that falls under the threshold: per axis, but since 1.21.5 the
    // horizontal velocity as a whole (a slow diagonal glide keeps both axes)
    if (horizontalNegligibleVelocity) {
      if (vel.x * vel.x + vel.z * vel.z < physics.negligeableVelocity * physics.negligeableVelocity) {
        vel.x = 0
        vel.z = 0
      }
    } else {
      if (Math.abs(vel.x) < physics.negligeableVelocity) vel.x = 0
      if (Math.abs(vel.z) < physics.negligeableVelocity) vel.z = 0
    }
    if (Math.abs(vel.y) < physics.negligeableVelocity) vel.y = 0

    // Handle inputs
    if (entity.control.jump || entity.jumpQueued) {
      if (entity.jumpTicks > 0) entity.jumpTicks--
      // Flying players aren't affected by fluids
      const deepFluid = !fluidDepthTravel || !entity.onGround || (entity.isInLava ? lavaDepth : waterDepth) > 0.4
      if (deepFluid && (entity.isInWater || entity.isInLava) && !entity.flying) {
        vel.y += Math.fround(0.04)
      } else if (entity.onGround && entity.jumpTicks === 0 && !entity.alwaysFlying) {
        const honey = world.getBlock(pos)?.type === honeyblockId || blockAffectingMovement(entity, world)?.type === honeyblockId
        movement.jump(entity, honey ? physics.honeyblockJumpSpeed : 1)
        entity.jumpTicks = physics.autojumpCooldown
      }
    } else {
      entity.jumpTicks = 0 // reset autojump cooldown
    }
    entity.jumpQueued = false
    // 1.13+ LocalPlayer.aiStep: holding sneak in water sinks
    if (modernFluidCheck && entity.isInWater && entity.control.sneak && !entity.flying) vel.y -= 0.04

    const crawling = entity.pose === 'swimming' && !entity.isInWater
    const movingSlowly = crouchingPose ? entity.pose === 'crouching' || crawling : entity.control.sneak
    const { strafe, forward } = movement.input(entity, movingSlowly)

    entity.elytraFlying = entity.elytraFlying && !entity.flying && entity.elytraEquipped && !entity.onGround && !entity.levitation

    if (entity.fireworkRocketDuration > 0) {
      if (!entity.elytraFlying) {
        entity.fireworkRocketDuration = 0
      } else {
        const { lookDir } = getLookingVector(entity)
        vel.x += lookDir.x * 0.1 + (lookDir.x * 1.5 - vel.x) * 0.5
        vel.y += lookDir.y * 0.1 + (lookDir.y * 1.5 - vel.y) * 0.5
        vel.z += lookDir.z * 0.1 + (lookDir.z * 1.5 - vel.z) * 0.5
        --entity.fireworkRocketDuration
      }
    }

    // Player.travel: flight ignores gravity and drag, the vertical speed decays instead
    const flyingVelY = vel.y
    moveEntityWithHeading(entity, world, strafe, forward, lavaDepth)
    if (entity.flying) {
      vel.y = flyingVelY * 0.6
      if (entity.onGround && !entity.alwaysFlying) entity.flying = false // landing ends flight
    }
    entity.pose = nextPose(entity, world) // takes effect next tick

    return entity
  }

  return Object.assign(physics, createVehicleMovement(mcData.version))
}

module.exports = createJavaPhysics

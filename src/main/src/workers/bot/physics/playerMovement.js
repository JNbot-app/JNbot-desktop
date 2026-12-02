const { toNotchianYaw, toNotchianPitch } = require('mineflayer/lib/conversions')
const { createTrig } = require('./mth')

const float = Math.fround
const F_0_98 = float(0.98)
const F_0_1 = float(0.1)
const F_0_2 = float(0.2)
const F_0_91 = float(0.91)
const F_1E_4 = float(1e-4)
const AIR_SPRINT_SPEED = float(0.025999999)
const AIR_SPEED = float(0.02)
const GROUND_FACTOR = float(0.21600002)
const LEGACY_GROUND_FACTOR = float(0.16277136)
const TINY_MOVEMENT = 1e-7
const ATTRIBUTE_NAMES = {
  stepHeight: 'step_height',
  bounciness: 'bounciness',
  movementEfficiency: 'movement_efficiency',
  waterMovementEfficiency: 'water_movement_efficiency',
  gravity: 'gravity',
  sneakingSpeed: 'sneaking_speed',
  airDragModifier: 'air_drag_modifier',
  frictionModifier: 'friction_modifier',
  jumpStrength: 'jump_strength',
}
const SPRINT_MODIFIERS = new Set([
  '662a6b8d-da3e-4c1c-8813-96ea6097278d',
  'minecraft:sprinting',
  'sprinting',
])

function attributeValue (entry, fallback, sprintMultiplier) {
  const hasSprintOverride = sprintMultiplier !== undefined
  let base = entry?.value ?? fallback
  const modifiers = entry?.modifiers
  if (!modifiers?.length) return base * (1 + (sprintMultiplier ?? 0))
  for (const { operation, amount } of modifiers) {
    if (operation === 0) base += amount
  }
  let value = base
  for (const { operation, amount } of modifiers) {
    if (operation === 1) value += base * amount
  }
  for (const modifier of modifiers) {
    const id = modifier.uuid ?? modifier.id
    if (modifier.operation === 2 && !(hasSprintOverride && SPRINT_MODIFIERS.has(id))) {
      value *= 1 + modifier.amount
    }
  }
  return value * (1 + (sprintMultiplier ?? 0))
}

function modifyFriction (friction, modifier) {
  return Math.min(1, Math.max(0, float(1 - float(float(1 - friction) * float(modifier)))))
}

/** Vanilla Vec2 math, all in float. */
const length2 = (x, y) => float(Math.sqrt(float(float(x * x) + float(y * y))))

/** LocalPlayer.modifyInputSpeedForSquareMovement (1.21.5+): stretch the unit circle onto the unit square. */
function squareInput (x, y) {
  const length = length2(x, y)
  if (length <= 0) return [x, y]
  const inverse = float(1 / length)
  x = float(x * inverse)
  y = float(y * inverse)
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  const ratio = ay > ax ? float(ax / ay) : float(ay / ax)
  const scale = Math.min(float(length * float(Math.sqrt(float(1 + float(ratio * ratio))))), 1)
  return [float(x * scale), float(y * scale)]
}

function createPlayerMovement (registry, settings, frictionAttributes) {
  const version = registry.version
  const trig = createTrig(version)
  const legacyMath = version['<']('1.14')
  const legacyGround = version['<']('1.14')
  const normalizedInput = version['>=']('1.21.5')
  const sneakAfterItemUse = version['>=']('1.21.2')
  const doubleSprintJump = version['>=']('1.20.5')
  const minimumJumpPower = version['>=']('1.20.5') ? float(1e-5) : -Infinity
  const jumpsPreserveUpwardVelocity = version['>=']('1.21.2')

  const attributeKeys = Object.fromEntries(Object.entries(ATTRIBUTE_NAMES).map(([name, resource]) => [
    name,
    [registry.attributesByName[name]?.resource, resource, `minecraft:${resource}`,
      `generic.${resource}`, `minecraft:generic.${resource}`],
  ]))

  /** The yaw the client reports (and the server checks), as a float in degrees. */
  const yawDegrees = (entity) => float(toNotchianYaw(entity.yaw))
  const pitchDegrees = (entity) => float(toNotchianPitch(entity.pitch))

  /** Entity.calculateViewVector */
  function lookVector (entity) {
    const yaw = -yawDegrees(entity)
    const pitch = pitchDegrees(entity)
    const cosPitch = trig.cos(pitch)
    return { x: float(trig.sin(yaw) * cosPitch), y: -trig.sin(pitch), z: float(trig.cos(yaw) * cosPitch) }
  }

  function attribute (entity, name, fallback) {
    const values = entity.attributes
    if (!values) return fallback
    const [key, bare, namespaced, generic, namespacedGeneric] = attributeKeys[name]
    return attributeValue(values[key] ?? values[bare] ?? values[namespaced] ?? values[generic] ?? values[namespacedGeneric], fallback)
  }

  function movementSpeed (entity) {
    const values = entity.attributes
    const entry = values?.[settings.movementSpeedAttribute] ??
      values?.['minecraft:movement_speed'] ?? values?.movement_speed
    return float(Math.max(0, attributeValue(entry, settings.playerSpeed, entity.sprinting ? settings.sprintSpeed : 0)))
  }

  /** The move input (xxa, zza) after the client's slowdowns, as LocalPlayer and LivingEntity.aiStep produce it. */
  function input (entity, movingSlowly) {
    const { control } = entity
    let strafe = Number(Boolean(control.left)) - Number(Boolean(control.right))
    let forward = Number(Boolean(control.forward)) - Number(Boolean(control.back))
    const sneak = movingSlowly ? float(attribute(entity, 'sneakingSpeed', settings.sneakSpeed)) : 1
    const itemUse = entity.usingItem ? float(entity.itemUseSpeed ?? F_0_2) : 1

    if (normalizedInput) {
      if (strafe === 0 && forward === 0) return { strafe: 0, forward: 0 }
      const length = length2(strafe, forward) // never below 1e-4 here
      strafe = float(strafe / length)
      forward = float(forward / length)
      strafe = float(strafe * F_0_98)
      forward = float(forward * F_0_98)
      if (itemUse !== 1) {
        strafe = float(strafe * itemUse)
        forward = float(forward * itemUse)
      }
      if (sneak !== 1) {
        strafe = float(strafe * sneak)
        forward = float(forward * sneak)
      }
      ;[strafe, forward] = squareInput(strafe, forward)
      return { strafe, forward }
    }

    const slowdowns = sneakAfterItemUse ? [itemUse, sneak] : [sneak, itemUse]
    for (const factor of slowdowns) {
      if (factor === 1) continue
      strafe = float(strafe * factor)
      forward = float(forward * factor)
    }
    return { strafe: float(strafe * F_0_98), forward: float(forward * F_0_98) }
  }

  /** Entity.moveRelative */
  function accelerate (entity, strafe, forward, speed) {
    const yaw = yawDegrees(entity)
    const sin = (trig.moveSin ?? trig.sin)(yaw)
    const cos = (trig.moveCos ?? trig.cos)(yaw)
    if (legacyMath) {
      const lengthSq = float(float(strafe * strafe) + float(forward * forward))
      if (lengthSq < F_1E_4) return
      const multiplier = float(float(speed) / Math.max(1, float(Math.sqrt(lengthSq))))
      const x = float(strafe * multiplier)
      const z = float(forward * multiplier)
      entity.vel.x += float(float(x * cos) - float(z * sin))
      entity.vel.z += float(float(z * cos) + float(x * sin))
      return
    }
    const lengthSq = strafe * strafe + forward * forward
    if (lengthSq < TINY_MOVEMENT) return
    let x = strafe
    let z = forward
    if (lengthSq > 1) {
      const length = Math.sqrt(lengthSq) // Vec3.normalize
      x /= length
      z /= length
    }
    x *= float(speed)
    z *= float(speed)
    entity.vel.x += x * cos - z * sin
    entity.vel.z += z * cos + x * sin
  }

  function airDrag (entity, base) {
    return frictionAttributes
      ? modifyFriction(float(base), attribute(entity, 'airDragModifier', 1))
      : float(base)
  }

  function travelParameters (entity, slipperiness) {
    const groundFriction = entity.onGround
      ? frictionAttributes
        ? modifyFriction(float(slipperiness), attribute(entity, 'frictionModifier', 1))
        : float(slipperiness)
      : 1
    const horizontalDrag = float(groundFriction * airDrag(entity, F_0_91))
    const verticalDrag = airDrag(entity, settings.airdrag)
    let acceleration
    if (entity.onGround) {
      const friction = legacyGround ? horizontalDrag : groundFriction
      const cube = float(float(friction * friction) * friction)
      const factor = frictionAttributes && groundFriction <= 0.6
        ? 1
        : float((legacyGround ? LEGACY_GROUND_FACTOR : GROUND_FACTOR) / cube)
      acceleration = float(movementSpeed(entity) * factor)
    } else if (entity.flying) {
      acceleration = float(entity.flyingSpeed * (entity.sprinting ? 2 : 1))
    } else {
      acceleration = entity.sprinting ? AIR_SPRINT_SPEED : AIR_SPEED
    }
    return { acceleration, horizontalDrag, verticalDrag }
  }

  /** LivingEntity.jumpFromGround */
  function jump (entity, blockFactor) {
    const strength = float(attribute(entity, 'jumpStrength', 0.42))
    const boost = float(F_0_1 * float(entity.jumpBoost ?? 0))
    const base = float(strength * float(blockFactor))
    const jumpPower = legacyMath ? base + boost : float(base + boost)
    // LivingEntity.jumpFromGround checks jump power before applying the sprint impulse.
    if (jumpPower <= minimumJumpPower) return
    entity.vel.y = jumpsPreserveUpwardVelocity ? Math.max(entity.vel.y, jumpPower) : jumpPower
    if (entity.sprinting) {
      const yaw = yawDegrees(entity)
      const sin = trig.sin(yaw)
      const cos = trig.cos(yaw)
      entity.vel.x -= doubleSprintJump ? sin * 0.2 : float(sin * F_0_2)
      entity.vel.z += doubleSprintJump ? cos * 0.2 : float(cos * F_0_2)
    }
  }

  return { accelerate, airDrag, attribute, input, jump, lookVector, movementSpeed, travelParameters, trig, yawDegrees, pitchDegrees }
}

module.exports = createPlayerMovement

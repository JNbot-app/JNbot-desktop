const { toNotchianYaw } = require('mineflayer/lib/conversions')

const float = Math.fround
const RAD_PER_DEGREE = float(Math.PI / 180)
const SIN_SCALE = 65536 / (2 * Math.PI)
const TINY_MOVEMENT = 1e-7
const ATTRIBUTE_NAMES = {
  stepHeight: 'step_height',
  bounciness: 'bounciness',
  movementEfficiency: 'movement_efficiency',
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

function createPlayerMovement (registry, settings, frictionAttributes) {
  const version = registry.version
  const legacyMath = version['<']('1.13')
  const legacyGround = version['<']('1.14')
  const squareInput = version['>=']('1.21.5')
  const jumpsPreserveUpwardVelocity = version['>=']('1.21.2')

  const attributeKeys = Object.fromEntries(Object.entries(ATTRIBUTE_NAMES).map(([name, resource]) => [
    name,
    [registry.attributesByName[name]?.resource, resource, `minecraft:${resource}`,
      `generic.${resource}`, `minecraft:generic.${resource}`],
  ]))

  function rotation (yaw) {
    if (!legacyMath) {
      // Mineflayer wraps yaw before simulation. A truncated lookup can select
      // the adjacent entry when the client used a different full-turn offset.
      const radians = Math.PI - yaw
      return { sin: Math.sin(radians), cos: Math.cos(radians) }
    }
    const radians = float(float(toNotchianYaw(yaw)) * RAD_PER_DEGREE)
    const scaled = float(radians * float(SIN_SCALE))
    return {
      sin: float(Math.sin((Math.trunc(scaled) & 65535) / SIN_SCALE)),
      cos: float(Math.sin((Math.trunc(float(scaled + 16384)) & 65535) / SIN_SCALE)),
    }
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
    return float(Math.max(0, attributeValue(entry, settings.playerSpeed, entity.control.sprint ? settings.sprintSpeed : 0)))
  }

  function input (entity, movingSlowly) {
    const { control } = entity
    const scale = movingSlowly ? float(attribute(entity, 'sneakingSpeed', settings.sneakSpeed)) : 1
    let strafe = Number(Boolean(control.left)) - Number(Boolean(control.right))
    let forward = Number(Boolean(control.forward)) - Number(Boolean(control.back))
    if (squareInput && strafe !== 0 && forward !== 0) {
      // KeyboardInput normalizes first. LocalPlayer expands toward the unit square
      // after applying input slowdowns, with a final length cap of one.
      const diagonal = float(1 / Math.sqrt(2))
      const length = Math.min(float(float(float(0.98) * scale) * float(Math.sqrt(2))), 1)
      strafe = float(strafe * diagonal * length)
      forward = float(forward * diagonal * length)
    } else {
      strafe = float(float(strafe * scale) * float(0.98))
      forward = float(float(forward * scale) * float(0.98))
    }
    return { strafe, forward }
  }

  function accelerate (entity, strafe, forward, speed) {
    const lengthSq = legacyMath
      ? float(float(strafe * strafe) + float(forward * forward))
      : strafe * strafe + forward * forward
    if (lengthSq < (legacyMath ? 1e-4 : TINY_MOVEMENT)) return
    const { sin, cos } = rotation(entity.yaw)
    const length = Math.max(1, Math.sqrt(lengthSq))
    if (legacyMath) {
      const multiplier = float(float(speed) / float(length))
      const x = float(strafe * multiplier)
      const z = float(forward * multiplier)
      entity.vel.x += float(float(x * cos) - float(z * sin))
      entity.vel.z += float(float(z * cos) + float(x * sin))
    } else {
      const x = strafe / length * float(speed)
      const z = forward / length * float(speed)
      entity.vel.x += x * cos - z * sin
      entity.vel.z += z * cos + x * sin
    }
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
    const horizontalDrag = float(groundFriction * airDrag(entity, settings.airborneInertia))
    const verticalDrag = airDrag(entity, settings.airdrag)
    let acceleration
    if (entity.onGround) {
      const friction = legacyGround ? horizontalDrag : groundFriction
      const cube = float(float(friction * friction) * friction)
      const factor = frictionAttributes && groundFriction <= 0.6
        ? 1
        : float(float(legacyGround ? 0.16277136 : 0.21600002) / cube)
      acceleration = float(movementSpeed(entity) * factor)
    } else if (entity.flying) {
      acceleration = entity.flyingSpeed * (entity.control.sprint ? 2 : 1)
    } else {
      acceleration = float(settings.airborneAcceleration) * (entity.control.sprint ? 1.3 : 1)
    }
    return { acceleration, horizontalDrag, verticalDrag }
  }

  function jump (entity, blockFactor) {
    const strength = float(attribute(entity, 'jumpStrength', 0.42))
    const boost = float(float(0.1) * (entity.jumpBoost ?? 0))
    const base = float(strength * float(blockFactor))
    const jumpPower = legacyMath ? base + boost : float(base + boost)
    if (jumpsPreserveUpwardVelocity && jumpPower <= 1e-5) return
    entity.vel.y = jumpsPreserveUpwardVelocity ? Math.max(entity.vel.y, jumpPower) : jumpPower
    if (entity.control.sprint) {
      const { sin, cos } = rotation(entity.yaw)
      entity.vel.x -= legacyMath ? float(sin * float(0.2)) : sin * 0.2
      entity.vel.z += legacyMath ? float(cos * float(0.2)) : cos * 0.2
    }
  }

  return { accelerate, airDrag, attribute, input, jump, movementSpeed, travelParameters }
}

module.exports = createPlayerMovement

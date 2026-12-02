const { Vec3 } = require('vec3')
const AABB = require('prismarine-physics/lib/aabb')

const EPSILON = 1e-7
const AXIS_METHODS = { x: 'computeOffsetX', y: 'computeOffsetY', z: 'computeOffsetZ' }
const XYZ = ['y', 'x', 'z']
const ZYX = ['y', 'z', 'x']

function scanShapes (world, bounds, visit, epsilon = 0) {
  const blockPos = new Vec3(0, 0, 0)
  const minX = Math.floor(bounds.minX)
  const maxX = Math.floor(bounds.maxX)
  const minZ = Math.floor(bounds.minZ)
  const maxZ = Math.floor(bounds.maxZ)
  const maxY = Math.floor(bounds.maxY)
  const left = bounds.minX - epsilon
  const bottom = bounds.minY - epsilon
  const front = bounds.minZ - epsilon
  const right = bounds.maxX + epsilon
  const top = bounds.maxY + epsilon
  const back = bounds.maxZ + epsilon
  // Fences and walls can extend above the block that owns their shape.
  for (blockPos.y = Math.floor(bounds.minY) - 1; blockPos.y <= maxY; blockPos.y++) {
    for (blockPos.z = minZ; blockPos.z <= maxZ; blockPos.z++) {
      for (blockPos.x = minX; blockPos.x <= maxX; blockPos.x++) {
        const block = world.getBlock(blockPos)
        if (!block?.shapes?.length) continue
        const { x, y, z } = block.position
        for (const shape of block.shapes) {
          const minX = x + shape[0]
          const minY = y + shape[1]
          const minZ = z + shape[2]
          const maxX = x + shape[3]
          const maxY = y + shape[4]
          const maxZ = z + shape[5]
          if (minX < right && minY < top && minZ < back &&
              maxX > left && maxY > bottom && maxZ > front &&
              visit(block, minX, minY, minZ, maxX, maxY, maxZ)) return true
        }
      }
    }
  }
  return false
}

const foundShape = () => true

function intersectsBlocks (world, bounds) {
  return scanShapes(world, bounds, foundShape)
}

function collisionBoxes (world, bounds) {
  const boxes = []
  scanShapes(world, bounds, (_block, minX, minY, minZ, maxX, maxY, maxZ) => {
    boxes.push(new AABB(minX, minY, minZ, maxX, maxY, maxZ))
  }, EPSILON)
  return boxes
}

function resolveAxes (start, delta, boxes, order) {
  const box = start.clone()
  const moved = new Vec3(0, 0, 0)
  for (const axis of order) {
    const method = AXIS_METHODS[axis]
    let distance = delta[axis]
    if (distance === 0) continue
    for (const obstacle of boxes) distance = obstacle[method](box, distance)
    moved[axis] = distance
    box.offset(axis === 'x' ? distance : 0, axis === 'y' ? distance : 0, axis === 'z' ? distance : 0)
  }
  return { moved, box }
}

const horizontalSquared = ({ x, z }) => x * x + z * z

function createBlockCollision (version) {
  const modernClipping = version['>=']('1.14')
  const edgesUseStepHeight = version['>=']('1.11')
  const airborneEdgeProtection = version['>=']('1.16.2')
  const modernEdges = version['>=']('1.20')
  const candidateSteps = version['>=']('1.21')
  const orderFor = ({ x, z }) => modernClipping && Math.abs(z) > Math.abs(x) ? ZYX : XYZ

  function sneakMovement (world, box, delta, grounded, stepHeight, fallDistance) {
    if ((delta.x === 0 && delta.z === 0) || (modernEdges && (stepHeight <= 0 || delta.y > 0))) return delta
    const hasSupport = (x, z, depth) => {
      if (!modernEdges) return intersectsBlocks(world, box.clone().offset(x, -depth, z))
      return intersectsBlocks(world, new AABB(
        box.minX + x + EPSILON, box.minY - depth - EPSILON, box.minZ + z + EPSILON,
        box.maxX + x - EPSILON, box.minY, box.maxZ + z - EPSILON
      ))
    }
    if (!grounded && !(airborneEdgeProtection && fallDistance < stepHeight && hasSupport(0, 0, stepHeight - fallDistance))) return delta

    const depth = edgesUseStepHeight ? stepHeight : 1
    let { x, z } = delta
    const backOff = (value) => Math.sign(value) * Math.max(0, Math.abs(value) - 0.05)
    while (x !== 0 && !hasSupport(x, 0, depth)) x = backOff(x)
    while (z !== 0 && !hasSupport(0, z, depth)) z = backOff(z)
    while (x !== 0 && z !== 0 && !hasSupport(x, z, depth)) {
      x = backOff(x)
      z = backOff(z)
    }
    return x === delta.x && z === delta.z ? delta : new Vec3(x, delta.y, z)
  }

  function tryCandidateSteps (world, start, delta, direct, stepHeight, landed) {
    const groundY = landed ? direct.moved.y : 0
    const grounded = start.clone().offset(0, groundY, 0)
    const bounds = grounded.clone().extend(delta.x, stepHeight, delta.z)
    if (!landed) bounds.extend(0, -1e-5, 0)
    const boxes = collisionBoxes(world, bounds)
    const heights = new Set()
    const rejectedHeight = Math.fround(direct.moved.y)
    for (const box of boxes) {
      for (const y of [box.minY, box.maxY]) {
        const height = Math.fround(y - grounded.minY)
        if (height >= 0 && height <= stepHeight && height !== rejectedHeight) heights.add(height)
      }
    }
    for (const height of Array.from(heights).sort((a, b) => a - b)) {
      const trial = new Vec3(delta.x, height, delta.z)
      const step = resolveAxes(grounded, trial, boxes, orderFor(trial))
      if (horizontalSquared(step.moved) > horizontalSquared(direct.moved)) {
        step.moved.y += groundY
        return step
      }
    }
    return direct
  }

  function tryFullStep (world, start, delta, direct, height) {
    const across = new Vec3(delta.x, 0, delta.z)
    const up = new Vec3(0, height, 0)
    const swept = start.clone().extend(delta.x, 0, delta.z)
    const boxes = collisionBoxes(world, swept.clone().extend(0, height, 0))
    let step = resolveAxes(start, across.plus(up), boxes, orderFor(across))
    const clearance = resolveAxes(swept, up, boxes, XYZ).moved.y
    const alternative = resolveAxes(start.clone().offset(0, clearance, 0), across, boxes, orderFor(across))
    if (horizontalSquared(alternative.moved) > horizontalSquared(step.moved)) {
      alternative.moved.y = clearance
      step = alternative
    }
    if (horizontalSquared(step.moved) <= horizontalSquared(direct.moved)) return direct

    const descent = (modernClipping ? delta.y : 0) - step.moved.y
    const down = resolveAxes(step.box, new Vec3(0, descent, 0), boxes, XYZ)
    step.moved.y += down.moved.y
    return { moved: step.moved, box: down.box }
  }

  function clip (world, start, delta, grounded = false, stepHeight = 0) {
    if (delta.x === 0 && delta.y === 0 && delta.z === 0) return { moved: delta, box: start }
    const bounds = start.clone().extend(delta.x, delta.y, delta.z)
    const direct = resolveAxes(start, delta, collisionBoxes(world, bounds), orderFor(delta))
    const landed = delta.y < 0 && delta.y !== direct.moved.y
    const hitSide = delta.x !== direct.moved.x || delta.z !== direct.moved.z
    if (stepHeight <= 0 || !(grounded || landed) || !hitSide) return direct
    return candidateSteps
      ? tryCandidateSteps(world, start, delta, direct, stepHeight, landed)
      : tryFullStep(world, start, delta, direct, stepHeight)
  }

  return { clip, sneakMovement }
}

function findSupportingBlock (world, box, pos) {
  const contact = new AABB(box.minX, box.minY - EPSILON, box.minZ, box.maxX, box.minY, box.maxZ)
  let support = null
  let closest = Infinity
  scanShapes(world, contact, (block) => {
    const { x, y, z } = block.position
    const distance = (x + 0.5 - pos.x) ** 2 + (y + 0.5 - pos.y) ** 2 + (z + 0.5 - pos.z) ** 2
    if (distance < closest) {
      closest = distance
      support = block
    }
  })
  return support
}

module.exports = { createBlockCollision, findSupportingBlock, intersectsBlocks }

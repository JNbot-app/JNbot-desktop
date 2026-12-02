// Block collisions as vanilla computes them (Entity.collide, Shapes.collide, VoxelShape.collideX).
// Boxes are plain [minX, minY, minZ, maxX, maxY, maxZ] arrays; `blocks.at(x, y, z)` returns a block with `shapes`.
const EPSILON = 1e-7
const STEP_DOWN = Math.fround(-1e-5)
const X = 0
const Y = 1
const Z = 2
const ORDER_XZ = [Y, X, Z]
const ORDER_ZX = [Y, Z, X]

const box = (minX, minY, minZ, maxX, maxY, maxZ) => [minX, minY, minZ, maxX, maxY, maxZ]
const offset = (b, x, y, z) => box(b[0] + x, b[1] + y, b[2] + z, b[3] + x, b[4] + y, b[5] + z)
/** AABB.expandTowards */
function expandTowards (b, x, y, z) {
  const out = b.slice()
  if (x < 0) out[0] += x; else if (x > 0) out[3] += x
  if (y < 0) out[1] += y; else if (y > 0) out[4] += y
  if (z < 0) out[2] += z; else if (z > 0) out[5] += z
  return out
}

const isFullCube = (s) => s[0] === 0 && s[1] === 0 && s[2] === 0 && s[3] === 1 && s[4] === 1 && s[5] === 1

/**
 * Calls visit(block, x, y, z, shapeBox) for every block shape box that overlaps `bounds` (strictly, like BlockCollisions).
 * The layer below is scanned too: fences and walls reach into the block above. Stops when visit returns true.
 * Blocks come in Cursor3D order (z, then y, then x): Shapes.collide zeroes a distance below 1e-7 between blocks, so order matters.
 */
function scanShapes (blocks, bounds, visit) {
  const [left, bottom, front, right, top, back] = bounds
  const minX = Math.floor(left)
  const maxX = Math.floor(right)
  const minY = Math.floor(bottom) - 1
  const maxY = Math.floor(top)
  const maxZ = Math.floor(back)
  for (let z = Math.floor(front); z <= maxZ; z++) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const block = blocks.at(x, y, z)
        const shapes = block?.shapes
        if (!shapes?.length) continue
        // A full cube is tested with AABB.intersects; other shapes with Shapes.joinIsNotEmpty, which merges coordinates closer than 1e-7
        const margin = shapes.length === 1 && isFullCube(shapes[0]) ? 0 : EPSILON
        for (const shape of shapes) {
          if (x + shape[0] < right - margin && y + shape[1] < top - margin && z + shape[2] < back - margin &&
              x + shape[3] > left + margin && y + shape[4] > bottom + margin && z + shape[5] > front + margin &&
              visit(block, x, y, z, shape)) return true
        }
      }
    }
  }
  return false
}

const foundShape = () => true

/** Level.noCollision, negated */
function intersectsBlocks (blocks, bounds) {
  return scanShapes(blocks, bounds, foundShape)
}

/** The collision shape of every block touching `bounds`, one list of world boxes per block (a VoxelShape each). */
function collisionShapes (blocks, bounds) {
  const shapes = []
  scanShapes(blocks, bounds, (block, x, y, z) => {
    const last = shapes[shapes.length - 1]
    if (last?.block === block && last.x === x && last.y === y && last.z === z) return false
    const boxes = block.shapes.map((s) => box(x + s[0], y + s[1], z + s[2], x + s[3], y + s[4], z + s[5]))
    boxes.block = block
    boxes.x = x
    boxes.y = y
    boxes.z = z
    shapes.push(boxes)
    return false
  })
  return shapes
}

/** VoxelShape.collide for one block: how far `entity` can move along `axis`, within the 1e-7 tolerances. */
function collideShape (boxes, axis, entity, distance) {
  const a2 = axis === X ? Y : X
  const a3 = axis === Z ? Y : Z
  const low = entity[axis]
  const high = entity[axis + 3]
  for (const b of boxes) {
    // perpendicular overlap, ignoring contact closer than 1e-7
    if (!(b[a2 + 3] > entity[a2] + EPSILON && b[a2] <= entity[a2 + 3] - EPSILON &&
          b[a3 + 3] > entity[a3] + EPSILON && b[a3] <= entity[a3 + 3] - EPSILON)) continue
    if (distance > 0) {
      if (b[axis] > high - EPSILON) distance = Math.min(distance, b[axis] - high)
    } else if (b[axis + 3] <= low + EPSILON) {
      distance = Math.max(distance, b[axis + 3] - low)
    }
  }
  return distance
}

/** Shapes.collide */
function collideAxis (shapes, axis, entity, distance) {
  for (const boxes of shapes) {
    if (Math.abs(distance) < EPSILON) return 0
    distance = collideShape(boxes, axis, entity, distance)
  }
  return distance
}

/** Direction.axisStepOrder */
const orderFor = (move) => Math.abs(move[X]) < Math.abs(move[Z]) ? ORDER_ZX : ORDER_XZ

/** Entity.collideWithShapes: returns the allowed movement as [x, y, z]. */
function collideWithShapes (move, start, shapes) {
  if (!shapes.length) return move.slice()
  const moved = [0, 0, 0]
  for (const axis of orderFor(move)) {
    if (move[axis] === 0) continue
    moved[axis] = collideAxis(shapes, axis, offset(start, moved[X], moved[Y], moved[Z]), move[axis])
  }
  return moved
}

const horizontalSquared = (v) => v[X] * v[X] + v[Z] * v[Z]

function createBlockCollision (version) {
  const modernClipping = version['>=']('1.14')
  const edgesUseStepHeight = version['>=']('1.11')
  const airborneEdgeProtection = version['>=']('1.16.2')
  const modernEdges = version['>=']('1.20')
  const candidateSteps = version['>=']('1.21')

  /** Player.maybeBackOffFromEdge */
  function sneakMovement (blocks, start, move, grounded, stepHeight, fallDistance) {
    if ((move[X] === 0 && move[Z] === 0) || (modernEdges && move[Y] > 0)) return move
    const canFall = (x, z, depth) => !intersectsBlocks(blocks, modernEdges
      ? box(start[0] + EPSILON + x, start[1] - depth - EPSILON, start[2] + EPSILON + z, start[3] - EPSILON + x, start[1], start[5] - EPSILON + z)
      : offset(start, x, -depth, z))
    if (!grounded && !(airborneEdgeProtection && fallDistance < stepHeight && !canFall(0, 0, stepHeight - fallDistance))) return move

    const depth = edgesUseStepHeight ? stepHeight : 1
    let x = move[X]
    let z = move[Z]
    const stepX = Math.sign(x) * 0.05
    const stepZ = Math.sign(z) * 0.05
    while (x !== 0 && canFall(x, 0, depth)) {
      if (Math.abs(x) <= 0.05) { x = 0; break }
      x -= stepX
    }
    while (z !== 0 && canFall(0, z, depth)) {
      if (Math.abs(z) <= 0.05) { z = 0; break }
      z -= stepZ
    }
    while (x !== 0 && z !== 0 && canFall(x, z, depth)) {
      if (Math.abs(x) <= 0.05) x = 0; else x -= stepX
      if (Math.abs(z) <= 0.05) z = 0; else z -= stepZ
    }
    return x === move[X] && z === move[Z] ? move : [x, move[Y], z]
  }

  /** 1.21+ Entity.collide: try every height a nearby shape offers, lowest first. */
  function stepUpCandidates (blocks, start, move, direct, stepHeight, landed) {
    const ground = landed ? offset(start, 0, direct[Y], 0) : start
    let bounds = expandTowards(ground, move[X], stepHeight, move[Z])
    if (!landed) bounds = expandTowards(bounds, 0, STEP_DOWN, 0)
    const shapes = collisionShapes(blocks, bounds)
    const rejected = Math.fround(direct[Y])
    const heights = new Set()
    for (const boxes of shapes) {
      for (const b of boxes) {
        for (const y of [b[1], b[4]]) {
          const height = Math.fround(y - ground[1])
          if (height >= 0 && height !== rejected && height <= stepHeight) heights.add(height)
        }
      }
    }
    for (const height of Array.from(heights).sort((a, b) => a - b)) {
      const step = collideWithShapes([move[X], height, move[Z]], ground, shapes)
      if (horizontalSquared(step) > horizontalSquared(direct)) {
        step[Y] -= start[1] - ground[1]
        return step
      }
    }
    return direct
  }

  /** Pre-1.21 Entity.collide: step the full height, then settle back down. */
  function stepUpFull (blocks, start, move, direct, height) {
    const across = [move[X], 0, move[Z]]
    const swept = expandTowards(start, move[X], 0, move[Z])
    const shapes = collisionShapes(blocks, expandTowards(swept, 0, height, 0))
    let step = collideWithShapes([move[X], height, move[Z]], start, shapes)
    const clearance = collideWithShapes([0, height, 0], swept, shapes)[Y]
    if (clearance < height) {
      const alternative = collideWithShapes(across, offset(start, 0, clearance, 0), shapes)
      if (horizontalSquared(alternative) > horizontalSquared(step)) step = [alternative[X], clearance, alternative[Z]]
    }
    if (horizontalSquared(step) <= horizontalSquared(direct)) return direct
    const descent = (modernClipping ? move[Y] : 0) - step[Y]
    step[Y] += collideWithShapes([0, descent, 0], offset(start, step[X], step[Y], step[Z]), shapes)[Y]
    return step
  }

  /** Entity.collide: the movement allowed from box `start`, as [x, y, z]. */
  function clip (blocks, start, move, grounded = false, stepHeight = 0) {
    if (move[X] === 0 && move[Y] === 0 && move[Z] === 0) return move.slice()
    const direct = collideWithShapes(move, start, collisionShapes(blocks, expandTowards(start, move[X], move[Y], move[Z])))
    const landed = move[Y] < 0 && move[Y] !== direct[Y]
    const hitSide = move[X] !== direct[X] || move[Z] !== direct[Z]
    if (stepHeight <= 0 || !(grounded || landed) || !hitSide) return direct
    return candidateSteps
      ? stepUpCandidates(blocks, start, move, direct, stepHeight, landed)
      : stepUpFull(blocks, start, move, direct, stepHeight)
  }

  return { clip, sneakMovement }
}

/** CollisionGetter.findSupportingBlock: the closest block (by center) whose shape touches `bounds`; ties go to the highest position. */
function findSupportingBlock (blocks, bounds, pos) {
  let support = null
  let closest = Infinity
  scanShapes(blocks, bounds, (block, x, y, z) => {
    const dx = x + 0.5 - pos.x
    const dy = y + 0.5 - pos.y
    const dz = z + 0.5 - pos.z
    const distance = dx * dx + dy * dy + dz * dz
    if (distance < closest || (distance === closest && support && compareBlockPos(support, x, y, z) < 0)) {
      closest = distance
      support = { block, x, y, z }
    }
    return false
  })
  return support
}

/** Vec3i.compareTo: y, then z, then x */
const compareBlockPos = (a, x, y, z) => a.y !== y ? a.y - y : a.z !== z ? a.z - z : a.x - x

module.exports = { box, offset, expandTowards, createBlockCollision, findSupportingBlock, intersectsBlocks, scanShapes }

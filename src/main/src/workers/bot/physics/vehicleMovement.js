const { toNotchianYaw } = require('mineflayer/lib/conversions')

const MINECART = /(?:^|_)minecart$|^Minecart/
const HORSE = /^(?:horse|donkey|mule|skeleton_horse|zombie_horse)$/

function createVehicleMovement (version) {
  if (version.minecraftVersion === '1.21.11') {
    return {
      positionRider (rider, vehicle) {
        if (!MINECART.test(vehicle.name)) return false
        const { x, y, z } = vehicle.position
        rider.position.set(x, y + 0.1875 - 0.6, z)
        return true
      }
    }
  }
  const seats116 = version['>=']('1.16') && version['<']('1.17')
  if (version.version !== 47 && !seats116) return {}

  let cart
  let target
  let position
  let remaining = 0

  function resetRider () {
    cart = undefined
  }

  function positionRider (rider, vehicle) {
    const { name, position: server } = vehicle
    if (MINECART.test(name)) {
      if (cart !== vehicle) {
        cart = vehicle
        target = server.clone()
        position = server.clone()
        remaining = 0
      } else if (!target.equals(server)) {
        target.update(server)
        // The client packet listener supplies three ticks, and AbstractMinecart adds two.
        remaining = 5
      }
      if (remaining > 0) {
        position.translate(
          (target.x - position.x) / remaining,
          (target.y - position.y) / remaining,
          (target.z - position.z) / remaining
        )
        remaining--
      }
      rider.position.set(position.x, position.y - 0.35, position.z)
      return true
    }
    if (!seats116) return false
    if (HORSE.test(name) && vehicle.height > 0) {
      rider.position.set(server.x, server.y + Math.fround(vehicle.height) * 0.75 - 0.35, server.z)
      return true
    }
    if (name !== 'boat') return false

    const passengers = vehicle.passengers
    let x = server.x
    let z = server.z
    if (passengers.length > 1) {
      const offset = Math.fround(passengers[0] === rider ? 0.2 : -0.6)
      const yaw = toNotchianYaw(vehicle.yaw) * Math.PI / 180
      x -= offset * Math.sin(yaw)
      z += offset * Math.cos(yaw)
    }
    rider.position.set(x, server.y + Math.fround(-0.45), z)
    return true
  }

  function controlsVehicle (rider, vehicle) {
    return seats116 && vehicle?.passengers[0] === rider && (vehicle.name === 'boat' || HORSE.test(vehicle.name))
  }

  return { positionRider, resetRider, controlsVehicle }
}

module.exports = createVehicleMovement

// Vanilla Mth trigonometry. Movement, jumps and the look vector all use its 65536-entry sine table, not Math.sin.
const float = Math.fround

const SIN = new Float32Array(65536)
for (let i = 0; i < SIN.length; i++) SIN[i] = Math.sin(i * Math.PI * 2 / 65536)

const DEG_TO_RAD = float(Math.PI / 180)
const PI = float(Math.PI)
const FLOAT_SCALE = float(10430.378)
const DOUBLE_SCALE = 10430.378350470453

/**
 * Until 1.21.10 Mth.sin takes a float and scales it in float math; 1.21.11 takes a double.
 * Every caller passes `float degrees * (float)(PI / 180)`, so both take the angle in degrees.
 */
function createTrig (version) {
  const doubleIndex = version['>=']('1.21.11')
  const radians = (degrees) => float(float(degrees) * DEG_TO_RAD)
  if (doubleIndex) {
    return {
      radians,
      sin: (degrees) => SIN[Math.trunc(radians(degrees) * DOUBLE_SCALE) & 65535],
      cos: (degrees) => SIN[Math.trunc(radians(degrees) * DOUBLE_SCALE + 16384) & 65535],
    }
  }
  const sinOf = (radians) => SIN[Math.trunc(float(radians * FLOAT_SCALE)) & 65535]
  const cosOf = (radians) => SIN[Math.trunc(float(float(radians * FLOAT_SCALE) + 16384)) & 65535]
  const trig = {
    radians,
    sin: (degrees) => sinOf(radians(degrees)),
    cos: (degrees) => cosOf(radians(degrees)),
  }
  if (version['<']('1.9')) {
    // 1.8 Entity.moveFlying converts with `yaw * (float)Math.PI / 180.0F`
    const moveRadians = (degrees) => float(float(float(degrees) * PI) / 180)
    trig.moveSin = (degrees) => sinOf(moveRadians(degrees))
    trig.moveCos = (degrees) => cosOf(moveRadians(degrees))
  }
  return trig
}

module.exports = { createTrig }

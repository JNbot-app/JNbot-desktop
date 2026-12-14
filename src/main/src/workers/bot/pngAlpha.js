// Decodes the alpha channel of a PNG (non-interlaced, any colour type), enough to measure
// font glyphs the way the game does: by their rightmost non-transparent column.
const zlib = require('zlib');

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** @returns {{ width: number, height: number, alpha: Uint8Array } | null} null when unsupported */
function pngAlpha(data) {
  if (data.length < 33 || data.readUInt32BE(12) !== 0x49484452) return null;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const depth = data[24];
  const colorType = data[25];
  const channels = CHANNELS[colorType];
  if (!channels || data[28] !== 0) return null; // Interlaced

  const idat = [];
  let transparency = null;
  for (let p = 8; p + 8 <= data.length; ) {
    const length = data.readUInt32BE(p);
    const type = data.toString('latin1', p + 4, p + 8);
    const chunk = data.subarray(p + 8, p + 8 + length);
    if (type === 'IDAT') idat.push(chunk);
    else if (type === 'tRNS') transparency = chunk;
    else if (type === 'IEND') break;
    p += 12 + length;
  }
  let raw;
  try {
    // Skip the zlib header and checksum: packs often have a wrong one, which the game ignores
    raw = zlib.inflateRawSync(Buffer.concat(idat).subarray(2), {
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
    });
  } catch {
    return null;
  }

  const bitsPerPixel = depth * channels;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const alpha = new Uint8Array(width * height);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? line[i - bpp] : 0;
      const up = previous[i];
      const upLeft = i >= bpp ? previous[i - bpp] : 0;
      if (filter === 1) line[i] += left;
      else if (filter === 2) line[i] += up;
      else if (filter === 3) line[i] += (left + up) >> 1;
      else if (filter === 4) line[i] += paeth(left, up, upLeft);
    }
    for (let x = 0; x < width; x++) {
      let value;
      if (colorType === 6 || colorType === 4) {
        // Alpha is the last channel; 16-bit samples are big-endian, the high byte is enough
        value = line[((x + 1) * channels - 1) * (depth >> 3)];
      } else if (colorType === 3) {
        const index = depth === 8 ? line[x] : (line[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        value = transparency && index < transparency.length ? transparency[index] : 255;
      } else {
        value = 255; // Grey or RGB without alpha (a tRNS colour key is ignored)
      }
      alpha[y * width + x] = value;
    }
    previous = line;
  }
  return { width, height, alpha };
}

module.exports = { pngAlpha };

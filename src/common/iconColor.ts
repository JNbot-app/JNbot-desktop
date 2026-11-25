/**
 * The most saturated colour of an image's pixels, as hex — used to tint a
 * profile after its icon. `px` holds 4 bytes per pixel, red first unless `bgra`.
 */
export function saturatedColor(px: ArrayLike<number>, bgra = false): string | undefined {
  const [ri, bi] = bgra ? [2, 0] : [0, 2];
  let r = 0, g = 0, b = 0, total = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const max = Math.max(px[i], px[i + 1], px[i + 2]);
    const min = Math.min(px[i], px[i + 1], px[i + 2]);
    const weight = ((max - min) / 255) ** 2;
    r += px[i + ri] * weight;
    g += px[i + 1] * weight;
    b += px[i + bi] * weight;
    total += weight;
  }
  if (total < 1) return undefined;
  const hex = (v: number) => Math.round(v / total).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

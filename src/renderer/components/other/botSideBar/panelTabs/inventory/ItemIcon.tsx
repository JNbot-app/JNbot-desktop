import type { FC } from 'react';
import sprite from '../../../../../assets/items/items.webp';
import iconMap from '../../../../../assets/items/items.json';

const { size: TILE, columns, rows, icons } = iconMap as {
  size: number;
  columns: number;
  rows: number;
  icons: Record<string, number>;
};

/** Sprite tile of an item or block name (with or without `minecraft:`). */
export const itemIconIndex = (name?: string) =>
  name ? icons[name.replace(/^minecraft:/, '')] : undefined;

/** Item icon (Faithful 32x textures) drawn from the shared item sprite. */
const ItemIcon: FC<{ name?: string; size: number; alt?: string }> = ({ name, size, alt }) => {
  const index = itemIconIndex(name);
  if (index === undefined) return null;
  const scale = size / TILE;
  return (
    <span
      role="img"
      aria-label={alt ?? name}
      style={{
        display: 'inline-block',
        flexShrink: 0,
        width: size,
        height: size,
        backgroundImage: `url(${sprite})`,
        backgroundSize: `${columns * size}px ${rows * size}px`,
        backgroundPosition: `${-(index % columns) * TILE * scale}px ${-Math.floor(index / columns) * TILE * scale}px`,
        imageRendering: 'pixelated',
      }}
    />
  );
};

export default ItemIcon;

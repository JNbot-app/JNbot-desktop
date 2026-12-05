import React, { forwardRef, useEffect, useState } from 'react';
import ItemIcon from '../../other/botSideBar/panelTabs/inventory/ItemIcon';
import { mix } from '../../mcLauncher/scenes';

/** World units per skin pixel. */
export const P = 2;

type Size = [w: number, h: number, d: number];
type Face = 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom';
/** An armor slot (0 helmet … 3 boots) covering face rows `from` to `to`. */
type Cover = [slot: number, from: number, to: number];

type BoxDef = {
  className: string;
  /** Top-left in the front view, in skin pixels. */
  at: [x: number, y: number];
  size: Size;
  uv: [number, number];
  /** Outer layer, if the skin has one. */
  over?: [number, number];
  armor: Cover[];
  /** Armor slot covering the top face. */
  cap?: number;
};

// The bottom shows when a bot sits, under its legs.
const FACES: Face[] = ['front', 'back', 'right', 'left', 'top', 'bottom'];
/** Light from the front and above, like the game's item renders. */
const SHADE: Record<Face, number> = { front: 0, top: 0, right: 0.2, left: 0.2, back: 0.32, bottom: 0.4 };

const faceRect = ([u, v]: [number, number], [w, h, d]: Size, face: Face): [number, number, number, number] =>
  ({
    top: [u + d, v, w, d],
    bottom: [u + d + w, v, w, d],
    right: [u, v + d, d, h],
    front: [u + d, v + d, w, h],
    left: [u + d + w, v + d, d, h],
    back: [u + 2 * d + w, v + d, w, h],
  })[face] as [number, number, number, number];

const faceTransform = ([w, h, d]: Size, face: Face) =>
  ({
    front: `translateZ(${(d / 2) * P}px)`,
    back: `rotateY(180deg) translateZ(${(d / 2) * P}px)`,
    right: `rotateY(-90deg) translateZ(${(w / 2) * P}px)`,
    left: `rotateY(90deg) translateZ(${(w / 2) * P}px)`,
    top: `rotateX(90deg) translateZ(${(h / 2) * P}px)`,
    bottom: `rotateX(-90deg) translateZ(${(h / 2) * P}px)`,
  })[face];

/** Armor colour per material: the item id before its slot, e.g. `diamond` in `diamond_helmet`. */
const MATERIAL: Record<string, string> = {
  leather: '#9a5e34',
  chainmail: '#8c9096',
  iron: '#d4d6d8',
  golden: '#f2cf3c',
  copper: '#c8703c',
  diamond: '#43d6cc',
  netherite: '#4a4248',
  turtle: '#4f9a3c',
};
const materialOf = (item: string | null | undefined) => (item ? MATERIAL[item.slice(0, item.lastIndexOf('_'))] : undefined);

/** Armor pixels on one face, as [slot, x, y, w, h]. The helmet leaves the face free. */
const coverOf = (box: BoxDef, face: Face, w: number, h: number): [number, number, number, number, number][] => {
  if (face === 'top') return box.cap === undefined ? [] : [[box.cap, 0, 0, w, h]];
  // The bottom is covered by whatever reaches the box's last row (boots, leggings).
  if (face === 'bottom') return box.armor.filter(([, , to]) => to === box.size[1]).map(([slot]) => [slot, 0, 0, w, h]);
  if (box.className === 'jn-head')
    return face === 'front' ? [[0, 0, 0, 8, 2], [0, 0, 2, 1, 4], [0, 7, 2, 1, 4]] : [[0, 0, 0, w, face === 'back' ? 7 : 5]];
  return box.armor.map(([slot, from, to]) => [slot, 0, from, w, to - from]);
};

/**
 * The skin's layout: old 64×32 skins lack left limbs and outer layers, slim skins
 * have 3-pixel arms. Like the game, an old skin's hat counts only when some of it
 * is see-through; many fill it solid black.
 */
type Layout = { legacy: boolean; slim: boolean; hat: boolean };
const CLASSIC: Layout = { legacy: false, slim: false, hat: true };
const alphaAt = (img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx?.drawImage(img, x, y, w, h, 0, 0, w, h);
  return ctx?.getImageData(0, 0, w, h).data.filter((_, i) => i % 4 === 3) ?? [];
};
const layouts = new Map<string, Promise<Layout>>();
const loadLayout = (url: string) => {
  let layout = layouts.get(url);
  if (!layout) {
    layout = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const legacy = img.naturalHeight === 32;
        try {
          resolve(
            legacy
              ? { legacy, slim: false, hat: alphaAt(img, 32, 0, 32, 16).some((a) => a < 255) }
              : { legacy, slim: alphaAt(img, 54, 20, 1, 1)[0] === 0, hat: true },
          );
        } catch {
          // A tainted canvas: draw it as a classic skin.
          resolve({ ...CLASSIC, legacy });
        }
      };
      img.onerror = () => resolve(CLASSIC);
      img.src = url;
    });
    layouts.set(url, layout);
  }
  return layout;
};

const useLayout = (url: string) => {
  const [layout, setLayout] = useState<Layout>(CLASSIC);
  useEffect(() => {
    let live = true;
    loadLayout(url).then((l) => live && setLayout(l));
    return () => {
      live = false;
    };
  }, [url]);
  return layout;
};

const boxesFor = ({ legacy, slim, hat }: Layout): BoxDef[] => {
  const arm = slim ? 3 : 4;
  const torso: Cover[] = [[1, 0, 10], [2, 10, 12]];
  const sleeve: Cover[] = [[1, 0, 4]];
  const leg: Cover[] = [[2, 0, 7], [3, 8, 12]];
  return [
    { className: 'jn-head', at: [4, 0], size: [8, 8, 8], uv: [0, 0], over: hat ? [32, 0] : undefined, armor: [], cap: 0 },
    { className: 'jn-torso', at: [4, 8], size: [8, 12, 4], uv: [16, 16], over: [16, 32], armor: torso, cap: 1 },
    { className: 'jn-arm jn-arm-r', at: [4 - arm, 8], size: [arm, 12, 4], uv: [40, 16], over: [40, 32], armor: sleeve, cap: 1 },
    { className: 'jn-arm jn-arm-l', at: [12, 8], size: [arm, 12, 4], uv: legacy ? [40, 16] : [32, 48], over: legacy ? [40, 32] : [48, 48], armor: sleeve, cap: 1 },
    { className: 'jn-leg jn-leg-r', at: [4, 20], size: [4, 12, 4], uv: [0, 16], over: [0, 32], armor: leg },
    { className: 'jn-leg jn-leg-l', at: [8, 20], size: [4, 12, 4], uv: legacy ? [0, 16] : [16, 48], over: legacy ? [0, 32] : [0, 48], armor: leg },
  ];
};

const Box: React.FC<{ box: BoxDef; skin: string; armor?: (string | null)[]; children?: React.ReactNode }> = ({ box, skin, armor, children }) => {
  const [w, h, d] = box.size;
  return (
    <div className={`jn-box ${box.className}`} style={{ left: box.at[0] * P, top: box.at[1] * P, width: w * P, height: h * P }}>
      {FACES.map((face) => {
        const [u, v, fw, fh] = faceRect(box.uv, box.size, face);
        const shade = SHADE[face];
        const layers = [[u, v], ...(box.over ? [faceRect(box.over, box.size, face)] : [])].reverse();
        return (
          <div
            key={face}
            className="jn-face"
            style={{
              left: face === 'right' || face === 'left' ? ((w - d) / 2) * P : 0,
              top: face === 'top' || face === 'bottom' ? ((h - d) / 2) * P : 0,
              width: fw * P,
              height: fh * P,
              transform: faceTransform(box.size, face),
              backgroundImage: [shade && `linear-gradient(rgb(0 0 0 / ${shade}), rgb(0 0 0 / ${shade}))`, ...layers.map(() => `url(${skin})`)].filter(Boolean).join(', '),
              backgroundSize: [shade && '100% 100%', ...layers.map(() => `${64 * P}px auto`)].filter(Boolean).join(', '),
              backgroundPosition: [shade && '0 0', ...layers.map(([x, y]) => `${-x * P}px ${-y * P}px`)].filter(Boolean).join(', '),
            }}
          >
            {coverOf(box, face, fw, fh).map(([slot, x, y, cw, ch], i) => {
              const color = materialOf(armor?.[slot]);
              return color ? (
                <i key={i} className="jn-plate" style={{ left: x * P, top: y * P, width: cw * P, height: ch * P, background: mix(color, '#000000', shade) }} />
              ) : null;
            })}
          </div>
        );
      })}
      {children}
    </div>
  );
};

/**
 * A Minecraft player in CSS 3D, cut from its skin: six boxes that turn, look
 * around, swing and sit with GPU transforms only. The forwarded ref is the
 * model root; its `transform` (tilt and turn) and classes are set from outside.
 */
const BotModel = forwardRef<HTMLDivElement, { username: string; armor?: (string | null)[]; held?: string }>(({ username, armor, held }, ref) => {
  const skin = `https://crafthead.net/skin/${encodeURIComponent(username)}`;
  const boxes = boxesFor(useLayout(skin));
  return (
    <div ref={ref} className="jn-model">
      <div className="jn-pose">
        {boxes.map((box) => (
          <Box key={box.className} box={box} skin={skin} armor={armor}>
            {box.className === 'jn-arm jn-arm-r' && held && (
              <span className="jn-held">
                <ItemIcon name={held} size={10 * P} />
              </span>
            )}
          </Box>
        ))}
      </div>
    </div>
  );
});

export default BotModel;

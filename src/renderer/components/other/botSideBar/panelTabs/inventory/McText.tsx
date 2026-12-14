import type { CSSProperties } from 'react';
import React, { useMemo } from 'react';
import { Tooltip } from 'antd';
import type { GlyphPiece, McRun, Piece, TextPiece } from '../../../../../../common/mcText';
import { LINE_HEIGHT, layoutText, lineLeft } from '../../../../../../common/mcText';
import AnsiText from '../../../../common/AnsiText';
import type { McFonts } from './useMcFonts';

type Click = NonNullable<McRun['click']>;

interface McTextProps {
  runs: McRun[];
  fonts: McFonts;
  /** Screen pixels per GUI pixel */
  scale: number;
  /** Width in GUI pixels the lines are centred in; the widest line when missing */
  width?: number;
  /** Wrap lines wider than `width` */
  wrap?: boolean;
  onClick?: (click: Click) => void;
  className?: string;
  style?: CSSProperties;
}

const WHITE = '#FFFFFF';

/** Vanilla's shadow: the text colour at a quarter brightness. */
function shadowOf(run: McRun) {
  if (run.shadow !== undefined) return run.shadow;
  const rgb = parseInt((run.color ?? WHITE).slice(1), 16);
  const quarter = (shift: number) => ((rgb >> shift) & 0xfc) >> 2;
  return `rgb(${quarter(16)}, ${quarter(8)}, ${quarter(0)})`;
}

function textStyle(piece: TextPiece, top: number, s: number): CSSProperties {
  const { run } = piece;
  const color = run.color ?? WHITE;
  const shadow = shadowOf(run);
  // Bold draws every character again one pixel to the right
  const layers = [
    ...(run.bold ? [`${s}px 0 ${color}`] : []),
    ...(shadow ? [`${s}px ${s}px ${shadow}`] : []),
    ...(shadow && run.bold ? [`${2 * s}px ${s}px ${shadow}`] : []),
  ];
  // Minecraftia: 8 font pixels per em; in a 9 pixel line its glyphs start 2 pixels above the box
  const px = (s * piece.height) / 8;
  return {
    top: Math.round((top + 7 - piece.ascent) * s + 2 * px),
    fontSize: 8 * px,
    lineHeight: `${9 * px}px`,
    wordSpacing: 2 * px, // Vanilla spaces are 4 pixels, Minecraftia's 2
    letterSpacing: run.bold ? s : undefined,
    color,
    fontStyle: run.italic ? 'italic' : undefined,
    textDecoration:
      [run.underlined && 'underline', run.strikethrough && 'line-through']
        .filter(Boolean)
        .join(' ') || undefined,
    textShadow: layers.join(', ') || undefined,
  };
}

/** Edges snap to whole pixels, so glyphs that meet leave no seams at fractional scales. */
function glyphStyle(
  piece: GlyphPiece,
  left: number,
  top: number,
  s: number,
  fonts: McFonts,
): CSSProperties {
  const { glyph, run } = piece;
  const texture = fonts.textures.get(glyph.t);
  if (!texture) return { display: 'none' };
  const k = (s * glyph.height) / glyph.h;
  const image = {
    url: `url(${texture.url})`,
    size: `${texture.width * k}px ${texture.height * k}px`,
    position: `${-glyph.x * k}px ${-glyph.y * k}px`,
  };
  const shadow = shadowOf(run);
  // The game multiplies glyph textures by the text colour
  const tint = run.color && run.color !== WHITE;
  return {
    left: Math.round(left * s),
    top: Math.round((top + 7 - glyph.ascent) * s),
    width: Math.round((left + piece.width) * s) - Math.round(left * s),
    height: Math.round(glyph.height * s),
    backgroundImage: image.url,
    backgroundSize: image.size,
    backgroundPosition: image.position,
    backgroundRepeat: 'no-repeat',
    imageRendering: 'pixelated',
    filter: shadow ? `drop-shadow(${s}px ${s}px 0 ${shadow})` : undefined,
    ...(tint && {
      backgroundColor: run.color,
      backgroundBlendMode: 'multiply',
      WebkitMaskImage: image.url,
      WebkitMaskSize: image.size,
      WebkitMaskPosition: image.position,
      WebkitMaskRepeat: 'no-repeat',
    }),
  };
}

/** Text drawn like the game does, including resource pack glyphs and their spacing. */
const McText: React.FC<McTextProps> = ({
  runs,
  fonts,
  scale: s,
  width,
  wrap,
  onClick,
  className,
  style,
}) => {
  const lines = useMemo(
    () => layoutText(runs, fonts.glyphs, wrap ? width : undefined, fonts.charWidth),
    [runs, fonts, wrap, width],
  );
  const boxWidth = width ?? Math.max(0, ...lines.map((line) => line.width));

  const renderPiece = (piece: Piece, left: number, top: number, key: number) => {
    const { run } = piece;
    const click = onClick && run.click;
    const element = (
      <span
        key={key}
        className={piece.kind === 'text' ? 'mc-text-piece mc-font' : 'mc-text-piece'}
        style={{
          left: Math.round((left + piece.x) * s),
          cursor: click ? 'pointer' : undefined,
          ...(piece.kind === 'text'
            ? textStyle(piece, top, s)
            : glyphStyle(piece, left + piece.x, top, s, fonts)),
        }}
        onClick={click ? () => onClick(run.click!) : undefined}
      >
        {piece.kind === 'text' ? piece.text : null}
      </span>
    );
    return run.hover ? (
      <Tooltip key={key} title={<AnsiText>{run.hover}</AnsiText>}>
        {element}
      </Tooltip>
    ) : (
      element
    );
  };

  return (
    <div
      className={className ? `mc-text ${className}` : 'mc-text'}
      style={{
        width: boxWidth * s,
        height: Math.max(1, lines.length) * LINE_HEIGHT * s,
        ...style,
      }}
    >
      {lines.flatMap((line, i) => {
        const left = lineLeft(boxWidth, line.width);
        return line.pieces.map((piece, j) =>
          renderPiece(piece, left, i * LINE_HEIGHT, i * 10000 + j),
        );
      })}
    </div>
  );
};

export default McText;

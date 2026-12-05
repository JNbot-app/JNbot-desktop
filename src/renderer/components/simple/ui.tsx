import React, { createContext, useContext, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ConfigProvider, theme } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import './simple.css';

type Token = ReturnType<typeof theme.useToken>['token'];
/** plain sits on the world; soft sits inside a sheet. */
type Tone = 'primary' | 'plain' | 'soft' | 'danger' | 'ghost';

const toneColors = (token: Token, tone: Tone, primaryText?: string) => {
  switch (tone) {
    case 'primary':
      return { bg: token.colorPrimary, fg: primaryText ?? token.colorTextLightSolid, ledge: token.colorPrimaryActive };
    case 'danger':
      return { bg: token.colorError, fg: token.colorTextLightSolid, ledge: token.colorErrorActive };
    case 'soft':
      return { bg: token.colorFillSecondary, fg: token.colorText, ledge: token.colorFill };
    case 'ghost':
      return { bg: 'transparent', fg: token.colorText, ledge: 'transparent' };
    default:
      return { bg: token.colorBgElevated, fg: token.colorText, ledge: token.colorBorder };
  }
};

/** A frosted surface for controls that sit straight on the world, readable on any sky. */
export const glass = (token: Token): React.CSSProperties => ({
  background: `${token.colorBgContainer}cc`,
  backdropFilter: 'blur(8px)',
  border: `1px solid ${token.colorBorderSecondary}`,
  boxShadow: token.boxShadowSecondary,
});

/** Vars the simple-mode CSS reads, set once on the shell. */
export const simpleVars = (token: Token) =>
  ({ '--sp-focus': token.colorPrimary, '--sp-thumb': token.colorFill }) as React.CSSProperties;

interface PressProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: Tone;
  /** Height in pixels; the ledge and radius follow it. */
  size?: number;
  icon?: React.ReactNode;
  block?: boolean;
  /** Fills the button from the left, for progress. */
  fill?: number;
}

/** Simple mode's button: a chunky pill on a small ledge that sinks when pressed. */
export const Press = React.forwardRef<HTMLButtonElement, PressProps>(function Press(
  { tone = 'plain', size = 48, icon, block, fill, children, style, className, ...rest },
  ref,
) {
  const { token } = theme.useToken();
  // Themes with a light primary set a dark text colour on their primary buttons.
  const primaryText = React.useContext(ConfigProvider.ConfigContext).theme?.components?.Button?.primaryColor;
  const c = toneColors(token, tone, primaryText);
  const ledge = size >= 56 ? 4 : tone === 'ghost' ? 0 : 3;
  const square = !children;
  return (
    <button
      ref={ref}
      type="button"
      className={`sp-press${className ? ` ${className}` : ''}`}
      style={
        {
          '--sp-ledge': `${ledge}px`,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: token.marginXS,
          width: block ? '100%' : square ? size : undefined,
          height: size,
          flexShrink: 0,
          padding: square ? 0 : `0 ${Math.round(size * 0.45)}px`,
          border: 0,
          borderRadius: Math.round(size * 0.32),
          cursor: 'pointer',
          color: c.fg,
          background:
            fill === undefined
              ? c.bg
              : `linear-gradient(90deg, ${c.ledge} ${fill}%, ${c.bg} ${fill}%)`,
          boxShadow: ledge ? `0 ${ledge}px 0 ${c.ledge}` : undefined,
          marginBottom: ledge,
          fontFamily: 'inherit',
          fontSize: size >= 56 ? 20 : size >= 44 ? 15 : 14,
          fontWeight: 700,
          letterSpacing: size >= 56 ? '0.06em' : undefined,
          whiteSpace: 'nowrap',
          ...style,
        } as React.CSSProperties
      }
      {...rest}
    >
      {icon && <span style={{ display: 'inline-flex', fontSize: size >= 56 ? 22 : 18 }}>{icon}</span>}
      {children}
    </button>
  );
});

/** Where sheets open: the whole window, so their backdrop covers the top bar too. */
export const SheetHost = createContext<HTMLElement | null>(null);

/** A card that rises over the page for one task; Escape or the backdrop closes it. */
export const Sheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  width?: number;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** The content is the whole card: no surface, header or padding; close sits above it. */
  bare?: boolean;
}> = ({ open, onClose, title, width = 560, children, footer, bare }) => {
  const { token } = theme.useToken();
  const host = useContext(SheetHost);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const sheet = (
    <div
      // no-drag: the backdrop covers the top bar, which would otherwise still drag the window.
      className="sp-fade no-drag"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 30,
        display: 'grid',
        placeItems: 'center',
        padding: token.paddingLG,
        background: token.colorBgMask,
      }}
    >
      {bare ? (
        <section role="dialog" aria-modal className="sp-rise" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: token.marginXS, maxHeight: '100%' }}>
          <Press size={40} icon={<CloseOutlined />} aria-label="Close" onClick={onClose} />
          <div className="sp-scroll" style={{ minHeight: 0, overflow: 'auto', borderRadius: 16, boxShadow: token.boxShadow }}>
            {children}
          </div>
        </section>
      ) : (
        <section
          role="dialog"
          aria-modal
          className="sp-rise"
          style={{
            display: 'flex',
            flexDirection: 'column',
            width: `min(${width}px, 100%)`,
            maxHeight: '100%',
            borderRadius: 28,
            color: token.colorText,
            background: token.colorBgElevated,
            boxShadow: token.boxShadow,
            overflow: 'hidden',
          }}
        >
          <header
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: token.marginSM,
              padding: `${token.paddingMD}px ${token.paddingMD}px 0 ${token.paddingLG}px`,
            }}
          >
            <div style={{ flex: 1, minWidth: 0, fontSize: 20, fontWeight: 700 }}>{title}</div>
            <Press tone="ghost" size={40} icon={<CloseOutlined />} aria-label="Close" onClick={onClose} />
          </header>
          <div className="sp-scroll" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: token.paddingLG }}>
            {children}
          </div>
          {footer && <footer style={{ padding: `0 ${token.paddingLG}px ${token.paddingLG}px` }}>{footer}</footer>}
        </section>
      )}
    </div>
  );
  return host ? createPortal(sheet, host) : sheet;
};

/** A Minecraft skin, drawn pixel-sharp. */
export const Skin: React.FC<{
  username?: string;
  kind?: 'body' | 'avatar';
  /** Keep to multiples of 32 for bodies and 8 for heads, so every skin pixel lands on whole screen pixels. */
  size: number;
  className?: string;
  style?: React.CSSProperties;
}> = ({ username, kind = 'avatar', size, className, style }) => (
  <img
    className={`sp-skin${className ? ` ${className}` : ''}`}
    src={`https://crafthead.net/${kind}/${username || 'MHF_Steve'}${kind === 'avatar' ? `/${size}` : ''}`}
    alt=""
    draggable={false}
    loading="lazy"
    decoding="async"
    width={kind === 'body' ? size / 2 : size}
    height={size}
    style={{ display: 'block', flexShrink: 0, ...style }}
  />
);

// 7x6 pixel heart and drumstick, as in the game's status bar.
const HEART = 'M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z';
const FOOD = 'M4 0h2v1H4zM3 1h4v1H3zM2 2h5v1H2zM2 3h4v1H2zM1 4h1v1H1zM3 4h2v1H3zM0 5h1v1H0z';

/** Ten hearts (or drumsticks) for a value out of 20, halves included. */
export const Pips: React.FC<{ value: number; kind: 'health' | 'food'; label: string }> = ({ value, kind, label }) => {
  const { token } = theme.useToken();
  const color = kind === 'health' ? token.colorError : token.colorWarning;
  const d = kind === 'health' ? HEART : FOOD;
  const v = Math.max(0, Math.min(20, Math.round(value)));
  return (
    <span role="img" aria-label={`${label} ${v / 2} of 10`} style={{ display: 'inline-flex', gap: 3 }}>
      {Array.from({ length: 10 }, (_, i) => {
        const part = Math.max(0, Math.min(2, v - i * 2)); // 0 empty, 1 half, 2 full
        return (
          <svg key={i} viewBox="0 0 7 6" width={21} height={18} shapeRendering="crispEdges">
            <path d={d} fill={token.colorFillSecondary} />
            {part > 0 && (
              <path d={d} fill={color} style={part === 1 ? { clipPath: 'inset(0 50% 0 0)' } : undefined} />
            )}
          </svg>
        );
      })}
    </span>
  );
};

/** Text that stays readable on any part of the world behind it. */
export const onWorld = (token: Token): React.CSSProperties => ({
  textShadow: `0 2px 24px ${token.colorBgLayout}, 0 1px 2px ${token.colorBgLayout}`,
});

/** A scrolling page over the world, centred. */
export const Page: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token } = theme.useToken();
  return (
    <div className="sp-scroll" style={{ height: '100%', boxSizing: 'border-box', overflow: 'auto', padding: `${token.paddingLG}px ${token.paddingLG}px ${token.paddingXL}px` }}>
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>{children}</div>
    </div>
  );
};

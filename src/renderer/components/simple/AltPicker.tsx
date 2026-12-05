import React, { memo, useCallback, useRef, useState } from 'react';
import { Flex, Form, Typography, theme } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { useSettingsStore, selectAlts } from '../../redux/settings';
import type { AltRangeValue, ScriptSettingProps } from '../general/scriptSettings/ScriptSettingsProps.d';
import type { OptionKinds } from '../general/scriptSettings/SettingOptions/Option';
import { Skin } from './ui';

type Mode = 'one' | 'many' | 'range';
type Props<V> = { option: ScriptSettingProps; value: V | undefined; onChange?: (value: any, option: ScriptSettingProps) => void };

type Mark = 'end' | 'middle' | undefined;

/**
 * One head. Memoized, as a grid can hold hundreds: a pick or a range preview
 * re-renders only the heads whose mark changed.
 */
const Cell = memo<{ username: string; index: number; mark: Mark; onPick: (i: number) => void; onHover?: (i: number) => void }>(
  ({ username, index, mark, onPick, onHover }) => {
    const { token } = theme.useToken();
    return (
      <button
        type="button"
        aria-pressed={!!mark}
        title={username}
        onClick={() => onPick(index)}
        onMouseEnter={onHover && (() => onHover(index))}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          padding: `${token.paddingXS}px 2px`,
          cursor: 'pointer',
          fontFamily: 'inherit',
          fontSize: 12,
          color: token.colorText,
          border: 0,
          borderRadius: 12,
          // A ring, not a fill: a light primary would wash out the name.
          background: mark === 'end' ? token.colorFillSecondary : mark === 'middle' ? token.colorFillTertiary : 'transparent',
          boxShadow: mark === 'end' ? `inset 0 0 0 2px ${token.colorPrimary}` : undefined,
          contentVisibility: 'auto',
          containIntrinsicSize: '72px 62px',
        }}
      >
        <Skin username={username} size={32} style={{ borderRadius: 6 }} />
        <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{username}</span>
      </button>
    );
  },
);

/**
 * Accounts as a grid of heads, picked like days on a calendar: one, several,
 * or a range (tap the first, then the last).
 */
const AltGrid: React.FC<{
  mode: Mode;
  /** Indexes into the alt list that are picked; for a range, its two ends (-1 = open). */
  picked: (i: number) => boolean;
  ends?: [number, number];
  onPick: (i: number) => void;
  /** What is picked, said above the grid; a single pick shows on the grid alone. */
  summary?: React.ReactNode;
  onClear?: () => void;
}> = ({ mode, picked, ends, onPick, summary, onClear }) => {
  const { token } = theme.useToken();
  const alts = useSettingsStore(selectAlts);
  // While only the start is picked, the range follows the pointer, like a calendar.
  const [hover, setHover] = useState<number>();
  const [from, to] = ends ?? [-1, -1];
  const choosingEnd = mode === 'range' && from !== -1 && to === -1;
  const previewing = choosingEnd && hover !== undefined;
  const lo = previewing ? Math.min(from, hover) : from;
  const hi = previewing ? Math.max(from, hover) : to;
  const markOf = (i: number): Mark => {
    if (mode !== 'range') return picked(i) ? 'end' : undefined;
    if (i === lo || i === hi) return 'end';
    return lo !== -1 && i > lo && (hi === -1 || i < hi) ? 'middle' : undefined;
  };
  // Stable, so memoized heads skip re-rendering when the parent's handler changes.
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const pick = useCallback((i: number) => pickRef.current(i), []);

  return (
    <Flex vertical gap={token.marginXS}>
      {summary && (
        <Flex align="center" gap={token.marginXS} style={{ minHeight: 24 }}>
          <Typography.Text type="secondary">{summary}</Typography.Text>
          {onClear && (
            <CloseOutlined role="button" aria-label="Clear" onClick={onClear} style={{ color: token.colorTextTertiary, cursor: 'pointer' }} />
          )}
        </Flex>
      )}
      <div
        className="sp-scroll"
        onMouseLeave={choosingEnd ? () => setHover(undefined) : undefined}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))',
          gap: 2,
          maxHeight: 248,
          overflowY: 'auto',
          padding: 4,
          borderRadius: 16,
          background: token.colorFillQuaternary,
        }}
      >
        {alts.map(({ username }, i) => (
          // Hover only matters while a range waits for its end.
          <Cell key={username} username={username} index={i} mark={markOf(i)} onPick={pick} onHover={choosingEnd ? setHover : undefined} />
        ))}
      </div>
    </Flex>
  );
};

const Field: React.FC<{ option: ScriptSettingProps; children: React.ReactNode }> = ({ option, children }) => (
  // Form.Item hands its value to its child; the grid reads it from props instead.
  <Form.Item label={option.label} name={option.id}>
    <Passthrough>{children}</Passthrough>
  </Form.Item>
);
const Passthrough: React.FC<{ children: React.ReactNode }> = ({ children }) => <>{children}</>;

const count = (n: number) => `${n} account${n === 1 ? '' : 's'}`;

/** Which accounts a plugin runs on: all, or from one to another. */
export const AltRangePicker: React.FC<Props<AltRangeValue>> = ({ option, value, onChange }) => {
  const alts = useSettingsStore(selectAlts);
  const at = (name: string | null | undefined) => (name ? alts.findIndex((a) => a.username === name) : -1);
  const from = at(value?.[0]);
  const to = at(value?.[1]);
  const emit = (next: AltRangeValue) => onChange?.(next, option);
  const pick = (i: number) => {
    const name = alts[i].username;
    // A first tap (or a tap once the range is done) starts it; the next one ends it.
    if (from === -1 || to !== -1) emit([name, null]);
    else emit(i < from ? [name, alts[from].username] : [alts[from].username, name]);
  };
  const lo = from === -1 ? 0 : from;
  const hi = to === -1 ? alts.length - 1 : to;
  const summary =
    from === -1 && to === -1
      ? `All ${count(alts.length)}`
      : `${alts[lo]?.username} → ${to === -1 ? 'the last' : alts[hi]?.username} · ${count(hi - lo + 1)}`;

  return (
    <Field option={option}>
      <AltGrid
        mode="range"
        picked={() => false}
        ends={[from, to]}
        onPick={pick}
        summary={summary}
        onClear={from === -1 && to === -1 ? undefined : () => emit([null, null])}
      />
    </Field>
  );
};

/** Several accounts, tapped on and off. */
export const AltsPicker: React.FC<Props<string[]>> = ({ option, value, onChange }) => {
  const alts = useSettingsStore(selectAlts);
  const chosen = new Set(Array.isArray(value) ? value : []);
  const toggle = (i: number) => {
    const name = alts[i].username;
    const next = new Set(chosen);
    if (!next.delete(name)) next.add(name);
    // Kept in the accounts' own order.
    onChange?.(alts.map((a) => a.username).filter((n) => next.has(n)), option);
  };
  return (
    <Field option={option}>
      <AltGrid
        mode="many"
        picked={(i) => chosen.has(alts[i].username)}
        onPick={toggle}
        summary={chosen.size ? count(chosen.size) : 'None picked'}
        onClear={chosen.size ? () => onChange?.([], option) : undefined}
      />
    </Field>
  );
};

/** One account. */
export const AltPicker: React.FC<Props<string>> = ({ option, value, onChange }) => {
  const alts = useSettingsStore(selectAlts);
  return (
    <Field option={option}>
      <AltGrid
        mode="one"
        picked={(i) => alts[i].username === value}
        onPick={(i) => onChange?.(alts[i].username, option)}
      />
    </Field>
  );
};

/** Accounts are picked from their heads, like days on a calendar. */
export const ALT_KINDS: OptionKinds = { altRange: AltRangePicker, altsSelect: AltsPicker, altSelect: AltPicker };

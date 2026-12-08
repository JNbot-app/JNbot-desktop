import type { FC } from 'react';
import { useContext, useEffect, useRef, useState } from 'react';
import {
  Button as AntButton,
  Flex,
  Input as AntInput,
  InputNumber as AntInputNumber,
  Popconfirm,
  Segmented as AntSegmented,
  Select as AntSelect,
  Slider as AntSlider,
  Switch as AntSwitch,
  Typography,
  theme,
} from 'antd';
import { isHttpUrl, type UiPropValue } from 'common/uiExtension';
import { AppApiContext } from 'renderer/providers/AppApiProvider';
import { Children, UiViewContext, useHandler, type UiComponentProps } from '../UiView';
import { icon, num, str } from './style';

/** Runs a handler and shows its error, if any. Resolves once it finished. */
function useAction(value: UiPropValue | undefined) {
  const handler = useHandler(value);
  const { message } = useContext(AppApiContext);
  if (!handler) return undefined;
  return async (...args: unknown[]) => {
    const error = await handler(...args);
    if (error) message.error(error);
  };
}

/** Local copy of a controlled value so the control reacts instantly. */
function useLocal<T>(value: T) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  return [local, setLocal] as const;
}

type Option = { label: string; value: string | number; icon?: React.ReactNode };

const options = (value: UiPropValue | undefined): Option[] =>
  (Array.isArray(value) ? value : []).flatMap((option) => {
    if (typeof option === 'string' || typeof option === 'number') return [{ label: String(option), value: option }];
    if (!option || typeof option !== 'object' || Array.isArray(option)) return [];
    const { value: raw, label, icon: glyph } = option as Record<string, UiPropValue>;
    if (typeof raw !== 'string' && typeof raw !== 'number') return [];
    return [{ label: str(label, String(raw)), value: raw, icon: icon(glyph) }];
  });

export const Button: FC<UiComponentProps> = ({ p, c }) => {
  const action = useAction(p.onClick);
  const [loading, setLoading] = useState(false);
  const types = ['primary', 'default', 'dashed', 'text', 'link'] as const;
  const run = async () => {
    if (!action) return;
    setLoading(true);
    try {
      await action();
    } finally {
      setLoading(false);
    }
  };
  const button = (
    <AntButton
      type={types.find((type) => type === p.type) ?? 'default'}
      danger={!!p.danger}
      icon={icon(p.icon)}
      size={p.size === 'small' ? 'small' : p.size === 'large' ? 'large' : 'middle'}
      block={!!p.block}
      disabled={!!p.disabled}
      loading={loading || !!p.loading}
      onClick={p.confirm ? undefined : run}
    >
      {c?.length ? <Children nodes={c} /> : null}
    </AntButton>
  );
  return p.confirm ? (
    <Popconfirm title={str(p.confirm)} onConfirm={run} okButtonProps={{ danger: !!p.danger }}>
      {button}
    </Popconfirm>
  ) : (
    button
  );
};

/** `href` opens in the browser directly; `onClick` runs a handler. */
export const Link: FC<UiComponentProps> = ({ p, c }) => {
  const action = useAction(p.onClick);
  const { openUrl } = useContext(UiViewContext);
  const href = isHttpUrl(p.href) ? p.href : undefined;
  return (
    <Typography.Link onClick={() => (href ? openUrl(href) : action?.())}>
      <Children nodes={c} />
    </Typography.Link>
  );
};

export const Input: FC<UiComponentProps> = ({ p }) => {
  const onChange = useAction(p.onChange);
  const onSubmit = useAction(p.onSubmit);
  const [value, setValue] = useLocal(str(p.value));
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const Field = p.password ? AntInput.Password : AntInput;
  return (
    <Field
      value={value}
      placeholder={str(p.placeholder)}
      allowClear={!!p.allowClear}
      prefix={icon(p.icon)}
      disabled={!!p.disabled}
      maxLength={1000}
      onChange={(event) => {
        const next = event.target.value;
        setValue(next);
        clearTimeout(timer.current);
        if (onChange) timer.current = setTimeout(() => onChange(next), 250);
      }}
      onPressEnter={() => {
        clearTimeout(timer.current);
        onSubmit?.(value);
      }}
    />
  );
};

export const NumberInput: FC<UiComponentProps> = ({ p }) => {
  const onChange = useAction(p.onChange);
  const [value, setValue] = useLocal<number | null>(num(p.value) ?? null);
  return (
    <AntInputNumber
      value={value}
      min={num(p.min)}
      max={num(p.max)}
      step={num(p.step)}
      placeholder={str(p.placeholder) || undefined}
      prefix={str(p.prefix) || undefined}
      suffix={str(p.suffix) || undefined}
      disabled={!!p.disabled}
      style={{ width: p.block ? '100%' : undefined }}
      onChange={(next) => {
        const clean = typeof next === 'number' && Number.isFinite(next) ? next : null;
        setValue(clean);
        onChange?.(clean);
      }}
    />
  );
};

export const Slider: FC<UiComponentProps> = ({ p }) => {
  const onChange = useAction(p.onChange);
  const [value, setValue] = useLocal<number>(num(p.value) ?? num(p.min) ?? 0);
  return (
    <AntSlider
      value={value}
      min={num(p.min) ?? 0}
      max={num(p.max) ?? 100}
      step={num(p.step) ?? 1}
      disabled={!!p.disabled}
      onChange={(next) => setValue(next)}
      onChangeComplete={(next) => onChange?.(next)}
    />
  );
};

export const Select: FC<UiComponentProps> = ({ p }) => {
  const onChange = useAction(p.onChange);
  const [value, setValue] = useLocal(p.value as string | number | (string | number)[] | undefined);
  return (
    <AntSelect
      value={value ?? undefined}
      options={options(p.options)}
      mode={p.multiple ? 'multiple' : undefined}
      placeholder={str(p.placeholder) || undefined}
      allowClear={!!p.allowClear}
      showSearch={p.search ? { optionFilterProp: 'label' } : undefined}
      disabled={!!p.disabled}
      style={{ minWidth: 140, width: p.block ? '100%' : undefined }}
      onChange={(next) => {
        setValue(next);
        onChange?.(next ?? null);
      }}
    />
  );
};

export const Switch: FC<UiComponentProps> = ({ p }) => {
  const { token } = theme.useToken();
  const onChange = useAction(p.onChange);
  const [checked, setChecked] = useLocal(!!p.checked);
  const control = (
    <AntSwitch
      size="small"
      checked={checked}
      disabled={!!p.disabled}
      onChange={(next) => {
        setChecked(next);
        onChange?.(next);
      }}
    />
  );
  const label = str(p.label);
  return label ? (
    <Flex align="center" gap={token.paddingXS}>
      {control}
      <Typography.Text>{label}</Typography.Text>
    </Flex>
  ) : (
    control
  );
};

export const Segmented: FC<UiComponentProps> = ({ p }) => {
  const onChange = useAction(p.onChange);
  const items = options(p.options);
  const [value, setValue] = useLocal(
    (p.value as string | number | undefined) ?? (p.defaultValue as string | number | undefined) ?? items[0]?.value,
  );
  return (
    <AntSegmented
      size="small"
      block={!!p.block}
      value={value}
      options={items}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
};

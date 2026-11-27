import type { ReactNode } from 'react';
import type { GlobalToken } from 'antd/es/theme/interface';
import {
  BulbOutlined,
  CalendarOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CopyOutlined,
  CrownOutlined,
  DollarOutlined,
  ExclamationCircleOutlined,
  FallOutlined,
  FireOutlined,
  GiftOutlined,
  GlobalOutlined,
  HeartOutlined,
  HomeOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LineChartOutlined,
  LinkOutlined,
  LockOutlined,
  MessageOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RiseOutlined,
  SafetyOutlined,
  SearchOutlined,
  SettingOutlined,
  StarOutlined,
  StopOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
  UserOutlined,
  AimOutlined,
} from '@ant-design/icons';
import { isHexColor, UI_TONES, type UiIcon, type UiPropValue, type UiTone } from 'common/uiExtension';

const ICONS: Record<UiIcon, ReactNode> = {
  trophy: <TrophyOutlined />,
  star: <StarOutlined />,
  crown: <CrownOutlined />,
  fire: <FireOutlined />,
  bolt: <ThunderboltOutlined />,
  heart: <HeartOutlined />,
  clock: <ClockCircleOutlined />,
  calendar: <CalendarOutlined />,
  money: <DollarOutlined />,
  gem: <BulbOutlined />,
  sword: <AimOutlined />,
  shield: <SafetyOutlined />,
  user: <UserOutlined />,
  team: <TeamOutlined />,
  chart: <LineChartOutlined />,
  rise: <RiseOutlined />,
  fall: <FallOutlined />,
  check: <CheckOutlined />,
  close: <CloseOutlined />,
  warning: <ExclamationCircleOutlined />,
  info: <InfoCircleOutlined />,
  reload: <ReloadOutlined />,
  play: <PlayCircleOutlined />,
  stop: <StopOutlined />,
  settings: <SettingOutlined />,
  link: <LinkOutlined />,
  copy: <CopyOutlined />,
  search: <SearchOutlined />,
  home: <HomeOutlined />,
  global: <GlobalOutlined />,
  message: <MessageOutlined />,
  gift: <GiftOutlined />,
  lock: <LockOutlined />,
  key: <KeyOutlined />,
};

export const icon = (name: unknown): ReactNode =>
  typeof name === 'string' ? ICONS[name as UiIcon] : undefined;

const TONES = new Set<string>(UI_TONES);
export const isTone = (value: unknown): value is UiTone => typeof value === 'string' && TONES.has(value);

/** Theme color for a tone, or the hex color itself. */
export function toneColor(token: GlobalToken, value: unknown): string | undefined {
  if (isHexColor(value)) return value;
  if (!isTone(value)) return undefined;
  switch (value) {
    case 'success': return token.colorSuccess;
    case 'warning': return token.colorWarning;
    case 'danger': return token.colorError;
    case 'info': return token.colorInfo;
    case 'gray': return token.colorTextSecondary;
    default: return token[value];
  }
}

/** AntD Tag/Badge color name for a tone. */
export function tagColor(value: unknown): string | undefined {
  if (isHexColor(value)) return value;
  if (!isTone(value)) return undefined;
  if (value === 'danger') return 'error';
  if (value === 'info') return 'processing';
  if (value === 'gray') return 'default';
  return value;
}

type PropRecord = Record<string, UiPropValue | undefined>;

/** The plain-object entries of an array prop (rows, items, options…). */
export const records = (value: UiPropValue | undefined): PropRecord[] =>
  Array.isArray(value)
    ? (value.filter((item) => !!item && typeof item === 'object' && !Array.isArray(item)) as PropRecord[])
    : [];

export const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : fallback;

export const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

export const GAP: Record<string, number | 'small' | 'middle' | 'large'> = {
  none: 0,
  small: 'small',
  middle: 'middle',
  large: 'large',
};

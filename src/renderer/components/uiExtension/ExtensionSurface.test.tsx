import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UI_COMPONENTS, type UiNode } from 'common/uiExtension';
import ExtensionSurface from './ExtensionSurface';

jest.mock('../other/botSideBar/SidePanelContextProvider', () => ({
  usePanelContext: () => ({ setPanel: jest.fn() }),
}));

const el = (t: string, p?: Record<string, unknown> | null, ...c: UiNode[]) => ({ t, ...(p ? { p } : {}), ...(c.length ? { c } : {}) }) as UiNode;
const click = { $h: 'r#onClick' };

/** One of every component, the way the sandbox serializes them. */
const TREE = el(
  'Stack',
  { gap: 'middle' },
  el('Grid', { minWidth: 120 }, el('Stat', { label: 'Level', value: 42, icon: 'star', tone: 'gold', delta: 3 })),
  el('Card', { title: 'Card title', extra: { $el: el('Tag', { tone: 'blue' }, 'extra tag') } }, el('Text', { strong: true }, 'Bold text')),
  el('Tabs', { items: [{ key: 'a', label: 'Tab A', children: { $el: el('Text', null, 'Tab content') } }] }),
  el('Collapse', { items: [{ key: 'c1', label: 'Section 1', children: { $el: el('Text', null, 'Hidden detail') } }] }),
  el('Divider', null, 'Divider text'),
  el('Title', { level: 3 }, 'A title'),
  el('McText', { text: '&6Gold &lname' }),
  el('Alert', { message: 'Heads up', tone: 'info' }),
  el('Progress', { percent: 40, label: 'Almost' }),
  el('Details', { items: [{ label: 'Clan', value: 'Saint' }] }),
  el('Table', {
    columns: [{ key: 'name', title: 'Name' }, { key: 'wins', title: 'Wins', sortable: true }],
    rows: [{ key: 'x', name: { $el: el('PlayerName', { name: 'Steve' }) }, wins: 7 }],
  }),
  el('List', {
    onClick: { $h: 'r#onList' },
    items: [
      { key: 'site-1', icon: 'gift', title: 'Site 1', description: 'Ready', extra: { $el: el('Button', { onClick: { $h: 'r#onVote' } }, 'Vote') } },
      { key: 'site-2', icon: { $el: el('Icon', { name: 'clock' }) }, title: 'Site 2', extra: '3h' },
    ],
  }),
  el('Chart', { type: 'bar', data: [{ x: 'Mon', y: 1 }, { x: 'Tue', y: 3 }] }),
  el('Image', { src: 'https://example.com/a.png', alt: 'pic' }),
  el('Image', { src: 'javascript:alert(1)', alt: 'blocked' }),
  el('Icon', { name: 'fire' }),
  el('McItem', { name: 'diamond_sword', count: 2, label: 'Diamond Sword' }),
  el('PlayerHead', { name: 'Alex' }),
  el('PlayerSkin', { name: 'Alex' }),
  el('Empty', { description: 'Nothing yet' }),
  el('Loading', { rows: 1 }),
  el('Tooltip', { title: 'tip' }, 'Hover me'),
  el('Button', { onClick: click, type: 'primary' }, 'Press'),
  el('Link', { href: 'https://example.com' }, 'A link'),
  el('Input', { placeholder: 'Search' }),
  el('NumberInput', { value: 5, min: 0, max: 10 }),
  el('Slider', { value: 50, min: 0, max: 100 }),
  el('Select', { options: ['a', 'b'], value: 'a' }),
  el('Switch', { checked: true, label: 'Toggle' }),
  el('Segmented', { options: ['day', 'week'] }),
);

let renders: (message: unknown) => void;
let mountResult: unknown;
const get = jest.fn(async (channel: string, data: any) => {
  if (channel === 'UI_EXT_MOUNT') {
    setTimeout(() => renders({ mountId: data.mountId, tree: TREE }));
    return mountResult;
  }
  return {};
});

// jsdom lacks the browser APIs AntD's Table, Tabs and Image use.
(global as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= ((query: string) => ({
  matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false,
})) as typeof window.matchMedia;

beforeEach(() => {
  get.mockClear();
  mountResult = { ok: true };
  (window as any).messenger = {
    address: 1,
    sub: (event: string, _address: number, handler: (message: unknown) => void) => {
      if (event === 'ui-ext:render') renders = handler;
      return () => undefined;
    },
  };
  (window as any).ipcRenderer = { get, action: jest.fn() };
  (global as any).crypto ??= {};
  (global as any).crypto.randomUUID ??= () => 'mount-1';
});

it('renders every component and sends clicks back', async () => {
  // Make sure the test tree covers the whole catalog.
  const used = new Set<string>();
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.t === 'string') used.add(node.t);
    Object.values(node.p ?? {}).forEach((value: any) => walk(value?.$el ?? value));
    (Array.isArray(node) ? node : node.c ?? []).forEach(walk);
    if (Array.isArray(node.p?.items)) node.p.items.forEach((item: any) => [item.children, item.icon, item.extra].forEach((v) => walk(v?.$el)));
    if (Array.isArray(node.p?.rows)) node.p.rows.forEach((row: any) => Object.values(row).forEach((v: any) => walk(v?.$el)));
  };
  walk(TREE);
  expect([...UI_COMPONENTS].filter((name) => !used.has(name))).toEqual([]);

  render(<ExtensionSurface profileKey="pikanetwork" surface="player" props={{ username: 'Steve' }} />);
  expect(await screen.findByText('Bold text')).toBeInTheDocument();
  for (const text of ['Card title', 'extra tag', 'Tab content', 'Divider text', 'A title', 'Level', 'Clan', 'Saint', 'Steve', 'Nothing yet', 'Hover me', 'A link', 'Toggle', 'Ready', '3h'])
    expect(screen.getByText(text)).toBeInTheDocument();
  expect(screen.getByText('Gold')).toHaveStyle({ color: '#FFAA00' });
  expect(screen.queryByAltText('blocked')).toBeNull();
  expect(get).toHaveBeenCalledWith('UI_EXT_MOUNT', expect.objectContaining({ profileKey: 'pikanetwork', surface: 'player', props: { username: 'Steve' } }));

  await act(async () => {
    fireEvent.click(screen.getByText('Press'));
  });
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('UI_EXT_EVENT', { mountId: expect.any(String), handler: 'r#onClick', args: [] }),
  );

  // A list row sends its key; a button in the row only clicks the button.
  await act(async () => {
    fireEvent.click(screen.getByText('Site 2'));
    fireEvent.click(screen.getByText('Vote'));
  });
  const events = () => get.mock.calls.filter(([channel]) => channel === 'UI_EXT_EVENT').map(([, data]) => [data.handler, data.args]);
  await waitFor(() => expect(events()).toEqual(expect.arrayContaining([['r#onList', ['site-2']], ['r#onVote', []]])));
  expect(events()).not.toContainEqual(['r#onList', ['site-1']]);
});

it('shows the fallback when the profile has no such view', async () => {
  mountResult = { ok: false, reason: 'none' };
  get.mockImplementationOnce(async () => mountResult);
  render(<ExtensionSurface profileKey="x" surface="bot" fallback={<span>built-in view</span>} />);
  expect(await screen.findByText('built-in view')).toBeInTheDocument();
});

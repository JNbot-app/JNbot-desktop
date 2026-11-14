import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Chains from './Chains';
import { useSettingsStore } from '../../../redux/settings';
import SidePanel from '../../other/botSideBar/SidePanel';
import SidePanelContextProvider, {
  usePanelContext,
} from '../../other/botSideBar/SidePanelContextProvider';

// react-markdown is ESM-only, which Jest can't parse (pulled in via LlmPrompt → LlmAnswer).
jest.mock('react-markdown', () => ({ children }: { children: string }) => children);
jest.mock('../../other/botSideBar/panelTabs/LogsTab', () => () => null);
jest.mock('../../other/botSideBar/botPanel/BotPanel', () => () => null);
jest.mock('../../mcLauncher/tabs/MinecraftProjectPanel', () => ({
  __esModule: true,
  default: () => null,
  MINECRAFT_PROJECT_TAB: 'minecraft-project',
}));

function ChainDashboard() {
  const { panel, setPanel } = usePanelContext();
  return (
    <>
      <Chains />
      {panel.active && (
        <SidePanel
          activeTab={panel.tab}
          onClose={() => setPanel((current) => ({ ...current, active: false }))}
          onTabChange={(tab) => setPanel((current) => ({ ...current, tab }))}
        />
      )}
    </>
  );
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <SidePanelContextProvider>
        <ChainDashboard />
      </SidePanelContextProvider>
    </MemoryRouter>,
  );
}

beforeAll(() => {
  Object.defineProperty(window, 'MessageChannel', {
    value: class {
      port1 = { onmessage: () => {} };
      port2 = { postMessage: () => setTimeout(() => this.port1.onmessage(), 0) };
    },
  });
  window.ResizeObserver = jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }));
  window.matchMedia = jest.fn().mockImplementation(() => ({
    matches: false,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
  Object.defineProperty(window, 'ipcRenderer', {
    value: { get: jest.fn().mockResolvedValue([]), on: jest.fn() },
  });
});

beforeEach(() => {
  const current = useSettingsStore.getState();
  useSettingsStore.setState({
    ...current,
    selectedProfileId: null,
    selectedProfileKey: 'test-server',
    JNdata: { ...current.JNdata, data: { 'test-server': { gamemodes: ['Skyblock'] } } } as any,
    settings: { ...current.settings, scripts: {} },
  });
});

it('keeps a new chain unsaved until setup is complete and discards cancellation', async () => {
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: /New chain/ }));
  expect(screen.getByRole('tab', { name: 'New chain' })).toBeInTheDocument();
  expect(await screen.findByLabelText('Chain name')).toHaveValue('');
  expect(useSettingsStore.getState().settings.scripts.chains).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: 'Create chain' }));
  await screen.findByText('Enter a chain name.');
  expect(useSettingsStore.getState().settings.scripts.chains).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() =>
    expect(screen.queryByLabelText('Chain name')).not.toBeInTheDocument(),
  );
  expect(useSettingsStore.getState().settings.scripts.chains).toBeUndefined();
});

it('creates a named chain, then auto-saves its options and edits its settings', async () => {
  renderDashboard();
  fireEvent.click(screen.getByRole('button', { name: /New chain/ }));
  fireEvent.change(await screen.findByLabelText('Chain name'), {
    target: { value: ' Daily rewards ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create chain' }));
  await waitFor(() =>
    expect(
      Object.values(useSettingsStore.getState().settings.scripts.chains ?? {}),
    ).toHaveLength(1),
  );
  const chain = Object.values(
    useSettingsStore.getState().settings.scripts.chains,
  )[0];
  expect(chain).toMatchObject({ name: 'Daily rewards', chains: [] });

  // The panel continues on the options, which save without a button.
  fireEvent.mouseDown(await screen.findByLabelText('Gamemode'));
  fireEvent.click(
    await screen.findByText('Skyblock', {
      selector: '.ant-select-item-option-content',
    }),
  );
  expect(useSettingsStore.getState().settings.scripts[chain.id]).toMatchObject({
    name: 'Daily rewards',
    gamemode: 'Skyblock',
  });
  expect(screen.getByText('Skyblock', { selector: '.ant-typography' })).toBeInTheDocument();

  expect(screen.getByRole('tab', { name: 'Chain options' })).toBeInTheDocument();

  // Settings live in the chain's menu.
  fireEvent.click(screen.getByRole('button', { name: 'More chain actions' }));
  fireEvent.click(await screen.findByText('Settings'));
  expect(screen.getByRole('tab', { name: 'Chain settings' })).toBeInTheDocument();
  fireEvent.change(await screen.findByLabelText('Chain name'), {
    target: { value: 'Evening rewards' },
  });
  fireEvent.change(screen.getByLabelText('Description'), {
    target: { value: ' Claims every kit ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() =>
    expect(useSettingsStore.getState().settings.scripts[chain.id]).toMatchObject({
      name: 'Evening rewards',
      description: 'Claims every kit',
      gamemode: 'Skyblock',
    }),
  );
  // Shown in the chain list.
  expect(await screen.findByText('Claims every kit')).toBeInTheDocument();
  // Renders the full side panel twice; slow when the whole suite runs in parallel.
}, 60_000);

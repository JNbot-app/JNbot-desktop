import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PluginSettingsModal from './PluginSettingsModal';
import { PLUGIN_DESCRIPTION_MAX } from '../../../common/pluginInfoLimits';
import type { MacroInfo } from '../macros/types';

// The option builder is irrelevant here and heavy to render.
jest.mock('../general/scriptSettings/SettingsBuilder', () => () => null);

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn(() => ({
      matches: false,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    })),
  });
});

// What an MCP-created plugin typically looks like: punctuation and a long description.
const aiPlugin = {
  pluginId: 'aiplugin',
  name: "Bob's Auto-Farm (v2)",
  description: 'd'.repeat(PLUGIN_DESCRIPTION_MAX),
  language: 'js',
  scriptType: 'script',
} as MacroInfo;

const renderModal = (onSave: jest.Mock, overrides: Partial<MacroInfo> = {}) =>
  render(
    <MemoryRouter>
      <PluginSettingsModal
        visible
        onClose={jest.fn()}
        macroData={{ ...aiPlugin, ...overrides }}
        onSave={onSave}
      />
    </MemoryRouter>,
  );

test('renaming an AI-made plugin saves the new name and keeps its description', async () => {
  const onSave = jest.fn();
  renderModal(onSave);
  fireEvent.change(screen.getByLabelText('Plugin Name'), {
    target: { value: '  Renamed (AI) plugin!  ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  expect(onSave.mock.calls[0][0]).toMatchObject({
    pluginId: 'aiplugin',
    name: 'Renamed (AI) plugin!',
    description: aiPlugin.description,
  });
});

test('a plugin saved with a too-long description shows an error instead of saving', async () => {
  const onSave = jest.fn();
  renderModal(onSave, { description: 'd'.repeat(PLUGIN_DESCRIPTION_MAX + 1) });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(
    await screen.findAllByText(`Description must be ${PLUGIN_DESCRIPTION_MAX} characters or fewer`),
  ).not.toHaveLength(0);
  expect(onSave).not.toHaveBeenCalled();
});

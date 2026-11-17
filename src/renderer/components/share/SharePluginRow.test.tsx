import { fireEvent, render, screen } from '@testing-library/react';
import { defaultPluginAction, type SharePluginPreview } from '../../../common/share';
import SharePluginRow from './SharePluginRow';

const plugin = (state: SharePluginPreview['state'], extra: Partial<SharePluginPreview> = {}): SharePluginPreview => ({
  ownerId: 'owner',
  pluginId: 'autofarm',
  revision: 'r',
  name: 'Autofarm',
  state,
  verification: 'valid-untrusted',
  code: '',
  ...extra,
});

const renderRow = (row: SharePluginPreview, onChoice = jest.fn()) => {
  render(<SharePluginRow plugin={row} choice={defaultPluginAction(row)} onChoice={onChoice} />);
  return onChoice;
};

describe('SharePluginRow', () => {
  test('an update from the same publisher is preselected, and can be declined', () => {
    const row = plugin('update');
    const onChoice = renderRow(row);
    expect(screen.getByText('This share has a newer version of this plugin:')).toBeInTheDocument();
    expect(defaultPluginAction(row)).toBe('replace');
    expect(screen.queryByText('Install as copy')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Keep yours'));
    expect(onChoice).toHaveBeenCalledWith('skip');
  });

  test('a conflict installs a copy by default, and offers replacing or keeping yours', () => {
    const row = plugin('conflict');
    const onChoice = renderRow(row);
    expect(defaultPluginAction(row)).toBe('keep-both');
    expect(screen.getByText('You have a different version of this plugin:')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Replace yours'));
    expect(onChoice).toHaveBeenCalledWith('replace');
    fireEvent.click(screen.getByText('Use yours'));
    expect(onChoice).toHaveBeenCalledWith('skip');
  });

  test("a profile's own script can never be replaced", () => {
    renderRow(plugin('conflict', { inProfile: true }));
    expect(screen.getByText('This profile has a different version of this plugin:')).toBeInTheDocument();
    expect(screen.getByText('Install as copy')).toBeInTheDocument();
    expect(screen.queryByText('Replace yours')).not.toBeInTheDocument();
  });

  test.each(['new', 'identical'] as const)('nothing to choose for a %s plugin', (state) => {
    renderRow(plugin(state));
    expect(screen.queryByText('Use yours')).not.toBeInTheDocument();
    expect(screen.queryByText('Keep yours')).not.toBeInTheDocument();
  });

  test('a profile share shows the choice nowhere', () => {
    render(<SharePluginRow plugin={plugin('conflict')} choice="keep-both" />);
    expect(screen.queryByText('Install as copy')).not.toBeInTheDocument();
  });
});

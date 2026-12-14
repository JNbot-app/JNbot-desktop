import { act, render } from '@testing-library/react';
import PinnedSidePanel from './PinnedSidePanel';

jest.mock('./SidePanel', () => () => <div>Panel content</div>);

describe('PinnedSidePanel', () => {
  const cancel = jest.fn();
  let finish: () => void;
  const animate = jest.fn(() => ({
    finished: new Promise<void>((resolve) => {
      finish = resolve;
    }),
    cancel,
  }));

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value: animate,
    });
  });

  const props = {
    active: true,
    tab: 'logs',
    reduceMotion: false,
    onClose: jest.fn(),
    onTabChange: jest.fn(),
    onExited: jest.fn(),
  };

  it('waits for exit animation, ignores a cancelled close when reopened, and cleans up on unmount', async () => {
    const view = render(<PinnedSidePanel {...props} />);
    view.rerender(<PinnedSidePanel {...props} active={false} />);
    const finishCancelled = finish;
    view.rerender(<PinnedSidePanel {...props} />);
    await act(async () => finishCancelled());
    expect(props.onExited).not.toHaveBeenCalled();

    view.rerender(<PinnedSidePanel {...props} active={false} />);
    expect(props.onExited).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(props.onExited).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(cancel).toHaveBeenCalled();
  });

  it('closes immediately with reduced motion', () => {
    render(<PinnedSidePanel {...props} active={false} reduceMotion />);
    expect(animate).not.toHaveBeenCalled();
    expect(props.onExited).toHaveBeenCalledTimes(1);
  });
});

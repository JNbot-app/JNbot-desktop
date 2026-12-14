import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AnnouncementProvider,
  DISMISSED_ANNOUNCEMENT_STORAGE_KEY,
  useAnnouncement,
} from './AnnouncementProvider';

const response = (id: string) =>
  Promise.resolve({
    ok: true,
    json: async () => ({
      current: { id, title: 'News', body: 'A **formatted** message.' },
    }),
  } as Response);

const Probe = () => {
  const { announcement, dismiss, isDismissed } = useAnnouncement();

  if (!announcement) return <span>No announcement</span>;
  return (
    <div>
      <span>{announcement.id}</span>
      <span>{isDismissed ? 'Dismissed' : 'Visible'}</span>
      <button onClick={dismiss}>Dismiss</button>
    </div>
  );
};

describe('AnnouncementProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    global.fetch = jest.fn();
  });

  it('persists dismissal, restores it for the same id, and shows a new id', async () => {
    (global.fetch as jest.Mock).mockImplementation(() => response('news-1'));

    const first = render(
      <AnnouncementProvider>
        <Probe />
      </AnnouncementProvider>,
    );

    expect(await screen.findByText('news-1')).toBeInTheDocument();
    expect(screen.getByText('Visible')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByText('Dismissed')).toBeInTheDocument();
    expect(
      window.localStorage.getItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY),
    ).toBe('news-1');

    first.unmount();
    const second = render(
      <AnnouncementProvider>
        <Probe />
      </AnnouncementProvider>,
    );
    expect(await screen.findByText('Dismissed')).toBeInTheDocument();

    second.unmount();
    (global.fetch as jest.Mock).mockImplementation(() => response('news-2'));
    render(
      <AnnouncementProvider>
        <Probe />
      </AnnouncementProvider>,
    );
    expect(await screen.findByText('news-2')).toBeInTheDocument();
    expect(screen.getByText('Visible')).toBeInTheDocument();
  });

  it('silently exposes no announcement when fetching or validation fails', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('offline'));
    const view = render(
      <AnnouncementProvider>
        <Probe />
      </AnnouncementProvider>,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(screen.getByText('No announcement')).toBeInTheDocument();

    view.unmount();
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ current: { id: 'broken' } }),
    });
    render(
      <AnnouncementProvider>
        <Probe />
      </AnnouncementProvider>,
    );

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(screen.getByText('No announcement')).toBeInTheDocument();
  });
});

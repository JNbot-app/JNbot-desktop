import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupTransport } from '../../src/main/src/functions/storage/BackupTransport';

it('keeps legacy restores and reuses the local write credential after restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jnbot-backup-test-'));
  const tokenPath = join(directory, 'backup-token');
  const api = 'https://signal.test/v1/cloud-backups';
  const open = () => new BackupTransport('previous-device-id', api, tokenPath);
  const objects = new Map<string, string>();
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const address = String(input);
    if (address.startsWith(`${api}/legacy/`)) {
      return new Response(init?.method === 'HEAD' ? null : 'legacy encrypted backup');
    }
    if (init?.method === 'PUT') {
      objects.set(address, String(init.body));
      return new Response(null, { status: 204 });
    }
    if (init?.method === 'DELETE') {
      objects.delete(address);
      return new Response(null, { status: 204 });
    }
    if (!objects.has(address)) return new Response(null, { status: 404 });
    return new Response(init?.method === 'HEAD' ? null : objects.get(address));
  });

  try {
    const original = open();
    expect(await original.hasBackup()).toBe(true);
    expect(original.userId).toBe('previous-device-id');
    expect(await original.download(original.userId)).toBe('legacy encrypted backup');
    await expect(original.delete()).rejects.toThrow('legacy backup');

    const id = await original.upload('new encrypted backup');
    expect(id).toMatch(/^B-[a-f0-9]{64}$/);
    const token = await readFile(tokenPath, 'utf8');
    expect(fetch).toHaveBeenLastCalledWith(`${api}/${id}`, expect.objectContaining({
      method: 'PUT',
      headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
    }));

    const restarted = open();
    expect(await restarted.hasBackup()).toBe(true);
    expect(restarted.userId).toBe(id);
    expect(await restarted.download(id)).toBe('new encrypted backup');
    await restarted.delete();
    expect(fetch).toHaveBeenLastCalledWith(`${api}/${id}`, expect.objectContaining({
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
    }));
  } finally {
    fetch.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});

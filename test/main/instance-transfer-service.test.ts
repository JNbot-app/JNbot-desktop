import InstanceTransferService from '../../src/main/src/functions/InstanceTransferService';
import { getPlatform } from '../../src/main/src/platform';
import type { Address } from '../../src/common/messaging';

jest.mock('../../src/main/src/platform', () => ({
  getPlatform: jest.fn(),
}));

describe('InstanceTransferService', () => {
  let service: InstanceTransferService;
  let mockSettings: any;
  let mockStorage: any;
  let mockPlatform: any;

  const origin1: Address = { type: 'client', clientId: 'client-1' } as any;
  const origin2: Address = { type: 'client', clientId: 'client-2' } as any;

  beforeEach(() => {
    mockPlatform = { confirmPrompt: jest.fn() };
    (getPlatform as jest.Mock).mockReturnValue(mockPlatform);
    mockSettings = { shared: { devices: [{ id: 'device-1', name: 'My Android' }] } };
    mockStorage = {
      createDirectTransferArchive: jest.fn(async () =>
        Buffer.from('archive content payload for backup', 'utf8'),
      ),
    };
    service = new InstanceTransferService(mockSettings);
  });

  it('validates request IDs and respects prompt denial', async () => {
    for (const badId of ['', 'a'.repeat(129), 123 as any]) {
      await expect(service.request(mockStorage, origin1, 'device-1', badId)).rejects.toThrow(
        'A valid transfer request ID is required.',
      );
    }

    mockPlatform.confirmPrompt.mockResolvedValue(false);
    expect(await service.request(mockStorage, origin1, 'device-1', 'req-1')).toEqual({
      status: 'denied',
    });
    expect(mockStorage.createDirectTransferArchive).not.toHaveBeenCalled();
  });

  it('creates manifest, serves verified chunks, and cleans up on complete', async () => {
    mockPlatform.confirmPrompt.mockResolvedValue(true);
    const res = await service.request(mockStorage, origin1, 'device-1', 'req-1');
    expect(res.status).toBe('approved');
    if (res.status !== 'approved') return;

    expect(res.manifest).toMatchObject({
      formatVersion: 1,
      byteCount: Buffer.from('archive content payload for backup').length,
      chunkCount: 1,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    const chunk = service.read(origin1, res.manifest.transferId, 0);
    expect(chunk).toMatchObject({
      transferId: res.manifest.transferId,
      index: 0,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(Buffer.from(chunk.data, 'base64').toString('utf8')).toBe(
      'archive content payload for backup',
    );

    expect(service.complete(origin1, res.manifest.transferId)).toEqual({ success: true });
    expect(() => service.read(origin1, res.manifest.transferId, 0)).toThrow(
      'Transfer is unavailable.',
    );
  });

  it('rebinds origin on reconnect for same requestId', async () => {
    mockPlatform.confirmPrompt.mockResolvedValue(true);
    const first = await service.request(mockStorage, origin1, 'device-1', 'req-rebind');
    const second = await service.request(mockStorage, origin2, 'device-1', 'req-rebind');
    expect(first.status).toBe('approved');
    expect(second.status).toBe('approved');
    if (first.status === 'approved' && second.status === 'approved') {
      expect(second.manifest.transferId).toBe(first.manifest.transferId);
    }
  });

  it('rejects concurrent transfer for the same device with a different requestId', async () => {
    mockPlatform.confirmPrompt.mockResolvedValue(true);
    await service.request(mockStorage, origin1, 'device-1', 'req-first');
    await expect(service.request(mockStorage, origin1, 'device-1', 'req-second')).rejects.toThrow(
      'An instance transfer is already pending for this device.',
    );
  });

  it('enforces chunk index bounds, origin isolation, and cancel/cancelOrigin', async () => {
    mockPlatform.confirmPrompt.mockResolvedValue(true);
    const res = await service.request(mockStorage, origin1, 'device-1', 'req-read');
    if (res.status !== 'approved') throw new Error('expected approved');
    const { transferId } = res.manifest;

    for (const badIndex of [-1, 1, '0' as any]) {
      expect(() => service.read(origin1, transferId, badIndex)).toThrow(
        'Invalid transfer chunk index.',
      );
    }
    expect(() => service.read(origin2, transferId, 0)).toThrow('Transfer is unavailable.');
    expect(() => service.read(origin1, 'invalid-id', 0)).toThrow('Transfer is unavailable.');

    service.cancelOrigin(origin1);
    expect(() => service.read(origin1, transferId, 0)).toThrow('Transfer is unavailable.');
  });
});

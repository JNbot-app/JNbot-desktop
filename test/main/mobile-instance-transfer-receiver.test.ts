import crypto from 'crypto';
import MobileInstanceTransferReceiver from '../../src/main/src/functions/MobileInstanceTransferReceiver';

describe('MobileInstanceTransferReceiver', () => {
  let receiver: MobileInstanceTransferReceiver;
  const digest = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

  beforeEach(() => {
    receiver = new MobileInstanceTransferReceiver();
  });

  const createValidTransfer = (archiveString: string, chunkSize = 16) => {
    const archive = Buffer.from(archiveString, 'utf8');
    const transferId = 'transfer-12345';
    const chunkCount = Math.ceil(archive.length / chunkSize);
    const manifest = {
      transferId,
      formatVersion: 1,
      byteCount: archive.length,
      chunkCount,
      chunkSize,
      sha256: digest(archive),
      createdAt: Date.now(),
      expiresAt: Date.now() + 60_000,
    };

    const chunks = [];
    for (let i = 0; i < chunkCount; i++) {
      const slice = archive.subarray(i * chunkSize, (i + 1) * chunkSize);
      chunks.push({
        transferId,
        index: i,
        data: slice.toString('base64'),
        sha256: digest(slice),
      });
    }

    return { manifest, chunks, archive };
  };

  it('rejects invalid, mismatched, expired, or bad-hash manifests', () => {
    const { manifest } = createValidTransfer('test', 16);
    expect(() => receiver.begin({ ...manifest, formatVersion: 2 })).toThrow(
      'The desktop sent an invalid instance transfer manifest.',
    );
    expect(() => receiver.begin({ ...manifest, byteCount: 0 })).toThrow();
    expect(() => receiver.begin({ ...manifest, chunkCount: -1 })).toThrow();
    expect(() => receiver.begin({ ...manifest, chunkSize: 0 })).toThrow();
    expect(() => receiver.begin({ ...manifest, chunkCount: 99 })).toThrow();
    expect(() => receiver.begin({ ...manifest, expiresAt: Date.now() - 1000 })).toThrow();
    expect(() => receiver.begin({ ...manifest, sha256: 'not-a-valid-64-char-hex-hash' })).toThrow();
  });

  it('rejects unexpected, out-of-order, mismatched-id, or corrupted chunks', () => {
    expect(() => receiver.append({})).toThrow('No mobile instance transfer is in progress.');

    const { manifest, chunks } = createValidTransfer('chunk1chunk2chunk3', 6);
    receiver.begin(manifest);

    expect(() => receiver.append(chunks[1])).toThrow('Received an out-of-order transfer chunk.');
    expect(() => receiver.append({ ...chunks[0], transferId: 'wrong-transfer-id' })).toThrow(
      'Received an out-of-order transfer chunk.',
    );
    expect(() =>
      receiver.append({ ...chunks[0], data: Buffer.from('altered content').toString('base64') }),
    ).toThrow('A downloaded backup chunk failed verification.');
  });

  it('verifies full archive integrity, imports, and clears state', async () => {
    const content = 'Full instance profile payload data with json and alts';
    const { manifest, chunks } = createValidTransfer(content, 10);
    expect(receiver.begin(manifest)).toEqual({ success: true });
    for (const chunk of chunks) {
      expect(receiver.append(chunk)).toEqual({ success: true });
    }

    const mockStorage = { importDirectTransferArchive: jest.fn().mockResolvedValue({ success: true }) };
    expect(await receiver.finish(mockStorage as any)).toEqual({ success: true });
    expect(mockStorage.importDirectTransferArchive).toHaveBeenCalledWith(content);
    expect(() => receiver.append(chunks[0])).toThrow('No mobile instance transfer is in progress.');
  });

  it('rejects incomplete finish and resets cleanly on cancel', async () => {
    const { manifest, chunks } = createValidTransfer('multiple chunks test', 5);
    receiver.begin(manifest);
    receiver.append(chunks[0]);

    const mockStorage = { importDirectTransferArchive: jest.fn() };
    await expect(receiver.finish(mockStorage as any)).rejects.toThrow(
      'The downloaded backup is incomplete.',
    );

    expect(receiver.cancel()).toEqual({ success: true });
    expect(() => receiver.append(chunks[0])).toThrow('No mobile instance transfer is in progress.');
  });
});

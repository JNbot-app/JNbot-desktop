import https from 'https';
import EventEmitter from 'events';
import uuid from '../../src/main/src/functions/actions/uuid';
import pingServer from '../../src/main/src/functions/minecraft/pingServer';
import { normalizeModrinthError, ModrinthApiError } from '../../src/main/src/functions/minecraft/launcher/ModrinthApiClient';

describe('Offline and Network Failure Resilience', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('Mojang UUID fetcher', () => {
    it('returns null on DNS/connection errors, sync throws, HTML 503 pages, or empty bodies', async () => {
      for (const code of ['ENOTFOUND', 'ECONNREFUSED']) {
        jest.spyOn(https, 'get').mockImplementation((_options: any, _cb: any): any => {
          const req: any = new EventEmitter();
          setImmediate(() => req.emit('error', Object.assign(new Error(code), { code })));
          return req;
        });
        expect(await uuid('Steve')).toBeNull();
      }

      jest.spyOn(https, 'get').mockImplementation(() => { throw new Error('Network is down'); });
      expect(await uuid('Steve')).toBeNull();

      for (const body of ['<html>503</html>', '']) {
        jest.spyOn(https, 'get').mockImplementation((_options: any, cb: any): any => {
          const req: any = new EventEmitter();
          const res: any = Object.assign(new EventEmitter(), { setEncoding: jest.fn() });
          setImmediate(() => {
            cb(res);
            if (body) res.emit('data', body);
            res.emit('end');
          });
          return req;
        });
        expect(await uuid('Steve')).toBeNull();
      }
    });

    it('returns id when response is valid JSON', async () => {
      jest.spyOn(https, 'get').mockImplementation((_options: any, cb: any): any => {
        const req: any = new EventEmitter();
        const res: any = Object.assign(new EventEmitter(), { setEncoding: jest.fn() });
        setImmediate(() => {
          cb(res);
          res.emit('data', JSON.stringify({ id: '8667ba71b85a3004af544b3459c75342', name: 'Steve' }));
          res.emit('end');
        });
        return req;
      });
      expect(await uuid('Steve')).toBe('8667ba71b85a3004af544b3459c75342');
    });
  });

  it('normalizes Modrinth offline and timeout errors into ModrinthApiError', () => {
    const netErr = Object.assign(new Error('ENOTFOUND'), { isAxiosError: true, code: 'ENOTFOUND' });
    const normalizedNet = normalizeModrinthError(netErr);
    expect(normalizedNet).toBeInstanceOf(ModrinthApiError);
    expect(normalizedNet.message).toBe('Unable to reach Modrinth');

    const timeoutErr = Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ECONNABORTED' });
    const normalizedTimeout = normalizeModrinthError(timeoutErr);
    expect(normalizedTimeout).toBeInstanceOf(ModrinthApiError);
    expect(normalizedTimeout.message).toBe('The Modrinth request timed out');
  });

  it('pingServer rejects when server refuses connection', async () => {
    await expect(pingServer('127.0.0.1', 59998, 300)).rejects.toThrow();
  });
});

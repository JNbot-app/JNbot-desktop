import path from 'path';
import fs from 'fs/promises';
import {
  safeString,
  readFileTail,
  collectCrashInfo,
} from '../../src/main/src/functions/minecraft/launcher/util/errorHandling';
import { freshUserData, cleanupUserData } from './helpers';

describe('launcher errorHandling util', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = freshUserData();
  });

  afterAll(() => {
    cleanupUserData();
  });

  it('safeString handles circular objects, Errors, and BigInt without throwing', () => {
    const circular: any = { prop: 'val' };
    circular.self = circular;
    expect(safeString(circular)).toBe('[object Object]');
    expect(safeString(new TypeError('bad type'))).toBe('TypeError: bad type');
    expect(safeString(BigInt(123456))).toBe('123456');
  });

  it('readFileTail reads only the tail end when file exceeds maxBytes', async () => {
    const file = path.join(tmpDir, 'long.txt');
    const content = 'Line 1\nLine 2\nLine 3\nLine 4\nTarget Line';
    await fs.writeFile(file, content, 'utf8');
    expect(await readFileTail(file, 11)).toBe('Target Line');
  });

  it('collectCrashInfo collects crash reports, latest.log, and hs_err files', async () => {
    const instancePath = path.join(tmpDir, 'instance');
    await fs.mkdir(path.join(instancePath, 'logs'), { recursive: true });
    await fs.mkdir(path.join(instancePath, 'crash-reports'), { recursive: true });

    const logPath = path.join(instancePath, 'logs', 'latest.log');
    await fs.writeFile(logPath, '[12:00:00] [main/INFO]: Minecraft started');

    const reportPath = path.join(instancePath, 'crash-reports', 'crash-2026-09-10.txt');
    await fs.writeFile(reportPath, 'java.lang.NullPointerException at net.minecraft...');

    const hsErrPath = path.join(instancePath, 'hs_err_pid12345.log');
    await fs.writeFile(hsErrPath, '# A fatal error has been detected by the Java Runtime');

    const crashInfo = await collectCrashInfo({
      bridgeInstanceId: 'inst-1',
      username: 'TestBot',
      version: '1.20.4',
      instancePath,
      code: 1,
      signal: null,
      error: new Error('Process exited with code 1'),
      stdoutTail: 'stdout line',
      stderrTail: 'stderr error',
    });

    expect(crashInfo.error).toBe('Error: Process exited with code 1');
    expect(crashInfo.latestLogPath).toBe(logPath);
    expect(crashInfo.latestLogTail).toContain('Minecraft started');
    expect(crashInfo.crashReportPath).toBe(reportPath);
    expect(crashInfo.crashReportTail).toContain('NullPointerException');
    expect(crashInfo.hsErrPath).toBe(hsErrPath);
    expect(crashInfo.hsErrTail).toContain('fatal error has been detected');
  });
});

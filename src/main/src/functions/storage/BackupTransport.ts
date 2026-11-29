import crypto from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { dirname } from 'path';
import { devicePath } from './portablePaths';

const DEFAULT_API = 'https://jnbot-signal-server.onrender.com/v1/cloud-backups';
const REQUEST_TIMEOUT_MS = 90_000;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const MANAGED_ID_PATTERN = /^B-[a-f0-9]{64}$/;

const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const hasCode = (error: unknown, code: string) =>
  error !== null && typeof error === 'object' && 'code' in error && error.code === code;

export class BackupTransport {
  private activeId: string;

  constructor(
    private readonly legacyId: string,
    private readonly api = process.env.JNBOT_CLOUD_BACKUP_API || DEFAULT_API,
    private readonly tokenFile?: string,
  ) {
    this.activeId = legacyId;
  }

  get userId(): string {
    return this.activeId;
  }

  private get credentialPath(): string {
    return this.tokenFile ?? devicePath('cloud-backup-token');
  }

  private async readToken(): Promise<string | undefined> {
    try {
      const token = (await readFile(this.credentialPath, 'utf8')).trim();
      if (!TOKEN_PATTERN.test(token)) throw new Error('The local cloud backup credential is invalid.');
      return token;
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
      return undefined;
    }
  }

  private async ensureToken(): Promise<string> {
    const existing = await this.readToken();
    if (existing) return existing;
    const token = crypto.randomBytes(32).toString('hex');
    const path = this.credentialPath;
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, token, { flag: 'wx', mode: 0o600 });
      return token;
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
      const concurrentToken = await this.readToken();
      if (concurrentToken) return concurrentToken;
      throw error;
    }
  }

  private async request<T>(
    userId: string,
    init: RequestInit,
    read: (response: Response) => T | Promise<T>,
  ): Promise<T> {
    const resource = MANAGED_ID_PATTERN.test(userId) ? userId : `legacy/${hash(userId)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.api.replace(/\/$/, '')}/${resource}`, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.ok || response.status === 404) return await read(response);
      void response.body?.cancel?.().catch(() => undefined);
      if (response.status === 429) throw new Error('Too many cloud backup requests. Try again in a minute.');
      throw new Error(`Cloud backup service returned HTTP ${response.status}. Please try again.`);
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Cloud storage request timed out. Please try again.');
      if (error instanceof TypeError) throw new Error('Could not reach cloud storage. Check your network connection.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private exists(userId: string): Promise<boolean> {
    return this.request(userId, { method: 'HEAD' }, (response) => response.ok);
  }

  async hasBackup(): Promise<boolean> {
    const token = await this.readToken();
    const managedId = token && `B-${hash(token)}`;
    if (managedId && (await this.exists(managedId))) {
      this.activeId = managedId;
      return true;
    }
    const legacyExists = await this.exists(this.legacyId);
    this.activeId = legacyExists ? this.legacyId : (managedId || this.legacyId);
    return legacyExists;
  }

  download(userId: string): Promise<string> {
    return this.request(userId, { method: 'GET' }, (response) => {
      if (!response.ok) throw new Error('No backup found for this user ID.');
      return response.text();
    });
  }

  async upload(content: string): Promise<string> {
    const token = await this.ensureToken();
    const id = `B-${hash(token)}`;
    await this.request(id, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: content,
    }, (response) => {
      if (!response.ok) throw new Error('The cloud backup API is unavailable.');
    });
    this.activeId = id;
    return id;
  }

  async delete(): Promise<void> {
    const token = await this.readToken();
    const id = token && `B-${hash(token)}`;
    if (!id || this.activeId !== id) {
      if (await this.hasBackup() && !MANAGED_ID_PATTERN.test(this.activeId)) {
        throw new Error('Delete this legacy backup from the JNbot version that created it.');
      }
      if (!id) return;
    }
    await this.request(id, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, (response) => {
      if (!response.ok) throw new Error('No managed backup found.');
    });
  }
}

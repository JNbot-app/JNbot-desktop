import crypto from 'crypto';
import { getPlatform } from '../../platform';
import { BackupTransport } from './BackupTransport';
import { readFile, writeFile } from 'fs/promises';
import zlib from 'zlib';
import { promisify } from 'util';
import type ScriptHandler_ from '../ScriptHandler';
import generateUID from '../../../UID';
import type { CustomProfile } from '../../../../common/profiles';
import type { ShareState } from '../../../../common/share';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

// ── Crypto constants ──────────────────────────────────────────────────────────
const BACKUP_VERSION = 4; // current envelope: HKDF-SHA256 + AES-256-GCM
const AES_ALGO = 'aes-256-gcm';
const AES_KEY_LEN = 32; // bytes
const AES_IV_LEN = 12; // bytes (96-bit — GCM standard)
const KDF_SALT_LEN = 32; // bytes
const MAC_ALGO = 'sha256';
const MAX_COMPRESSED_BYTES = 5 * 1024 * 1024;

// v3 legacy KDF
const KDF_DIGEST_V3 = 'sha512';
const KDF_ITERATIONS_V3 = 210_000;

// v4 KDF
const HKDF_HASH = 'SHA-256';
const HKDF_INFO = 'jnbot-cloud-backup-v4';
const MIN_SHARE_KEY_CHARS = 16; // ≈80 bits of base32 entropy; below this we treat the key as too weak to accept on encryption
const LOCAL_BACKUP_SHARE_KEY = 'jnbot-local-backup-v1';

// ── Types ─────────────────────────────────────────────────────────────────────
/** Plaintext payload — lives only in memory, never persisted as-is */
interface BackupPayload {
  version: number;
  uid: string;
  createdAt: number;
  settingsJson: string;
  pluginsJson: string;
  /** Absent in backups made before installs were carried along. */
  installedShares?: ShareState['installed'];
}

/**
 * What is actually stored in Backblaze.
 *
 * v4 (current) encryption scheme:
 *   key  = HKDF-SHA256(ikm=canonical(shareKey), salt=kdfSalt, info='jnbot-cloud-backup-v4', 64 bytes)
 *          → first 32 bytes = AES-256-GCM encryption key
 *          → last  32 bytes = HMAC-SHA256 MAC key
 *   data = gzip(JSON(BackupPayload))
 *   ct   = AES-256-GCM(data, encKey, iv)
 *   mac  = HMAC-SHA256(macKey, structural fields)
 *
 * v4 relies on the share key itself being high-entropy (125+ bits, generated
 * client-side, never user-chosen). That removes the brute-force surface that
 * a slow KDF would otherwise have to defend against — HKDF is sufficient.
 *
 * v3 (legacy, still decryptable) used PBKDF2-SHA512 with 210k iterations over
 * a user-chosen password. New uploads no longer produce v3 envelopes.
 */
interface EncryptedEnvelope {
  version: number;
  uidHash: string; // sha256(uid) — used as storage path, not secret
  uploadedAt: number; // Unix ms
  compression: 'gzip';
  algorithms: {
    kdf: 'pbkdf2-sha512' | 'hkdf-sha256';
    cipher: 'aes-256-gcm';
    mac: 'hmac-sha256';
  };
  kdfIterations?: number; // present only for v3 (pbkdf2-sha512)
  kdfSalt: string; // base64
  iv: string; // base64
  authTag: string; // base64 — GCM tag (16 bytes)
  ciphertext: string; // base64
  mac: string; // base64 — HMAC over all fields above
}

type CloudDownloadData = Pick<BackupPayload, 'settingsJson' | 'pluginsJson'> & {
  uploadedAt: number;
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null;

const enc = (v: Buffer | Uint8Array): string =>
  Buffer.from(v).toString('base64');
const dec = (s: string): Buffer => Buffer.from(s, 'base64');
const u8 = (v: Buffer | Uint8Array | string) =>
  typeof v === 'string' ? new TextEncoder().encode(v) : new Uint8Array(v);

// ── MAC input — every field that matters for integrity ────────────────────────
const macInput = (e: Omit<EncryptedEnvelope, 'mac'>): string => {
  // Insertion order matters: v3 envelopes were signed with `kdfIterations`
  // sitting between `algorithms` and `kdfSalt`. We must reproduce that exact
  // order for legacy MAC verification to succeed.
  const obj: Record<string, unknown> = {
    version: e.version,
    uidHash: e.uidHash,
    uploadedAt: e.uploadedAt,
    compression: e.compression,
    algorithms: e.algorithms,
  };
  if (e.kdfIterations !== undefined) obj.kdfIterations = e.kdfIterations;
  obj.kdfSalt = e.kdfSalt;
  obj.iv = e.iv;
  obj.authTag = e.authTag;
  obj.ciphertext = e.ciphertext;
  return JSON.stringify(obj);
};

// ── Share-key canonicalisation ────────────────────────────────────────────────
/**
 * Canonical form of a v4 share key: alphanumerics only, uppercase.
 *
 * Users may copy the key with or without the dashes we render, and we want
 * `K7M3Q-2X9RT-...` and `k7m3q2x9rt...` to derive the same bytes.
 */
const canonicalShareKey = (input: string | string[]): string => {
  const raw = (Array.isArray(input) ? input.join('') : input) ?? '';
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleaned.length === 0) throw new Error('Share key must not be empty.');
  return cleaned;
};

/**
 * v3 legacy: turns a single string or an ordered array of strings into one
 * deterministic secret. Length-prefixing prevents ambiguous merges
 * ("ab"|"c" ≠ "a"|"bc"). Trimmed but case-preserving — v3 users may have
 * picked passwords where case mattered.
 */
const normalizePasswordV3 = (input: string | string[]): string => {
  const parts = (Array.isArray(input) ? input : [input])
    .map((p) => p?.trim() ?? '')
    .filter((p) => p.length > 0);

  if (parts.length === 0) throw new Error('Password must not be empty.');
  return parts.map((p) => `${p.length}:${p}`).join('|');
};

// ─────────────────────────────────────────────────────────────────────────────

class CloudStorage {
  public readonly UID: string;
  public readonly scriptHandler: ScriptHandler_;
  private readonly uidHash: string;
  private readonly transport: BackupTransport;

  constructor(scriptHandler: ScriptHandler_, transport?: BackupTransport) {
    this.scriptHandler = scriptHandler;
    this.UID = generateUID();
    this.uidHash = crypto.createHash('sha256').update(this.UID).digest('hex');
    this.transport = transport ?? new BackupTransport(this.UID);
  }

  // ── Crypto ──────────────────────────────────────────────────────────────────

  /**
   * v4: HKDF-SHA256 over the high-entropy share key.
   *
   * The share key already supplies ≥125 bits of entropy, so a slow KDF
   * would only burn CPU. HKDF gives clean domain separation between the
   * AES key and the MAC key, and the random salt prevents cross-backup
   * key reuse even if the same share key were used twice.
   */
  private async deriveKeysHkdf(
    shareKey: string,
    salt: Buffer,
  ): Promise<{ encKey: Buffer; macKey: Buffer }> {
    const subtle = crypto.webcrypto.subtle;
    const key = await subtle.importKey('raw', u8(canonicalShareKey(shareKey)), 'HKDF', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'HKDF', hash: HKDF_HASH, salt: u8(salt), info: u8(HKDF_INFO) },
      key,
      AES_KEY_LEN * 2 * 8,
    );
    const okm = Buffer.from(bits);
    return {
      encKey: okm.subarray(0, AES_KEY_LEN),
      macKey: okm.subarray(AES_KEY_LEN),
    };
  }

  /** v3 legacy: PBKDF2-SHA512 over a user-chosen password. Decrypt-only. */
  private deriveKeysPbkdf2(
    password: string,
    salt: Buffer,
    iterations: number,
  ): { encKey: Buffer; macKey: Buffer } {
    const derived = crypto.pbkdf2Sync(
      password,
      salt,
      iterations,
      AES_KEY_LEN * 2,
      KDF_DIGEST_V3,
    );
    return {
      encKey: derived.subarray(0, AES_KEY_LEN),
      macKey: derived.subarray(AES_KEY_LEN),
    };
  }

  private computeMac(
    macKey: Buffer,
    envelope: Omit<EncryptedEnvelope, 'mac'>,
  ): Buffer {
    return crypto
      .createHmac(MAC_ALGO, macKey)
      .update(macInput(envelope))
      .digest();
  }

  private async encrypt(
    payload: BackupPayload,
    shareKey: string,
  ): Promise<EncryptedEnvelope> {
    const canonical = canonicalShareKey(shareKey);
    if (canonical.length < MIN_SHARE_KEY_CHARS) {
      throw new Error(
        `Share key must contain at least ${MIN_SHARE_KEY_CHARS} alphanumeric characters.`,
      );
    }

    const compressed = await gzip(JSON.stringify(payload));
    if (compressed.length > MAX_COMPRESSED_BYTES) {
      throw new Error(
        'Backup exceeds 5 MB after compression. Remove some data before uploading.',
      );
    }

    const kdfSalt = crypto.randomBytes(KDF_SALT_LEN);
    const iv = crypto.randomBytes(AES_IV_LEN);
    const { encKey, macKey } = await this.deriveKeysHkdf(canonical, kdfSalt);

    const subtle = crypto.webcrypto.subtle;
    const aesKey = await subtle.importKey('raw', u8(encKey), 'AES-GCM', false, ['encrypt']);
    const encrypted = Buffer.from(await subtle.encrypt({ name: 'AES-GCM', iv: u8(iv) }, aesKey, u8(compressed)));
    const ct = encrypted.subarray(0, -16);
    const authTag = encrypted.subarray(-16);

    const partial: Omit<EncryptedEnvelope, 'mac'> = {
      version: BACKUP_VERSION,
      uidHash: this.uidHash,
      uploadedAt: payload.createdAt,
      compression: 'gzip',
      algorithms: {
        kdf: 'hkdf-sha256',
        cipher: 'aes-256-gcm',
        mac: 'hmac-sha256',
      },
      kdfSalt: enc(kdfSalt),
      iv: enc(iv),
      authTag: enc(authTag),
      ciphertext: enc(ct),
    };

    return { ...partial, mac: enc(this.computeMac(macKey, partial)) };
  }

  private async decrypt(
    envelope: EncryptedEnvelope,
    secret: string | string[],
  ): Promise<BackupPayload> {
    let encKey: Buffer;
    let macKey: Buffer;

    if (envelope.algorithms.kdf === 'hkdf-sha256') {
      ({ encKey, macKey } = await this.deriveKeysHkdf(
        typeof secret === 'string' ? secret : secret.join(''),
        dec(envelope.kdfSalt),
      ));
    } else if (envelope.algorithms.kdf === 'pbkdf2-sha512') {
      const iterations = envelope.kdfIterations ?? KDF_ITERATIONS_V3;
      ({ encKey, macKey } = this.deriveKeysPbkdf2(
        normalizePasswordV3(secret),
        dec(envelope.kdfSalt),
        iterations,
      ));
    } else {
      throw new Error('Unsupported backup KDF.');
    }

    // 1. Verify MAC — detects tampering and wrong keys before touching AES
    const partial: Omit<EncryptedEnvelope, 'mac'> = { ...envelope };
    delete (partial as Partial<EncryptedEnvelope>).mac;

    const expectedMac = this.computeMac(macKey, partial);
    const providedMac = dec(envelope.mac);

    if (
      expectedMac.length !== providedMac.length ||
      !crypto.timingSafeEqual(expectedMac, providedMac)
    ) {
      throw new Error(
        'Authentication failed. The share key is incorrect, or the backup has been tampered with.',
      );
    }

    // 2. AES-GCM decryption (authTag gives a second integrity check)
    const iv = dec(envelope.iv);
    const authTag = dec(envelope.authTag);
    const ciphertext = dec(envelope.ciphertext);

    let decrypted: ArrayBuffer;
    try {
      const subtle = crypto.webcrypto.subtle;
      const aesKey = await subtle.importKey('raw', u8(encKey), 'AES-GCM', false, ['decrypt']);
      decrypted = await subtle.decrypt(
        { name: 'AES-GCM', iv: u8(iv) },
        aesKey,
        u8(Buffer.concat([ciphertext, authTag])),
      );
    } catch {
      throw new Error('Decryption failed. The backup may be corrupted.');
    }

    const decompressed = await gunzip(Buffer.from(decrypted));
    const text = new TextDecoder().decode(decompressed);
    const payload = JSON.parse(text) as unknown;

    if (!this.isBackupPayload(payload)) {
      throw new Error('Decrypted backup is missing expected fields.');
    }

    return payload;
  }

  // ── Type guards ─────────────────────────────────────────────────────────────

  private isBackupPayload(v: unknown): v is BackupPayload {
    return (
      isObj(v) &&
      typeof v.version === 'number' &&
      typeof v.uid === 'string' &&
      typeof v.createdAt === 'number' &&
      typeof v.settingsJson === 'string' &&
      typeof v.pluginsJson === 'string' &&
      (v.installedShares === undefined || isObj(v.installedShares))
    );
  }

  private isEncryptedEnvelope(v: unknown): v is EncryptedEnvelope {
    if (!isObj(v) || !isObj(v.algorithms)) return false;
    const algs = v.algorithms as Record<string, unknown>;
    const kdfOk = algs.kdf === 'pbkdf2-sha512' || algs.kdf === 'hkdf-sha256';
    return (
      typeof v.version === 'number' &&
      typeof v.uidHash === 'string' &&
      typeof v.uploadedAt === 'number' &&
      v.compression === 'gzip' &&
      kdfOk &&
      algs.cipher === AES_ALGO &&
      algs.mac === 'hmac-sha256' &&
      typeof v.kdfSalt === 'string' &&
      typeof v.iv === 'string' &&
      typeof v.authTag === 'string' &&
      typeof v.ciphertext === 'string' &&
      typeof v.mac === 'string'
    );
  }

  private async fetchEnvelope(userId: string): Promise<EncryptedEnvelope> {
    const parsed: unknown = JSON.parse(await this.transport.download(userId));
    if (!this.isEncryptedEnvelope(parsed)) throw new Error('Unrecognised backup format.');
    return parsed;
  }

  public getUserId(): string {
    return this.transport.userId;
  }

  /**
   * Cryptographically strong, human-transcribable share key.
   *
   * 25 base32 chars × 5 bits = 125 bits of entropy, grouped 5-5-5-5-5 with
   * dashes for legibility. The base32 alphabet (A–Z, 2–7) avoids ambiguity
   * across the 32-symbol space.
   */
  public static generateShareKey(): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; // RFC 4648 base32
    const bytes = crypto.randomBytes(25);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      if (i > 0 && i % 5 === 0) out += '-';
      out += alphabet[bytes[i] & 0x1f];
    }
    return out;
  }

  public async hasCloudData(): Promise<boolean> {
    return this.transport.hasBackup();
  }

  /**
   * Encrypt the current settings/plugins and upload to Backblaze.
   *
   * If no share key is supplied, a fresh high-entropy one is generated and
   * returned so the caller can show it to the user. Callers that supply a
   * share key must ensure it has sufficient entropy — the only validation
   * here is a minimum length floor.
   */
  public async upload(
    options: { shareKey?: string | string[] } = {},
  ): Promise<{ key: string; uploadedAt: number; shareKey: string }> {
    const shareKey =
      options.shareKey != null &&
      (Array.isArray(options.shareKey)
        ? options.shareKey.length > 0
        : options.shareKey.length > 0)
        ? Array.isArray(options.shareKey)
          ? options.shareKey.join('')
          : options.shareKey
        : CloudStorage.generateShareKey();

    const { content, createdAt } = await this.createBackupFile(shareKey);

    const userId = await this.transport.upload(content);
    return { key: userId, uploadedAt: createdAt, shareKey };
  }

  /**
   * Save the same encrypted JSON document that is uploaded to cloud storage.
   */
  public async exportToFile(): Promise<boolean> {
    const { content } = await this.createBackupFile(LOCAL_BACKUP_SHARE_KEY);
    const result = await getPlatform().saveFile({
      title: 'Save JNbot Backup',
      defaultName: 'JNbotBackup.json',
      content,
      filters: [{ name: 'JNbot Backup', extensions: ['json'] }],
    });
    return !result.canceled;
  }

  /**
   * Restore a backup document produced by either the local export or cloud
   * upload flow.
   */
  public async importFromFile(): Promise<boolean> {
    const result = await getPlatform().openFile({
      title: 'Select JNbot Backup',
      filters: [{ name: 'JNbot Backup', extensions: ['json'] }],
    });

    if (result.canceled || result.files.length === 0) return false;
    await this.importData(result.files[0].content, LOCAL_BACKUP_SHARE_KEY);
    return true;
  }

  /** Save a local encrypted backup without an Electron file picker. */
  public async exportToPath(filePath: string): Promise<void> {
    const { content } = await this.createBackupFile(LOCAL_BACKUP_SHARE_KEY);
    await writeFile(filePath, content, 'utf8');
  }

  /** Restore a local encrypted backup from an explicit path. */
  public async importFromPath(filePath: string): Promise<void> {
    await this.importData(await readFile(filePath, 'utf8'), LOCAL_BACKUP_SHARE_KEY);
  }

  /**
   * Download and decrypt this device's own backup (used when restoring on the same machine).
   */
  public async download(shareKey: string): Promise<CloudDownloadData> {
    await this.hasCloudData();
    const envelope = await this.fetchEnvelope(this.getUserId());
    const payload = await this.decrypt(envelope, shareKey);
    return {
      settingsJson: payload.settingsJson,
      pluginsJson: payload.pluginsJson,
      uploadedAt: envelope.uploadedAt,
    };
  }

  /**
   * Fetch and decrypt a backup belonging to another user (cross-device import).
   *
   * Accepts either a v4 share key (current) or a v3 password (legacy) — the
   * envelope's version dictates which derivation runs.
   */
  public async importSharedFromUser(options: {
    userId: string;
    shareKey: string | string[];
  }): Promise<void> {
    const envelope = await this.fetchEnvelope(options.userId);
    const payload = await this.decrypt(envelope, options.shareKey);

    await this.restorePayload(payload);
  }

  /**
   * Import from a raw JSON string (exported file) rather than directly from Backblaze.
   */
  public async importData(jsonString: string, shareKey: string): Promise<void> {
    const parsed = JSON.parse(jsonString) as unknown;
    if (!this.isEncryptedEnvelope(parsed))
      throw new Error('Unrecognised backup format.');

    const payload = await this.decrypt(parsed, shareKey);
    await this.restorePayload(payload);
  }

  /** Direct WebRTC transfers carry this encrypted envelope in memory only. */
  public async createDirectTransferArchive(): Promise<Buffer> {
    const { content } = await this.createBackupFile(LOCAL_BACKUP_SHARE_KEY);
    return Buffer.from(content, 'utf8');
  }

  public async importDirectTransferArchive(content: string): Promise<void> {
    await this.importData(content, LOCAL_BACKUP_SHARE_KEY);
  }

  private async createBackupFile(
    shareKey: string,
  ): Promise<{ content: string; createdAt: number }> {
    const settings = JSON.parse(this.scriptHandler.settings.toJSON());
    const profiles = this.scriptHandler.settings.profiles;
    if (profiles && Array.isArray(settings.profiles)) {
      settings.profiles = await Promise.all(
        (settings.profiles as CustomProfile[]).map((profile) =>
          profiles.buildBackupPayload(profile),
        ),
      );
    }
    const payload: BackupPayload = {
      version: BACKUP_VERSION,
      uid: this.UID,
      createdAt: Date.now(),
      settingsJson: JSON.stringify(settings),
      pluginsJson: this.scriptHandler.macros.toJSON({ allowUnsigned: true }),
      installedShares: this.scriptHandler.clientEvents.shares.state().installed,
    };

    return {
      content: JSON.stringify(await this.encrypt(payload, shareKey)),
      createdAt: payload.createdAt,
    };
  }

  private async restorePayload(payload: BackupPayload): Promise<void> {
    const settings = JSON.parse(payload.settingsJson);
    const profiles = this.scriptHandler.settings.profiles;
    if (profiles && Array.isArray(settings.profiles)) {
      settings.profiles = await Promise.all(
        (settings.profiles as CustomProfile[]).map((profile) =>
          profiles.restoreBackupProfile(profile),
        ),
      );
    }
    if (this.scriptHandler.settings.fromJSON(JSON.stringify(settings)) === false)
      throw new Error('Backup settings could not be restored');
    await this.scriptHandler.macros.fromJSON(payload.pluginsJson, 'restore');
    if (payload.installedShares)
      this.scriptHandler.clientEvents.shares.restoreInstalled(payload.installedShares);
  }

  public async deleteCloudData(): Promise<void> {
    await this.transport.delete();
  }
}

export default CloudStorage;

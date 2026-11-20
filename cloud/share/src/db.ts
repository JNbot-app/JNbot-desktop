import type { ShareKind, ShareRecord, ShareStatus, ShareVisibility } from '../../../src/common/share';

export interface ShareRow {
  id: string;
  owner_key: string;
  owner_name: string;
  kind: ShareKind;
  visibility: ShareVisibility;
  status: ShareStatus;
  note: string | null;
  live_revision: string | null;
  latest_revision: string;
  fallback_revision: string | null;
  reports: number;
  installs: number;
  created_at: number;
  updated_at: number;
}

interface RecordRow extends ShareRow {
  revision: string;
  listing: string;
  min_app_version: string;
  content_sha256: string;
  approval: string | null;
  has_banner: number;
  size: number;
  fb_listing: string | null;
  fb_content_sha256: string | null;
  fb_approval: string | null;
  fb_has_banner: number | null;
  fb_size: number | null;
  report_reasons?: string | null;
}

/** Which revision a record query joins: what downloads get, the latest, or the listed one. */
export const SERVED = 'COALESCE(s.live_revision, s.latest_revision)';
export const LATEST = 's.latest_revision';
export const LIVE = 's.live_revision';

export const recordQuery = (revision: string, where: string, extra = '') =>
  `SELECT s.*, r.revision, r.listing, r.min_app_version, r.content_sha256, r.approval,
          r.banner_type IS NOT NULL AS has_banner, r.size,
          f.listing AS fb_listing, f.content_sha256 AS fb_content_sha256, f.approval AS fb_approval,
          f.banner_type IS NOT NULL AS fb_has_banner, f.size AS fb_size${extra}
   FROM shares s JOIN share_revisions r ON r.share_id = s.id AND r.revision = ${revision}
   LEFT JOIN share_revisions f ON f.share_id = s.id AND f.revision = s.fallback_revision
   WHERE ${where}`;

export function toRecord(row: RecordRow): ShareRecord {
  return {
    id: row.id,
    kind: row.kind,
    ownerKey: row.owner_key,
    ownerName: row.owner_name,
    visibility: row.visibility,
    status: row.status,
    note: row.note,
    revision: row.revision,
    listing: row.listing,
    contentSha256: row.content_sha256,
    approval: row.approval,
    hasBanner: !!row.has_banner,
    size: row.size,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.fallback_revision && row.fb_listing
      ? {
          fallback: {
            revision: row.fallback_revision,
            listing: row.fb_listing,
            contentSha256: row.fb_content_sha256!,
            approval: row.fb_approval,
            hasBanner: !!row.fb_has_banner,
            size: row.fb_size!,
          },
        }
      : {}),
    ...(row.report_reasons !== undefined
      ? { reports: row.reports, reportReasons: row.report_reasons ? (JSON.parse(row.report_reasons) as string[]) : [] }
      : {}),
  };
}

/** What a link serves: not rejected submissions or takedowns, which have nothing live. */
export async function getRecord(env: Env, id: string): Promise<ShareRecord | null> {
  const row = await env.DB.prepare(
    recordQuery(SERVED, `s.id = ? AND NOT (s.status = 'rejected' AND s.live_revision IS NULL)`),
  )
    .bind(id)
    .first<RecordRow>();
  return row ? toRecord(row) : null;
}

export async function allRecords(env: Env, revision: string, where: string, extra = ''): Promise<ShareRecord[]> {
  const { results } = await env.DB.prepare(recordQuery(revision, where, extra)).all<RecordRow>();
  return results.map(toRecord);
}

export const getRow = (env: Env, id: string) =>
  env.DB.prepare('SELECT * FROM shares WHERE id = ?').bind(id).first<ShareRow>();

export const isListed = (row: Pick<ShareRow, 'visibility' | 'live_revision'>) =>
  row.visibility === 'public' && !!row.live_revision;

/** Bumps the catalog ETag; call whenever the listed set changes. */
export const bumpMarket = (env: Env) =>
  env.DB.prepare(
    `UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'market_version'`,
  );

/** Drops every revision of a share except `keep`. */
export const pruneRevisions = (env: Env, id: string, keep: Array<string | null>) => {
  const kept = keep.filter((revision): revision is string => !!revision);
  return env.DB.prepare(
    `DELETE FROM share_revisions WHERE share_id = ? AND revision NOT IN (SELECT value FROM json_each(?))`,
  ).bind(id, JSON.stringify(kept));
};

const ownedCount = async (env: Env, key: string, filter = '') =>
  (await env.DB.prepare(`SELECT COUNT(*) AS count FROM shares WHERE owner_key = ? ${filter}`)
    .bind(key)
    .first<number>('count')) ?? 0;

export const totalCount = (env: Env, key: string) => ownedCount(env, key);
export const linkCount = (env: Env, key: string) => ownedCount(env, key, `AND visibility = 'link'`);
export const pendingCount = (env: Env, key: string) =>
  ownedCount(env, key, `AND visibility = 'public' AND status = 'pending'`);

-- An older approved revision kept for apps too old for the live one (e.g. a
-- mobile release that lags the desktop one). At most one per share.
ALTER TABLE shares ADD COLUMN fallback_revision TEXT;

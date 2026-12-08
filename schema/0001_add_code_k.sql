-- Allow shift code K (研修) in requests.shift_code.
-- SQLite cannot change a CHECK constraint, so the table is rebuilt and every row is copied.
-- Run once per database BEFORE deploying the code that offers 研修:
--   local:      npx wrangler d1 execute kaigo-siftreq-db --local  --file schema/0001_add_code_k.sql
--   production: npx wrangler d1 execute kaigo-siftreq-db --remote --file schema/0001_add_code_k.sql  (back up first)
PRAGMA defer_foreign_keys = true;
CREATE TABLE requests_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  request_date TEXT NOT NULL,
  shift_code TEXT NOT NULL CHECK (shift_code IN ('H','O','N','A','Y','U','F','S','K')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(member_id, request_date),
  FOREIGN KEY(member_id) REFERENCES members(id) ON DELETE CASCADE
);
INSERT INTO requests_new (id, member_id, request_date, shift_code, created_at, updated_at)
  SELECT id, member_id, request_date, shift_code, created_at, updated_at FROM requests;
DROP TABLE requests;
ALTER TABLE requests_new RENAME TO requests;
CREATE INDEX IF NOT EXISTS idx_requests_date ON requests(request_date);
CREATE INDEX IF NOT EXISTS idx_requests_member_date ON requests(member_id, request_date);
UPDATE settings SET value = 'Y,U,F,S,K' WHERE key = 'allowed_codes' AND value = 'Y,U,F,S';

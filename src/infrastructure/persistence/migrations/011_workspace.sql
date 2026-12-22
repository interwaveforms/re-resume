-- Preserve all existing identifiers: records created before workspace support
-- belong to the original space. New identifiers carry a workspace namespace.
-- The same image may be supplied independently to two workspaces. Legacy IDs
-- and new home IDs must still deduplicate inside the original workspace.
DROP INDEX idx_attachment_sha;
CREATE UNIQUE INDEX idx_attachment_space_sha ON attachment (
  sha256, CASE WHEN substr(id, 1, 3) = 'ws_' THEN substr(id, 4, instr(substr(id, 4), '_') - 1) ELSE 'home' END
);

CREATE TABLE studio_state (
  id TEXT PRIMARY KEY NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  state_json TEXT NOT NULL CHECK (json_valid(state_json))
);

CREATE TABLE edition_file (
  workspace_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  PRIMARY KEY (workspace_id, digest)
);

CREATE TABLE resume_edition (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  resume_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('version', 'pdf', 'docx')),
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  digest TEXT,
  FOREIGN KEY (workspace_id, digest) REFERENCES edition_file (workspace_id, digest)
);
CREATE INDEX idx_resume_edition ON resume_edition (workspace_id, resume_id, created_at DESC);

/**
 * Plattformmigrationen (M1, docs/architecture/08-migrationen.md §1).
 * EINMAL VERÖFFENTLICHT, WIRD EINE MIGRATION NIE GEÄNDERT (AGENTS.md Regel 8). Neue Änderungen = neue Migration.
 */
export interface PlatformMigration {
  version: number;
  name: string;
  sql: string;
}

export const PLATFORM_MIGRATIONS: readonly PlatformMigration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
CREATE TABLE _forge_workspace (
  id         TEXT PRIMARY KEY NOT NULL,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  format     TEXT NOT NULL DEFAULT 'forge.workspace',
  settings   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings))
) STRICT;

CREATE TABLE _forge_device (
  id         TEXT PRIMARY KEY NOT NULL,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_local   INTEGER NOT NULL CHECK (is_local IN (0, 1))
) STRICT;

CREATE TABLE _forge_app (
  id              TEXT PRIMARY KEY NOT NULL,
  key             TEXT NOT NULL UNIQUE,
  active_revision INTEGER,
  draft_revision  INTEGER,
  archived_at     TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;

CREATE TABLE _forge_app_revision (
  app_id          TEXT NOT NULL REFERENCES _forge_app(id),
  revision        INTEGER NOT NULL,
  format_version  INTEGER NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('draft', 'published', 'superseded')),
  definition      TEXT NOT NULL CHECK (json_valid(definition)),
  sha256          TEXT NOT NULL,
  parent_revision INTEGER,
  created_at      TEXT NOT NULL,
  created_by      TEXT,
  source          TEXT NOT NULL DEFAULT 'studio' CHECK (source IN ('studio', 'import', 'ai', 'template', 'upgrade')),
  PRIMARY KEY (app_id, revision)
) STRICT;

CREATE TABLE _forge_schema_migration (
  id              TEXT PRIMARY KEY NOT NULL,
  app_id          TEXT NOT NULL REFERENCES _forge_app(id),
  from_revision   INTEGER,
  to_revision     INTEGER NOT NULL,
  plan            TEXT NOT NULL CHECK (json_valid(plan)),
  confirmed_steps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(confirmed_steps)),
  snapshot_ref    TEXT,
  applied_at      TEXT NOT NULL,
  hlc             TEXT NOT NULL
) STRICT;

CREATE TABLE _forge_journal (
  seq       INTEGER PRIMARY KEY,
  op_id     TEXT NOT NULL UNIQUE,
  hlc       TEXT NOT NULL,
  device_id TEXT NOT NULL,
  actor     TEXT NOT NULL,
  tx_id     TEXT NOT NULL,
  kind      TEXT NOT NULL,
  app_id    TEXT,
  table_id  TEXT,
  record_id TEXT,
  payload   TEXT NOT NULL CHECK (json_valid(payload)),
  synced_at TEXT
) STRICT;
CREATE INDEX _forge_journal_record ON _forge_journal(table_id, record_id);
CREATE INDEX _forge_journal_hlc ON _forge_journal(hlc);
CREATE INDEX _forge_journal_tx ON _forge_journal(tx_id);

CREATE TABLE _forge_blob (
  sha256     TEXT PRIMARY KEY NOT NULL,
  size       INTEGER NOT NULL,
  mime_type  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ref_count  INTEGER NOT NULL DEFAULT 0
) STRICT;
`,
  },
  {
    version: 2,
    name: 'client-op-id-und-entwuerfe',
    sql: `
ALTER TABLE _forge_journal ADD COLUMN client_op_id TEXT;
CREATE UNIQUE INDEX _forge_journal_client_op ON _forge_journal(client_op_id) WHERE client_op_id IS NOT NULL;

CREATE TABLE _forge_app_draft (
  app_id     TEXT PRIMARY KEY NOT NULL REFERENCES _forge_app(id),
  definition TEXT NOT NULL CHECK (json_valid(definition)),
  updated_at TEXT NOT NULL,
  updated_by TEXT
) STRICT;
`,
  },
  {
    version: 3,
    name: 'vorlagen',
    sql: `
CREATE TABLE _forge_template (
  id          TEXT PRIMARY KEY NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  payload     TEXT NOT NULL CHECK (json_valid(payload)),
  created_at  TEXT NOT NULL,
  created_by  TEXT
) STRICT;
`,
  },
  {
    version: 4,
    name: 'html-apps',
    sql: `
CREATE TABLE _forge_html_app (
  id              TEXT PRIMARY KEY NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  current_version INTEGER NOT NULL,
  settings        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings)),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;
CREATE TABLE _forge_html_version (
  app_id     TEXT NOT NULL REFERENCES _forge_html_app(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  sha256     TEXT NOT NULL,
  size       INTEGER NOT NULL,
  content    BLOB NOT NULL,
  file_name  TEXT,
  analysis   TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(analysis)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (app_id, version)
) STRICT;
CREATE TABLE _forge_html_state (
  app_id TEXT NOT NULL REFERENCES _forge_html_app(id) ON DELETE CASCADE,
  key    TEXT NOT NULL,
  value  TEXT NOT NULL,
  PRIMARY KEY (app_id, key)
) STRICT;
`,
  },
  {
    version: 5,
    name: 'app-verweise',
    sql: `CREATE TABLE _forge_app_reference (
      source TEXT NOT NULL, source_part TEXT NOT NULL, target TEXT NOT NULL, target_part TEXT NOT NULL,
      PRIMARY KEY(source, source_part, target, target_part)
    ) STRICT;
    CREATE INDEX _forge_app_reference_target ON _forge_app_reference(target, target_part);`,
  },
  {
    version: 6,
    name: 'synchronisation',
    sql: `
CREATE INDEX _forge_journal_unsynced ON _forge_journal(seq) WHERE synced_at IS NULL;
CREATE TABLE _forge_sync_pending (
  op_id       TEXT PRIMARY KEY NOT NULL,
  server_seq  INTEGER NOT NULL,
  op          TEXT NOT NULL CHECK (json_valid(op)),
  reason      TEXT NOT NULL,
  received_at TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE _forge_sync_conflict (
  id          TEXT PRIMARY KEY NOT NULL,
  op_id       TEXT NOT NULL,
  kind        TEXT NOT NULL,
  app_id      TEXT,
  table_id    TEXT,
  record_id   TEXT,
  field_id    TEXT,
  kept        TEXT,
  lost        TEXT,
  lost_hlc    TEXT,
  lost_device TEXT,
  detail      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  created_at  TEXT NOT NULL,
  resolved_at TEXT
) STRICT;
CREATE INDEX _forge_sync_conflict_open ON _forge_sync_conflict(created_at) WHERE resolved_at IS NULL;
`,
  },
  {
    version: 7,
    name: 'fremde-zuordnungen',
    sql: `
CREATE TABLE _forge_external_link (
  link_id     TEXT NOT NULL,
  external_id TEXT NOT NULL,
  record_id   TEXT NOT NULL,
  base        TEXT NOT NULL CHECK (json_valid(base)),
  synced_at   TEXT NOT NULL,
  PRIMARY KEY (link_id, external_id)
) STRICT;
CREATE UNIQUE INDEX _forge_external_link_record ON _forge_external_link(link_id, record_id);
`,
  },
];

export const PLATFORM_SCHEMA_VERSION = PLATFORM_MIGRATIONS[PLATFORM_MIGRATIONS.length - 1]!.version;

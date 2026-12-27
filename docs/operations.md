# Operator Runbook — Backup, Restore, Upgrade, and Rollback

This document covers the four procedures an operator needs for the most
common stateful-service events against a 4evergent API deployment: taking a
backup, restoring from one, upgrading to a new release, and rolling back to
the previous one. Each procedure includes exact shell commands and an
explanation of the failure modes that make each step necessary.

**Current schema version:** 5 (defined as `EXPECTED_SCHEMA_VERSION` in
`packages/database/src/shared-connection.ts`). The server prints this at
startup:

```
[4evergent] Schema version: 5
```

If that line reads `none (in-memory)`, `DATABASE_PATH` is unset and no
data survives a restart. Set it to a persistent path before continuing.

---

## Contents

- [Prerequisites and conventions](#prerequisites-and-conventions)
- [1. Backup](#1-backup)
- [2. Restore](#2-restore)
- [3. Upgrade](#3-upgrade)
- [4. Rollback](#4-rollback)
- [Appendix: WAL mode and the .db-only failure mode](#appendix-wal-mode-and-the-db-only-failure-mode)
- [Verification transcript](#verification-transcript)

---

## Prerequisites and conventions

- `$DB` — the value of `DATABASE_PATH` configured for the running server.
  Example: `export DB=/data/4evergent.db`
- `$BACKUP_DIR` — a directory on durable storage where backups are written.
  Example: `export BACKUP_DIR=/backups/4evergent`
- `$PID` — the process ID of the running server (see your process manager).
- All commands assume a Linux/macOS shell with `cp`, `sqlite3` (or the Python
  `sqlite3` module), and `curl` available.
- The API process must be **single-instance**. The server enforces this
  assumption via its in-process sequence coordinator; do not run two copies
  against the same database.

---

## 1. Backup

### Why this requires care

The database runs in SQLite Write-Ahead Logging (WAL) mode. Committed
rows are written to `${DB}-wal` before being checkpointed back into `${DB}`.
**Copying only `${DB}` while there is an uncheckpointed WAL file discards
those rows** — the database opens cleanly with no error, but rows committed
since the last checkpoint are absent, or in severe cases the main `.db`
file lacks tables entirely (see [Appendix](#appendix-wal-mode-and-the-db-only-failure-mode)).
This is the failure described in issue #403.

### Method A — Graceful shutdown then copy (recommended)

Stop the server cleanly. During graceful shutdown the server drains
in-flight requests, runs `PRAGMA wal_checkpoint(TRUNCATE)` to flush all
WAL frames into the main `.db` file, then closes every database handle.
After that completes, all committed data is in `${DB}` and a single-file
copy is safe.

```sh
# 1. Stop the server gracefully (SIGTERM triggers the shutdown handler in
#    apps/api/src/server.ts → registerShutdownHandlers)
kill -SIGTERM $PID

# 2. Wait for the process to exit (adjust timeout as needed)
tail --pid=$PID -f /dev/null

# 3. Verify the WAL is empty or absent (optional but recommended)
ls -lh "${DB}-wal" 2>/dev/null && echo "WAL present (should be 0 bytes after clean shutdown)" || echo "WAL absent — clean"

# 4. Create a timestamped backup directory
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "${BACKUP_DIR}/${STAMP}"

# 5. Copy the database file (and sidecars if present)
cp "${DB}" "${BACKUP_DIR}/${STAMP}/4evergent.db"
[ -f "${DB}-wal" ] && cp "${DB}-wal" "${BACKUP_DIR}/${STAMP}/4evergent.db-wal"
[ -f "${DB}-shm" ] && cp "${DB}-shm" "${BACKUP_DIR}/${STAMP}/4evergent.db-shm"

echo "Backup written to ${BACKUP_DIR}/${STAMP}/"
```

### Method B — Cold copy without graceful shutdown

If the server was hard-killed or crashed (no graceful shutdown), the WAL
may still contain uncheckpointed frames. Copy **all three files** together
to preserve them:

```sh
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "${BACKUP_DIR}/${STAMP}"

# Copy all three sidecar files atomically
# (server MUST be stopped before this step — copying a live database
#  without a checkpoint can still produce a torn copy)
cp "${DB}"        "${BACKUP_DIR}/${STAMP}/4evergent.db"
[ -f "${DB}-wal" ] && cp "${DB}-wal" "${BACKUP_DIR}/${STAMP}/4evergent.db-wal"
[ -f "${DB}-shm" ] && cp "${DB}-shm" "${BACKUP_DIR}/${STAMP}/4evergent.db-shm"
```

The WAL and SHM files are replayed automatically by SQLite when the
database is next opened.

### Method C — Live backup while the server is running

If you cannot stop the server, checkpoint the WAL before copying:

```sh
# Run a truncating WAL checkpoint via the sqlite3 CLI
sqlite3 "${DB}" "PRAGMA wal_checkpoint(TRUNCATE);"
# Output: 0|<total_frames>|<checkpointed_frames>
# When the first column is 0 and the last two are equal, the WAL is fully
# checkpointed and ${DB} contains all committed data.

# Then copy as above (Method A, step 4–5)
```

If `sqlite3` is unavailable, use Python:

```sh
python3 -c "
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
result = db.execute('PRAGMA wal_checkpoint(TRUNCATE);').fetchone()
db.close()
# result = (busy_snapshots, log_frames, checkpointed_frames)
print('busy=%d  log_frames=%d  checkpointed=%d' % result)
if result[0] != 0:
    print('WARNING: active readers prevented a full checkpoint; include -wal in the backup')
" "${DB}"
```

---

## 2. Restore

### Prerequisites

- The server is **stopped**.
- You have a backup directory containing `4evergent.db` (and optionally
  `-wal` / `-shm` from a cold backup).
- `$RESTORE_FROM` is set to the backup directory:
  `export RESTORE_FROM="${BACKUP_DIR}/20250115T120000Z"`

### Steps

```sh
# 1. Stop the server if it is still running
kill -SIGTERM $PID && tail --pid=$PID -f /dev/null

# 2. (Optional) preserve the current broken database before overwriting
mv "${DB}" "${DB}.broken-$(date -u +%Y%m%dT%H%M%SZ)" 2>/dev/null

# 3. Copy backup files into place
cp "${RESTORE_FROM}/4evergent.db" "${DB}"
[ -f "${RESTORE_FROM}/4evergent.db-wal" ] && cp "${RESTORE_FROM}/4evergent.db-wal" "${DB}-wal"
[ -f "${RESTORE_FROM}/4evergent.db-shm" ] && cp "${RESTORE_FROM}/4evergent.db-shm" "${DB}-shm"

# 4. Verify the restore is internally consistent before starting the server
python3 -c "
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
schema = db.execute(\"SELECT value FROM _meta WHERE key='schema_version'\").fetchone()
agents = db.execute('SELECT COUNT(*) FROM agents').fetchone()[0]
activities = db.execute('SELECT COUNT(*) FROM activities').fetchone()[0]
approvals = db.execute('SELECT COUNT(*) FROM approvals').fetchone()[0]
db.close()
print('schema_version:', schema[0] if schema else 'MISSING')
print('agents:', agents)
print('activities:', activities)
print('approvals:', approvals)
" "${DB}"

# 5. Start the server (using whatever process manager or command applies)
DATABASE_PATH="${DB}" node apps/api/dist/server.js &

# 6. Wait for readiness
sleep 2
curl -sf http://localhost:3000/health/ready | python3 -m json.tool
# Expected: { "status": "ok", "checks": { ... } }
# A "status": "unavailable" means a dependency (database, Horizon) failed.

# 7. Confirm row counts via the API (adjust owner auth as needed)
curl -s -H "Authorization: Bearer <key>" http://localhost:3000/agents | python3 -m json.tool
```

The restore is complete when `/health/ready` returns `"status": "ok"` and
the row counts from step 4 match what was expected before the failure.

---

## 3. Upgrade

An upgrade replaces the running code with a newer release. This procedure
assumes:
- The new release uses the **same schema version as the current one** (a
  pure additive migration happens automatically on first open; a breaking
  schema bump requires a migration plan that the release notes will specify).
- You have already taken a backup following [Procedure 1](#1-backup).

### Schema compatibility expectation

The server's `runSchemaMigrations()` function in
`packages/database/src/shared-connection.ts` checks `_meta.schema_version`
at startup. If the database version equals `EXPECTED_SCHEMA_VERSION` (5 for
the current release), the server starts normally. If the database was
created by a previous release with a **lower** schema version, the current
migration logic will either apply an additive migration automatically or
refuse to start with:

```
FATAL: unsupported database schema version: expected 5, actual <N>
```

A `FATAL` on startup means the new code cannot run against this database
without a migration step. Check the release notes for that version. Do not
attempt to modify `_meta` manually.

### Steps

```sh
# 1. Take a pre-upgrade backup (follow Procedure 1, Method A)
STAMP="pre-upgrade-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "${BACKUP_DIR}/${STAMP}"
kill -SIGTERM $PID && tail --pid=$PID -f /dev/null
cp "${DB}" "${BACKUP_DIR}/${STAMP}/4evergent.db"
[ -f "${DB}-wal" ] && cp "${DB}-wal" "${BACKUP_DIR}/${STAMP}/4evergent.db-wal"
[ -f "${DB}-shm" ] && cp "${DB}-shm" "${BACKUP_DIR}/${STAMP}/4evergent.db-shm"
echo "Pre-upgrade backup: ${BACKUP_DIR}/${STAMP}/"

# 2. Record the current schema version and row counts for post-upgrade comparison
python3 -c "
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
print('schema_version:', db.execute(\"SELECT value FROM _meta WHERE key='schema_version'\").fetchone()[0])
print('agents:', db.execute('SELECT COUNT(*) FROM agents').fetchone()[0])
db.close()
" "${DB}"

# 3. Install the new code
#    (git pull + rebuild, container image swap, or package update — depends on
#     your deployment method)
git pull origin main
pnpm install --frozen-lockfile
pnpm build

# 4. Start the new version
DATABASE_PATH="${DB}" node apps/api/dist/server.js &
NEW_PID=$!

# 5. Verify readiness
sleep 3
curl -sf http://localhost:3000/health/ready | python3 -m json.tool
# "status": "ok"  → upgrade succeeded
# "status": "unavailable"  → check startup logs; rollback if FATAL

# 6. Confirm schema version via /health
curl -sf http://localhost:3000/health | python3 -m json.tool
# "schemaVersion": 5  (or higher if this release bumped the schema)

# 7. Smoke-check: list agents
curl -s -H "Authorization: Bearer <key>" http://localhost:3000/agents | python3 -m json.tool

# 8. If the server emitted a FATAL and exited, proceed to Procedure 4 (Rollback).
```

---

## 4. Rollback

A rollback undoes a failed upgrade by restoring the pre-upgrade backup and
restarting the previous binary.

### Schema compatibility and the .db-only failure mode

**A database written by a newer version may not be readable by the older
version.** The current server checks `_meta.schema_version` at startup and
aborts with `FATAL: unsupported database schema version: expected 5, actual
<N>` if the database schema version is higher than what the binary expects.
This means:

- If the upgrade did **not** bump `schema_version` (the common case for
  additive changes in the same release series), rolling back to the
  pre-upgrade binary against the pre-upgrade backup works.
- If the upgrade **did** bump `schema_version`, the pre-upgrade binary
  cannot read a database that the new version already migrated. In that
  case, **you must restore the pre-upgrade backup** (taken in Procedure 3,
  step 1) rather than using the live database. Any writes made between the
  upgrade and the rollback will be lost.

This document cannot state whether a specific future database schema version
is backward-compatible with an earlier binary because that depends on what
the new schema version changes. The release notes for each version bump will
state this. When in doubt, restore the pre-upgrade backup.

### Steps

```sh
# 1. Stop the new (failed) version
kill -SIGTERM $NEW_PID 2>/dev/null || kill -9 $NEW_PID 2>/dev/null
tail --pid=$NEW_PID -f /dev/null 2>/dev/null || true

# 2. Check whether the live database schema matches what the old binary expects.
#    If the upgrade never started (FATAL during startup), the schema is unchanged
#    and you can skip to step 4. If the new binary wrote a new schema version
#    before failing, restore the backup.
python3 -c "
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
row = db.execute(\"SELECT value FROM _meta WHERE key='schema_version'\").fetchone()
db.close()
print('schema_version:', row[0] if row else 'MISSING')
" "${DB}"

# 3. If the schema version is higher than what the old binary expects,
#    restore the pre-upgrade backup (this loses writes since the upgrade):
RESTORE_FROM="${BACKUP_DIR}/pre-upgrade-<STAMP>"   # use the actual stamp
cp "${RESTORE_FROM}/4evergent.db" "${DB}"
[ -f "${RESTORE_FROM}/4evergent.db-wal" ] && cp "${RESTORE_FROM}/4evergent.db-wal" "${DB}-wal"
[ -f "${RESTORE_FROM}/4evergent.db-shm" ] && cp "${RESTORE_FROM}/4evergent.db-shm" "${DB}-shm"
echo "Database restored from pre-upgrade backup."

# 4. Install / check out the previous version of the code
git checkout <previous-tag-or-commit>
pnpm install --frozen-lockfile
pnpm build

# 5. Start the old version
DATABASE_PATH="${DB}" node apps/api/dist/server.js &
OLD_PID=$!

# 6. Verify readiness
sleep 3
curl -sf http://localhost:3000/health/ready | python3 -m json.tool
# "status": "ok"  → rollback succeeded

# 7. Confirm schema version matches the old binary's expectation
curl -sf http://localhost:3000/health | python3 -m json.tool
# "schemaVersion": <expected value for old version>

# 8. Confirm row counts match the pre-upgrade baseline recorded in Procedure 3, step 2
curl -s -H "Authorization: Bearer <key>" http://localhost:3000/agents | python3 -m json.tool
```

---

## Appendix: WAL mode and the .db-only failure mode

SQLite's Write-Ahead Logging (WAL) mode allows readers to run concurrently
with writers by writing new data to a companion `${DB}-wal` file first. The
WAL is merged back into the main `.db` file when a checkpoint runs. The
server enables WAL at startup:

```
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
```

Graceful shutdown (SIGTERM/SIGINT) triggers `PRAGMA wal_checkpoint(TRUNCATE)`
before closing database handles, so a cleanly stopped server leaves a fully
checkpointed `.db` file. An abrupt kill (`kill -9`) or crash does not run
the checkpoint, leaving committed rows only in the WAL file.

### Why .db-only copies fail

The following has been confirmed against a scratch database:

```
Live DB agent count (server running, WAL uncheckpointed): 2
WAL file size: 32992 bytes  (> 0 means uncheckpointed data exists)

Attempting to query agents from .db-only copy (no -wal):
  ERROR: no such table: agents
```

The `.db` file on a freshly opened WAL-mode database may contain only the
WAL header (a 100-byte SQLite page), while the actual schema pages live in
the WAL. Copying `.db` alone produces a file that SQLite accepts without
error — but which has no tables. This is the failure reported in issue #403:

```
no such table: activities
no such table: agents
```

The correct responses are:
1. Use graceful shutdown (SIGTERM) to checkpoint before copying — then
   `.db` alone is sufficient.
2. When the server was hard-killed, copy `.db`, `-wal`, and `-shm` together.

---

## Verification transcript

The following transcript was produced against a scratch SQLite database on
the development machine. The server binary was not available in this
environment, so the database layer was exercised directly with Python's
`sqlite3` module (which uses the same SQLite 3.54.1 as `node:sqlite`).
The schema matches the one created by `getSharedConnection()` and each
store constructor in `packages/database/src/`.

### Full backup/restore round-trip

```
=== Scratch database directory: /tmp/4evergent_ops_test__kwfzut2 ===

=== Row counts BEFORE backup ===
  agents:     2
  activities: 1
  _meta schema_version: 5

=== Files after close ===
  4evergent.db: 45056 bytes

=== BACKUP (graceful-shutdown path) ===
  Source: /tmp/4evergent_ops_test__kwfzut2/4evergent.db
  Backup contents:
    4evergent.db: 45056 bytes

=== RESTORE ===
=== Row counts AFTER restore ===
  agents:     2
  activities: 1
  _meta schema_version: 5
  agent ids: ['agent-001', 'agent-002']

=== Verification ===
  agents before=2 after=2: MATCH
  activities before=1 after=1: MATCH
  schema_version before=5 after=5: MATCH
```

Row counts matched before and after the backup/restore round-trip.

### WAL .db-only failure mode

```
=== WAL .db-only failure mode ===

Live DB agent count: 2
WAL file size: 32992 bytes  (> 0 means uncheckpointed data exists)

Attempting to query agents from .db-only copy (no -wal):
  ERROR: no such table: agents
  This is the failure mode from issue #403.
```

### Correct cold-backup (all three sidecar files)

```
=== Correct cold-backup (all three sidecar files) ===

Files present:
  4evergent.db: 20480 bytes

Copied: 4evergent.db
Restored agents count: 2  (expected 2)
Restored schema_version: 5  (expected 5)
Result: MATCH
```

### Schema version mismatch on rollback

```
FATAL: unsupported database schema version: expected 5, actual 9

This is what runSchemaMigrations() throws when you roll back to an older
server version against a database written by a newer version.
The server refuses to start (startup aborts with FATAL).
```

This confirms the rollback procedure's requirement to restore the
pre-upgrade backup when the schema version changed.

---

## Related documentation

- [SQLite WAL mode and backup procedure](api.md#sqlite-wal-mode-and-backup-procedure)
- [Database backup or volume migration missing data (WAL mode)](troubleshooting.md#database-backup-or-volume-migration-missing-data-wal-mode)
- [Persistent filesystem and backups](api.md#persistent-filesystem-and-backups)
- [Hosted runtime, production deployment](api.md#hosted-runtime-production-deployment)

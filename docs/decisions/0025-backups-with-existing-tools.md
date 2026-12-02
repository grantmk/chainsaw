# 0025. Backups with existing tools: WAL-G, docker-db-backup, rclone

- **Status:** Accepted (tools) · verify each tool's current license and R2 settings on first setup
- **Date:** 2026-12-02
- **Supersedes:** the hand-written nightly `pg_dump` backup job in [0008](0008-hosting.md) / [0011](0011-cloudflare-r2-instead-of-s3.md) (the R2 backup bucket stays)

## Context
Production data lives on one server: a Postgres database per environment, plus WordPress's MariaDB and uploads folder. Backups must go off the server, to the private R2 backups bucket, and be restorable. Per "don't rebuild the wheel", use existing tools rather than our own backup script.

## Decision
| What | Tool | How |
| --- | --- | --- |
| **Postgres, point-in-time restore** | **[WAL-G](https://github.com/wal-g/wal-g)** (Apache 2.0; used by GitLab and Supabase) | Built into our Postgres image (official `postgres` + the `wal-g` binary). It ships every database change continuously plus a daily full backup to R2 (S3-compatible endpoint, path-style addressing). It can restore **to any moment**, not just last night. It keeps 30 days |
| **Postgres, portable copy** | **[docker-db-backup](https://github.com/tiredofit/docker-db-backup)** (`tiredofit/db-backup`) | A nightly logical dump (`pg_dump`) to R2. It's a plain file that can be loaded into any Postgres version, anywhere, which keeps an app easy to move |
| **WordPress database** (MariaDB) | Same docker-db-backup container | Nightly dump to R2 |
| **WordPress uploads** | **[rclone](https://rclone.org)** (MIT) | Nightly copy of the uploads folder to R2 |
| Retention | R2 lifecycle rules + WAL-G's `delete retain` | 30 days |
| Server snapshots | VPS provider (where available) | A second layer, outside Cloudflare |

- All of these run as **Kamal accessories** ([0022](0022-kamal-deploys.md)). Credentials are scoped R2 tokens (backups bucket only) from Infisical.
- **Restore drill**, monthly (scripted glue): restore the latest WAL-G backup **and** the latest logical dump into scratch databases, run sanity checks, report, delete. The same commands are used to reproduce production-data bugs ([DEBUGGING](../DEBUGGING.md)).

## Alternatives considered
- **Our own `pg_dump` + upload script:** that's rebuilding the wheel.
- **pgBackRest** (MIT): equally capable. WAL-G is simpler to run in a container, and its S3-compatible setup is better documented.
- **Single-purpose "pg_dump to S3" images:** many small, thinly maintained projects. docker-db-backup covers Postgres and MariaDB in one maintained image.
- **WordPress backup plugins** (UpdraftPlus etc.): writing to S3-compatible storage is often a paid feature, and backups would differ from the rest of the stack.

## Consequences
- Point-in-time restore from day one, plus a portable dump for moving an app.
- One small custom image (Postgres + WAL-G binary). Everything else is off-the-shelf.
- WAL-G backups are tied to the Postgres major version. Major upgrades use the logical dump or a fresh base backup.

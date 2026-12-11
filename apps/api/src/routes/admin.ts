/**
 * Read routes for the admin dashboard (apps/admin; docs/adr/0033-admin-dashboard-built.md). Admin
 * actions stay on Better Auth's admin plugin (`/v1/auth/admin/*`), whose hook writes the audit log.
 */
import { and, asc, count, desc, eq, gte, ilike, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "@chainsaw/db";
import { schema } from "@chainsaw/db";
import {
  adminListQuerySchema,
  requestIdPrefix,
  type AdminAuditEntry,
  type AdminAuditListResponse,
  type AdminEmail,
  type AdminEmailListResponse,
  type AdminListQuery,
  type AdminRequestLookupResponse,
  type AdminStatsResponse,
  type AdminUser,
  type AdminUserDetailResponse,
  type AdminUserListResponse,
} from "@chainsaw/shared";
import type { Auth } from "../auth.ts";
import { HttpError } from "../errors.ts";
import { parseParams, parseQuery } from "../http.ts";
import { requireRole, requireSession } from "../session.ts";

const { users, sessions, emailLog, auditLog } = schema;

/** Escapes LIKE wildcards so a search for "a_b" means that text. */
function contains(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Only these columns can be sorted on; anything else is a 400. */
function orderBy(
  query: AdminListQuery,
  columns: Record<string, AnyPgColumn>,
  fallback: AnyPgColumn,
): SQL {
  const column = query.sort === undefined ? fallback : columns[query.sort];
  if (!column) {
    throw new HttpError(400, "validation_failed", "Can't sort by that.", {
      sort: [`Use one of: ${Object.keys(columns).join(", ")}`],
    });
  }
  return query.order === "asc" ? asc(column) : desc(column);
}

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

function toUser(u: typeof users.$inferSelect): AdminUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    emailVerified: u.emailVerified,
    role: u.role ?? "user",
    banned: u.banned ?? false,
    banReason: u.banReason,
    banExpires: isoOrNull(u.banExpires),
    createdAt: iso(u.createdAt),
  };
}

function toEmail(e: typeof emailLog.$inferSelect): AdminEmail {
  return {
    id: e.id,
    to: e.to,
    template: e.template,
    status: e.status,
    userId: e.userId,
    requestId: e.requestId,
    error: e.error,
    createdAt: iso(e.createdAt),
    sentAt: isoOrNull(e.sentAt),
  };
}

const auditColumns = {
  id: auditLog.id,
  actorUserId: auditLog.actorUserId,
  actorEmail: users.email,
  action: auditLog.action,
  targetType: auditLog.targetType,
  targetId: auditLog.targetId,
  requestId: auditLog.requestId,
  createdAt: auditLog.createdAt,
};

function toAudit(a: Omit<AdminAuditEntry, "createdAt"> & { createdAt: Date }): AdminAuditEntry {
  return { ...a, createdAt: iso(a.createdAt) };
}

function auditQuery(db: Db) {
  return db.select(auditColumns).from(auditLog).leftJoin(users, eq(users.id, auditLog.actorUserId));
}

export function adminRouter(deps: { auth: Auth; db: Db }): Router {
  const { db } = deps;
  const router = Router();
  router.use(requireSession(deps.auth), requireRole("admin"));

  router.get("/stats", async (_req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [all, recent, banned, failed] = await Promise.all([
      db.select({ n: count() }).from(users),
      db.select({ n: count() }).from(users).where(gte(users.createdAt, weekAgo)),
      db.select({ n: count() }).from(users).where(eq(users.banned, true)),
      db
        .select({ n: count() })
        .from(emailLog)
        .where(
          and(
            gte(emailLog.createdAt, weekAgo),
            sql`${emailLog.status} in ('failed', 'bounced', 'complained')`,
          ),
        ),
    ]);
    const body: AdminStatsResponse = {
      users: all[0]?.n ?? 0,
      newUsers7d: recent[0]?.n ?? 0,
      bannedUsers: banned[0]?.n ?? 0,
      failedEmails7d: failed[0]?.n ?? 0,
    };
    res.json(body);
  });

  router.get("/users", async (req, res) => {
    const query = parseQuery(adminListQuerySchema, req);
    const where = query.q
      ? or(ilike(users.email, contains(query.q)), ilike(users.name, contains(query.q)))
      : undefined;
    const sort = orderBy(
      query,
      { email: users.email, name: users.name, role: users.role, createdAt: users.createdAt },
      users.createdAt,
    );
    const [rows, total] = await Promise.all([
      db
        .select()
        .from(users)
        .where(where)
        .orderBy(sort, asc(users.id))
        .limit(query.perPage)
        .offset((query.page - 1) * query.perPage),
      db.select({ n: count() }).from(users).where(where),
    ]);
    const body: AdminUserListResponse = { data: rows.map(toUser), total: total[0]?.n ?? 0 };
    res.json(body);
  });

  router.get("/users/:id", async (req, res) => {
    const { id } = parseParams(z.object({ id: z.string().min(1).max(100) }), req);
    const [user] = await db.select().from(users).where(eq(users.id, id));
    if (!user) throw new HttpError(404, "not_found", "No user with that ID.");
    const [userSessions, emails] = await Promise.all([
      db
        .select()
        .from(sessions)
        .where(eq(sessions.userId, id))
        .orderBy(desc(sessions.createdAt))
        .limit(20),
      db
        .select()
        .from(emailLog)
        .where(or(eq(emailLog.userId, id), sql`lower(${emailLog.to}) = lower(${user.email})`))
        .orderBy(desc(emailLog.createdAt))
        .limit(20),
    ]);
    const body: AdminUserDetailResponse = {
      user: toUser(user),
      sessions: userSessions.map((s) => ({
        id: s.id,
        createdAt: iso(s.createdAt),
        expiresAt: iso(s.expiresAt),
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        impersonatedBy: s.impersonatedBy,
      })),
      emails: emails.map(toEmail),
    };
    res.json(body);
  });

  router.get("/emails", async (req, res) => {
    const query = parseQuery(adminListQuerySchema, req);
    const where = query.q ? ilike(emailLog.to, contains(query.q)) : undefined;
    const sort = orderBy(
      query,
      { createdAt: emailLog.createdAt, to: emailLog.to, status: emailLog.status },
      emailLog.createdAt,
    );
    const [rows, total] = await Promise.all([
      db
        .select()
        .from(emailLog)
        .where(where)
        .orderBy(sort, asc(emailLog.id))
        .limit(query.perPage)
        .offset((query.page - 1) * query.perPage),
      db.select({ n: count() }).from(emailLog).where(where),
    ]);
    const body: AdminEmailListResponse = { data: rows.map(toEmail), total: total[0]?.n ?? 0 };
    res.json(body);
  });

  router.get("/audit-log", async (req, res) => {
    const query = parseQuery(adminListQuerySchema, req);
    const where = query.q
      ? or(
          ilike(auditLog.action, contains(query.q)),
          ilike(auditLog.targetId, contains(query.q)),
          ilike(users.email, contains(query.q)),
        )
      : undefined;
    const sort = orderBy(
      query,
      { createdAt: auditLog.createdAt, action: auditLog.action },
      auditLog.createdAt,
    );
    const [rows, total] = await Promise.all([
      auditQuery(db)
        .where(where)
        .orderBy(sort, asc(auditLog.id))
        .limit(query.perPage)
        .offset((query.page - 1) * query.perPage),
      db
        .select({ n: count() })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorUserId))
        .where(where),
    ]);
    const body: AdminAuditListResponse = { data: rows.map(toAudit), total: total[0]?.n ?? 0 };
    res.json(body);
  });

  router.get("/requests/:id", async (req, res) => {
    const { id } = parseParams(z.object({ id: z.string().max(100) }), req);
    const prefix = requestIdPrefix(id);
    if (!prefix) {
      throw new HttpError(400, "validation_failed", "That isn't a request ID or error code.", {
        id: ["Paste a request ID or a code like ERR-3F9A1C2B."],
      });
    }
    const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const [audit, emails] = await Promise.all([
      auditQuery(db)
        .where(sql`lower(${auditLog.requestId}) like ${like}`)
        .orderBy(desc(auditLog.createdAt))
        .limit(50),
      db
        .select()
        .from(emailLog)
        .where(sql`lower(${emailLog.requestId}) like ${like}`)
        .orderBy(desc(emailLog.createdAt))
        .limit(50),
    ]);
    const body: AdminRequestLookupResponse = {
      query: prefix,
      audit: audit.map(toAudit),
      emails: emails.map(toEmail),
    };
    res.json(body);
  });

  return router;
}

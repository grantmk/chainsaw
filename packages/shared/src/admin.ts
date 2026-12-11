/**
 * The admin dashboard's read routes (`/v1/admin/*`, admin role only; docs/adr/0033-admin-dashboard-built.md).
 * Admin actions (ban, unban, set role, impersonate, revoke sessions) are Better Auth's admin plugin
 * endpoints under `/v1/auth/admin/*`, which write the audit log themselves.
 */
import { z } from "zod";

/** react-admin's list parameters: 1-based page, page size, one sort field, optional search. */
export const adminListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.string().max(40).optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
  q: z.string().trim().max(200).optional(),
});
export type AdminListQuery = z.infer<typeof adminListQuerySchema>;

const isoDate = z.iso.datetime({ offset: true });

export const adminUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  emailVerified: z.boolean(),
  role: z.string(),
  banned: z.boolean(),
  banReason: z.string().nullable(),
  banExpires: isoDate.nullable(),
  createdAt: isoDate,
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminSessionSchema = z.object({
  id: z.string(),
  createdAt: isoDate,
  expiresAt: isoDate,
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  impersonatedBy: z.string().nullable(),
});
export type AdminSession = z.infer<typeof adminSessionSchema>;

export const adminEmailSchema = z.object({
  id: z.string(),
  to: z.string(),
  template: z.string(),
  status: z.enum(["queued", "sent", "failed", "blocked", "bounced", "complained"]),
  userId: z.string().nullable(),
  requestId: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: isoDate,
  sentAt: isoDate.nullable(),
});
export type AdminEmail = z.infer<typeof adminEmailSchema>;

export const adminAuditEntrySchema = z.object({
  id: z.string(),
  actorUserId: z.string().nullable(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  requestId: z.string().nullable(),
  createdAt: isoDate,
});
export type AdminAuditEntry = z.infer<typeof adminAuditEntrySchema>;

function listOf<T extends z.ZodType>(item: T) {
  return z.object({ data: z.array(item), total: z.number().int().nonnegative() });
}

export const adminUserListResponseSchema = listOf(adminUserSchema);
export type AdminUserListResponse = z.infer<typeof adminUserListResponseSchema>;

export const adminUserDetailResponseSchema = z.object({
  user: adminUserSchema,
  sessions: z.array(adminSessionSchema),
  emails: z.array(adminEmailSchema),
});
export type AdminUserDetailResponse = z.infer<typeof adminUserDetailResponseSchema>;

export const adminEmailListResponseSchema = listOf(adminEmailSchema);
export type AdminEmailListResponse = z.infer<typeof adminEmailListResponseSchema>;

export const adminAuditListResponseSchema = listOf(adminAuditEntrySchema);
export type AdminAuditListResponse = z.infer<typeof adminAuditListResponseSchema>;

export const adminStatsResponseSchema = z.object({
  users: z.number().int(),
  newUsers7d: z.number().int(),
  bannedUsers: z.number().int(),
  failedEmails7d: z.number().int(),
});
export type AdminStatsResponse = z.infer<typeof adminStatsResponseSchema>;

/**
 * A request ID, or the short code users see (`ERR-3F9A1C2B`, the ID's first 8 hex digits). Returns the
 * lowercase prefix to search for, or null when it's neither.
 */
export function requestIdPrefix(input: string): string | null {
  const s = input.trim();
  const short = /^ERR-([0-9A-F]{8})$/i.exec(s);
  if (short?.[1]) return short[1].toLowerCase();
  if (/^[A-Za-z0-9-]{8,64}$/.test(s)) return s.toLowerCase();
  return null;
}

export const adminRequestLookupResponseSchema = z.object({
  query: z.string(),
  audit: z.array(adminAuditEntrySchema),
  emails: z.array(adminEmailSchema),
});
export type AdminRequestLookupResponse = z.infer<typeof adminRequestLookupResponseSchema>;

/**
 * Any admin list an app adds (`GET /v1/admin/<resource>` with the list query above): rows with an
 * `id`, the rest checked by the app's own schema on the server.
 */
export const adminRecordListResponseSchema = listOf(
  z.looseObject({ id: z.union([z.string(), z.number()]) }),
);
export type AdminRecordListResponse = z.infer<typeof adminRecordListResponseSchema>;

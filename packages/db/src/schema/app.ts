/**
 * App tables that every app built from chainsaw gets. App-specific tables go in their own files
 * next to this one. One database holds everything (docs/decisions/0023-one-database-no-content-system.md).
 */
import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.ts";

/** Every admin write action (docs/decisions/0007-admin-dashboard.md). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    requestId: text("request_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_created_at_idx").on(t.createdAt)],
);

export const emailStatus = pgEnum("email_status", [
  "queued",
  "sent",
  "failed",
  "blocked", // suppressed address or not on the staging allowlist
  "bounced",
  "complained",
]);

/** One row per email we try to send, so "I never got the email" can be traced. */
export const emailLog = pgTable(
  "email_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    to: text("to").notNull(),
    template: text("template").notNull(),
    status: emailStatus("status").notNull().default("queued"),
    providerMessageId: text("provider_message_id"),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    requestId: text("request_id"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    index("email_log_to_idx").on(t.to),
    index("email_log_provider_message_id_idx").on(t.providerMessageId),
  ],
);

/** Addresses we must not email again (hard bounces, complaints) to protect sender reputation. */
export const emailSuppression = pgTable("email_suppression", {
  email: text("email").primaryKey(),
  reason: text("reason", { enum: ["bounce", "complaint"] }).notNull(),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

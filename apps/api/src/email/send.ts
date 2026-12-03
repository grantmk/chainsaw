import { eq } from "drizzle-orm";
import type { Transporter } from "nodemailer";
import type { PgBoss } from "pg-boss";
import type { Env } from "@chainsaw/config";
import type { Db } from "@chainsaw/db";
import { emailLog, emailSuppression } from "@chainsaw/db/schema";
import { renderEmail, type EmailMessage } from "@chainsaw/emails";
import { QUEUES } from "../jobs.ts";

export interface EmailJob {
  emailLogId: string;
  to: string;
  message: EmailMessage;
}

/**
 * Records the email and queues it for the worker, so a slow or failing provider never slows the
 * API and failures retry (docs/decisions/0005-email-amazon-ses.md).
 */
export async function queueEmail(
  deps: { db: Db; boss: PgBoss },
  input: { to: string; message: EmailMessage; userId?: string; requestId?: string },
): Promise<string> {
  const to = input.to.trim().toLowerCase();
  const [row] = await deps.db
    .insert(emailLog)
    .values({
      to,
      template: input.message.template,
      userId: input.userId ?? null,
      requestId: input.requestId ?? null,
    })
    .returning({ id: emailLog.id });
  if (!row) throw new Error("Failed to record email");
  const job: EmailJob = { emailLogId: row.id, to, message: input.message };
  await deps.boss.send(QUEUES.email, job, { retryLimit: 5, retryBackoff: true });
  return row.id;
}

export interface DeliverDeps {
  db: Db;
  transport: Transporter;
  from: string;
  env: Pick<Env, "APP_ENV" | "EMAIL_ALLOWLIST">;
}

export type DeliveryResult = "sent" | "blocked";

/** Runs in the worker: suppression and staging-allowlist checks, render, send, record the outcome. */
export async function deliverEmail(deps: DeliverDeps, job: EmailJob): Promise<DeliveryResult> {
  const { db } = deps;
  const blockReason = await whyBlocked(deps, job.to);
  if (blockReason) {
    await db
      .update(emailLog)
      .set({ status: "blocked", error: blockReason })
      .where(eq(emailLog.id, job.emailLogId));
    return "blocked";
  }

  const rendered = await renderEmail(job.message);
  try {
    const info = await deps.transport.sendMail({ from: deps.from, to: job.to, ...rendered });
    await db
      .update(emailLog)
      .set({
        status: "sent",
        sentAt: new Date(),
        error: null,
        providerMessageId: providerMessageId(info.messageId),
      })
      .where(eq(emailLog.id, job.emailLogId));
    return "sent";
  } catch (error) {
    await db
      .update(emailLog)
      .set({ status: "failed", error: error instanceof Error ? error.message : String(error) })
      .where(eq(emailLog.id, job.emailLogId));
    throw error; // pg-boss retries with backoff
  }
}

async function whyBlocked(deps: DeliverDeps, to: string): Promise<string | null> {
  const [suppressed] = await deps.db
    .select({ reason: emailSuppression.reason })
    .from(emailSuppression)
    .where(eq(emailSuppression.email, to));
  if (suppressed) return `suppressed (${suppressed.reason})`;
  if (deps.env.APP_ENV === "staging" && !isAllowlisted(to, deps.env.EMAIL_ALLOWLIST)) {
    return "not on the staging EMAIL_ALLOWLIST";
  }
  return null;
}

export function isAllowlisted(to: string, allowlist: string[]): boolean {
  const domain = `@${to.split("@")[1] ?? ""}`;
  return allowlist.some((entry) => entry === to || entry === domain);
}

/** SES message IDs look like `<0102019...@eu-west-1.amazonses.com>`; bounce notifications use the bare ID. */
export function providerMessageId(messageId: string | undefined): string | null {
  if (!messageId) return null;
  const ses = /^<?([^@>]+)@[^>]*amazonses\.com>?$/.exec(messageId);
  return ses?.[1] ?? messageId;
}

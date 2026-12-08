/**
 * SES bounce/complaint notifications via SNS (docs/adr/0005-email-amazon-ses.md).
 * Hard bounces and complaints are added to the suppression list so we stop emailing them.
 */
import { eq } from "drizzle-orm";
import express, { Router } from "express";
import MessageValidator from "sns-validator";
import { z } from "zod";
import type { Db } from "@chainsaw/db";
import { emailLog, emailSuppression } from "@chainsaw/db/schema";
import { HttpError } from "../errors.ts";

export interface SnsVerifier {
  /** Rejects unless the message is genuinely signed by AWS SNS. */
  verify(message: Record<string, unknown>): Promise<void>;
}

export function awsSnsVerifier(): SnsVerifier {
  const validator = new MessageValidator();
  return {
    verify: (message) =>
      new Promise((resolve, reject) => {
        validator.validate(message, (err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

const snsEnvelope = z.object({
  Type: z.enum(["SubscriptionConfirmation", "Notification", "UnsubscribeConfirmation"]),
  TopicArn: z.string(),
  Message: z.string(),
  SubscribeURL: z.url().optional(),
});

const sesEvent = z.object({
  notificationType: z.string().optional(),
  eventType: z.string().optional(),
  mail: z.object({ messageId: z.string() }),
  bounce: z
    .object({
      bounceType: z.string(),
      bouncedRecipients: z.array(z.object({ emailAddress: z.string() })),
    })
    .optional(),
  complaint: z
    .object({ complainedRecipients: z.array(z.object({ emailAddress: z.string() })) })
    .optional(),
});

/** SNS subscription confirmation URLs must point at AWS SNS itself (prevents SSRF). */
const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;

export function sesWebhookRouter(deps: {
  db: Db;
  topicArn: string | undefined;
  verifier: SnsVerifier;
  confirmSubscription?: (url: string) => Promise<void>;
}): Router {
  const router = Router();
  const confirm =
    deps.confirmSubscription ??
    (async (url: string) => {
      await fetch(url);
    });

  // SNS posts JSON with Content-Type text/plain.
  router.post("/", express.text({ type: "*/*", limit: "256kb" }), async (req, res) => {
    if (!deps.topicArn) throw new HttpError(404, "not_found", "SES webhook is not configured.");

    let raw: unknown;
    try {
      raw = JSON.parse(String(req.body));
    } catch {
      throw new HttpError(400, "validation_failed", "Body is not JSON.");
    }
    if (typeof raw !== "object" || raw === null)
      throw new HttpError(400, "validation_failed", "Not an SNS message.");
    try {
      await deps.verifier.verify(raw as Record<string, unknown>);
    } catch {
      throw new HttpError(403, "forbidden", "SNS signature verification failed.");
    }
    const envelope = snsEnvelope.parse(raw);
    if (envelope.TopicArn !== deps.topicArn)
      throw new HttpError(403, "forbidden", "Unexpected SNS topic.");

    if (envelope.Type === "SubscriptionConfirmation") {
      const url = envelope.SubscribeURL ? new URL(envelope.SubscribeURL) : null;
      if (!url || url.protocol !== "https:" || !SNS_HOST.test(url.hostname)) {
        throw new HttpError(400, "validation_failed", "Invalid SubscribeURL.");
      }
      await confirm(url.toString());
      req.log.info({ topicArn: envelope.TopicArn }, "confirmed SES SNS subscription");
    } else if (envelope.Type === "Notification") {
      await handleSesEvent(deps.db, sesEvent.parse(JSON.parse(envelope.Message)));
    }
    res.status(204).end();
  });

  return router;
}

async function handleSesEvent(db: Db, event: z.infer<typeof sesEvent>): Promise<void> {
  const type = event.notificationType ?? event.eventType;
  let reason: "bounce" | "complaint" | null = null;
  let recipients: string[] = [];

  if (type === "Bounce" && event.bounce) {
    await db
      .update(emailLog)
      .set({ status: "bounced" })
      .where(eq(emailLog.providerMessageId, event.mail.messageId));
    if (event.bounce.bounceType === "Permanent") {
      reason = "bounce";
      recipients = event.bounce.bouncedRecipients.map((r) => r.emailAddress);
    }
  } else if (type === "Complaint" && event.complaint) {
    await db
      .update(emailLog)
      .set({ status: "complained" })
      .where(eq(emailLog.providerMessageId, event.mail.messageId));
    reason = "complaint";
    recipients = event.complaint.complainedRecipients.map((r) => r.emailAddress);
  }

  if (reason && recipients.length > 0) {
    await db
      .insert(emailSuppression)
      .values(
        recipients.map((email) => ({
          email: email.toLowerCase(),
          reason,
          details: { messageId: event.mail.messageId },
        })),
      )
      .onConflictDoNothing();
  }
}

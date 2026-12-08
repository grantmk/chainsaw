import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emailLog, emailSuppression } from "@chainsaw/db/schema";
import { startTestApp, type TestApp } from "../test/harness.ts";

const TOPIC = "arn:aws:sns:eu-west-1:123456789012:ses-events";
let t: TestApp;

beforeAll(async () => {
  t = await startTestApp({ SES_SNS_TOPIC_ARN: TOPIC });
}, 120_000);
afterAll(async () => t?.stop());
beforeEach(() => {
  t.verifier.valid = true;
});

function sns(body: Record<string, unknown>) {
  return request(t.app)
    .post("/v1/webhooks/ses")
    .set("content-type", "text/plain")
    .send(JSON.stringify(body));
}
function notification(event: Record<string, unknown>) {
  return sns({ Type: "Notification", TopicArn: TOPIC, Message: JSON.stringify(event) });
}

describe("SES webhook", () => {
  it("rejects messages without a valid AWS signature", async () => {
    t.verifier.valid = false;
    await notification({ notificationType: "Bounce", mail: { messageId: "m" } }).expect(403);
  });

  it("rejects other topics", async () => {
    await sns({
      Type: "Notification",
      TopicArn: "arn:aws:sns:eu-west-1:1:other",
      Message: "{}",
    }).expect(403);
  });

  it("confirms subscriptions only to real SNS hosts", async () => {
    const good = "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=abc";
    await sns({
      Type: "SubscriptionConfirmation",
      TopicArn: TOPIC,
      Message: "",
      SubscribeURL: good,
    }).expect(204);
    expect(t.confirmedSubscriptions).toContain(good);
    await sns({
      Type: "SubscriptionConfirmation",
      TopicArn: TOPIC,
      Message: "",
      SubscribeURL: "https://evil.example.com/steal",
    }).expect(400);
  });

  it("suppresses hard bounces and marks the email bounced", async () => {
    const [row] = await t.database.db
      .insert(emailLog)
      .values({
        to: "gone@example.com",
        template: "otp",
        status: "sent",
        providerMessageId: "ses-msg-1",
      })
      .returning();
    await notification({
      notificationType: "Bounce",
      mail: { messageId: "ses-msg-1" },
      bounce: {
        bounceType: "Permanent",
        bouncedRecipients: [{ emailAddress: "Gone@Example.com" }],
      },
    }).expect(204);
    const [suppressed] = await t.database.db
      .select()
      .from(emailSuppression)
      .where(eq(emailSuppression.email, "gone@example.com"));
    expect(suppressed?.reason).toBe("bounce");
    const [updated] = await t.database.db
      .select()
      .from(emailLog)
      .where(eq(emailLog.id, row?.id ?? ""));
    expect(updated?.status).toBe("bounced");
  });

  it("does not suppress soft (transient) bounces", async () => {
    await notification({
      notificationType: "Bounce",
      mail: { messageId: "ses-msg-2" },
      bounce: {
        bounceType: "Transient",
        bouncedRecipients: [{ emailAddress: "full@example.com" }],
      },
    }).expect(204);
    const rows = await t.database.db
      .select()
      .from(emailSuppression)
      .where(eq(emailSuppression.email, "full@example.com"));
    expect(rows).toEqual([]);
  });

  it("suppresses complaints", async () => {
    await notification({
      eventType: "Complaint",
      mail: { messageId: "ses-msg-3" },
      complaint: { complainedRecipients: [{ emailAddress: "angry@example.com" }] },
    }).expect(204);
    const [row] = await t.database.db
      .select()
      .from(emailSuppression)
      .where(eq(emailSuppression.email, "angry@example.com"));
    expect(row?.reason).toBe("complaint");
  });
});

describe("SES webhook when not configured", () => {
  let unconfigured: TestApp;
  beforeAll(async () => {
    unconfigured = await startTestApp();
  }, 120_000);
  afterAll(async () => unconfigured?.stop());

  it("returns 404", async () => {
    await request(unconfigured.app)
      .post("/v1/webhooks/ses")
      .set("content-type", "text/plain")
      .send("{}")
      .expect(404);
  });
});

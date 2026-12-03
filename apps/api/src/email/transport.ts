import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import nodemailer, { type Transporter } from "nodemailer";
import type { Env } from "@chainsaw/config";

/**
 * One sending path for every environment: SMTP to Mailpit in development, Amazon SES (v2 API)
 * in staging/production (docs/decisions/0005-email-amazon-ses.md). AWS credentials come from the
 * standard AWS_* environment variables.
 */
export function createMailTransport(env: Pick<Env, "SMTP_URL" | "SES_REGION">): Transporter {
  if (env.SMTP_URL) {
    return nodemailer.createTransport(env.SMTP_URL);
  }
  if (!env.SES_REGION) {
    throw new Error("Neither SMTP_URL nor SES_REGION is set; cannot send email.");
  }
  return nodemailer.createTransport({
    SES: { sesClient: new SESv2Client({ region: env.SES_REGION }), SendEmailCommand },
  });
}

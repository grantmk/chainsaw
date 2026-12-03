# 0005. Email: Amazon SES + React Email

- **Status:** Accepted (SES, React Email, Mailpit). Sending goes through nodemailer, whose SES transport wraps `@aws-sdk/client-sesv2`, so dev (SMTP) and production (SES) share one code path. Note: `email_log.to` is stored in plain text (needed to trace and suppress); logs never contain it. Sign-in emails have no `userId` (the user may not exist yet); rows are deleted with the account
- **Date:** 2026-11-30

## Context
Transactional email: sign-in codes, verification, notifications, receipts. SES is the given choice (cheap, reliable).

## Decision
- Send with **`@aws-sdk/client-sesv2`** from the pg-boss worker (not inline in the request), so a slow SES call never slows the API and failures retry.
- Write templates in **React Email** (`packages/emails`): TSX templates rendered to HTML + plain text, previewable locally.
- **Locally**, an SMTP/SES-compatible transport points at **Mailpit** (Docker), which catches every email in a web UI. Real email never goes out from dev.
- **Bounces and complaints:** an SES configuration set → SNS topic → API webhook, which marks addresses as suppressed so we stop sending to them (protects sender reputation).
- **Domain auth:** DKIM (Easy DKIM), SPF, DMARC on the sending domain. A custom MAIL FROM subdomain.

## Alternatives considered
- **Resend / Postmark:** nicer developer experience, higher cost; SES was specified.
- **Inline sending in request handlers:** simpler, but couples API latency to SES and loses retries.

## Consequences
- **SES starts in sandbox mode.** Request production access early for each AWS account/region.
- Every email is logged with recipient (hashed in logs), template, SES message ID, and `userId`, so "I never got the email" can be traced.

/**
 * Request/response shapes shared by the API and every client (CLAUDE.md: never duplicate types).
 */
import { z } from "zod";

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  appEnv: z.enum(["development", "staging", "production"]),
  version: z.string(),
  gitSha: z.string(),
  checks: z.object({ database: z.enum(["ok", "error"]) }),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const errorCodeSchema = z.enum([
  "validation_failed",
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "rate_limited",
  "payload_too_large",
  "upgrade_required",
  "internal_error",
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Every API error looks like this. `requestId` is what users quote and support searches for. */
export const errorResponseSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    requestId: z.string(),
    fields: z.record(z.string(), z.array(z.string())).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.email(),
    name: z.string(),
    emailVerified: z.boolean(),
  }),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export * from "./admin.ts";

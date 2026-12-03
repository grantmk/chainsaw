/**
 * Input validation for routes. Parse every input with a schema from @chainsaw/shared; a bad input
 * throws ZodError, which the error handler turns into 400 `validation_failed` with field errors.
 *
 *   const body = parseBody(createNoteRequestSchema, req);
 */
import type { Request } from "express";
import type { z } from "zod";

export function parseBody<T extends z.ZodType>(schema: T, req: Request): z.infer<T> {
  return schema.parse(req.body ?? {});
}

export function parseQuery<T extends z.ZodType>(schema: T, req: Request): z.infer<T> {
  return schema.parse(req.query);
}

export function parseParams<T extends z.ZodType>(schema: T, req: Request): z.infer<T> {
  return schema.parse(req.params);
}

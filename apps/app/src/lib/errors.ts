import { ApiError } from "@chainsaw/api-client";

/** Message for users, with a short code they can quote to support (docs/DEBUGGING.md). */
export function userMessage(error: unknown): string {
  if (error instanceof ApiError) return `${error.message} (${error.shortCode})`;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "Something went wrong.";
}

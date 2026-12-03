/**
 * Every analytics event name and its properties, in one place, so there are no typo'd event names
 * (docs/decisions/0006-analytics-and-errors-posthog.md). Add new events here.
 */
export interface AnalyticsEvents {
  sign_in_code_requested: Record<string, never>;
  signed_in: { method: "email_otp" | "apple" | "google" };
  signed_out: Record<string, never>;
  account_deleted: Record<string, never>;
  update_required_shown: { appVersion: string };
  debug_menu_opened: Record<string, never>;
}
export type AnalyticsEventName = keyof AnalyticsEvents;

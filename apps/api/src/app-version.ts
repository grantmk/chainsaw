import type { RequestHandler } from "express";
import semver from "semver";
import { HttpError } from "./errors.ts";

/**
 * Old app versions stay installed for months (docs/PUBLISHING.md, "Backwards compatibility rule").
 * When an app sends `x-app-version` below MIN_APP_VERSION, answer 426 so it shows "please update".
 * Requests without a (valid) version pass: browsers, webhooks, and we never lock people out by mistake.
 */
export function requireMinAppVersion(minVersion: string | undefined): RequestHandler {
  return (req, _res, next) => {
    const version = req.get("x-app-version");
    if (minVersion && version && semver.valid(version) && semver.lt(version, minVersion)) {
      throw new HttpError(
        426,
        "upgrade_required",
        "This version of the app is no longer supported. Please update.",
      );
    }
    next();
  };
}

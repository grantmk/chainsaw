/**
 * The chainsaw template's GitHub repository (`owner/name`): the place every app is copied from.
 * An app whose `origin` still points here hasn't got its own repository yet; the Assistant's GitHub
 * step moves it to `upstream` (docs/adr/0030). Forks of the template: change it to your fork.
 */
export const TEMPLATE_REPO = "grantmk/chainsaw";

// Who owns which path in an app (ADR 0031). The template owns every file it ships, so updates
// replace them, except the lists below. Prefixes ending in "/" cover a whole folder.

/** Folders only the template writes to: an app adding a file here is a local patch too. */
export const TEMPLATE_ONLY = [
  "tools/",
  "apps/assistant/",
  "packages/agent-skills/",
  "infra/",
  "docs/adr/",
  "docs/agents/",
] as const;

/** The app's own: its identity, its docs and migrations. Template updates never touch these. */
export const APP_OWNED = [
  "chainsaw.config.ts",
  "README.md",
  "docs/SPEC.md",
  "docs/app/",
  "apps/app/assets/",
  // Made from the app's picture on the Look step (docs/adr/0045).
  "apps/desktop/src-tauri/icons/",
  // The marketing site's look is each app's own; the chainsaw-site plugin stays the template's.
  "apps/site/theme/",
  "packages/db/app-migrations/",
  "packages/db/src/app-schema/",
] as const;

/**
 * Edited by both: registration lists a feature adds one line to, manifests and the lock file.
 * Keep each registration a one-line entry so merges stay line-level.
 */
export const SHARED = [
  "package.json",
  "pnpm-lock.yaml",
  "skills-lock.json",
  ".env.example",
  ".gitignore",
  "packages/config/src/env.ts",
  "packages/shared/src/index.ts",
  "packages/api-client/src/index.ts",
  "packages/telemetry/src/events.ts",
  "packages/emails/src/index.ts",
  "apps/api/src/app.ts",
  "apps/app/src/app/_layout.tsx",
  "apps/app/src/app/index.tsx",
  "apps/admin/src/App.tsx",
] as const;

function matches(path: string, list: readonly string[]): boolean {
  return list.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

/** Who owns a repo-relative path (forward slashes), given the template's file list. */
export function ownerOf(
  path: string,
  templateFiles: ReadonlySet<string>,
): "template" | "app" | "shared" {
  if (matches(path, APP_OWNED)) return "app";
  // Every package.json is a manifest both sides add dependencies to.
  if (matches(path, SHARED) || path.endsWith("/package.json")) return "shared";
  if (matches(path, TEMPLATE_ONLY) || templateFiles.has(path)) return "template";
  return "app";
}

/** The app's changes to template-owned paths: send each upstream, or accept it as a difference. */
export function localPatches(
  changed: readonly string[],
  templateFiles: ReadonlySet<string>,
): string[] {
  return changed.filter((path) => ownerOf(path, templateFiles) === "template");
}

/** `owner/name` for a GitHub remote URL (https, ssh or scp-style), else null. */
export function gitHubRepoOf(url: string): string | null {
  const match =
    /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(
      url.trim(),
    );
  return match ? `${match[1] ?? ""}/${match[2] ?? ""}` : null;
}

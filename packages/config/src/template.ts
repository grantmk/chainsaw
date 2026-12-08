/**
 * The chainsaw template's GitHub repository (`owner/name`): the place every app is copied from.
 * An app whose `origin` still points here hasn't got its own repository yet; the Assistant's GitHub
 * step moves it to `upstream` (docs/adr/0030). Forks of the template: change it to your fork.
 */
export const TEMPLATE_REPO = "grantmk/chainsaw";

/** `owner/name` for a GitHub remote URL (https, ssh or scp-style), else null. */
export function gitHubRepoOf(url: string): string | null {
  const match =
    /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(
      url.trim(),
    );
  return match ? `${match[1] ?? ""}/${match[2] ?? ""}` : null;
}

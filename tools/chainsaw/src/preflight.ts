/**
 * Pure checks that decide whether a commit may be shipped (docs/ENVIRONMENTS.md, `chainsaw ship`).
 * Kept free of I/O so it can be unit-tested; `git.ts` gathers the facts.
 */

export interface RepoState {
  branch: string | null; // null when HEAD is detached
  dirtyFiles: string[]; // from `git status --porcelain`
  upstream: string | null; // e.g. "origin/main", null when no upstream is set
  remote: string | null; // the branch's configured remote, e.g. "origin"
  aheadOfUpstream: number; // local commits not yet pushed
  behindUpstream: number; // remote commits not yet pulled
}

export interface PreflightOptions {
  /** Branch that is allowed to ship. Default "main". */
  branch: string;
}

export function preflightProblems(state: RepoState, options: PreflightOptions): string[] {
  const problems: string[] = [];

  if (state.branch === null) {
    problems.push(`HEAD is detached; check out "${options.branch}" first.`);
  } else if (state.branch !== options.branch) {
    problems.push(`On branch "${state.branch}"; only "${options.branch}" can be shipped.`);
  }

  if (state.dirtyFiles.length > 0) {
    const shown = state.dirtyFiles.slice(0, 5).join(", ");
    const more = state.dirtyFiles.length > 5 ? ` (+${state.dirtyFiles.length - 5} more)` : "";
    problems.push(`Working tree has uncommitted changes: ${shown}${more}. Commit or stash them.`);
  }

  if (
    state.upstream !== null &&
    state.branch !== null &&
    state.remote !== null &&
    state.upstream !== `${state.remote}/${state.branch}`
  ) {
    problems.push(
      `"${state.branch}" tracks ${state.upstream}, not ${state.remote}/${state.branch}; fix with git branch -u.`,
    );
  }

  if (state.upstream === null) {
    problems.push("Branch has no upstream; push it first (git push -u origin <branch>).");
  } else {
    if (state.aheadOfUpstream > 0) {
      problems.push(
        `${state.aheadOfUpstream} local commit(s) not pushed to ${state.upstream}; push first.`,
      );
    }
    if (state.behindUpstream > 0) {
      problems.push(
        `${state.upstream} has ${state.behindUpstream} commit(s) you don't have; pull first.`,
      );
    }
  }

  return problems;
}

import { describe, expect, it } from "vitest";
import { preflightProblems, type RepoState } from "./preflight.ts";

const clean: RepoState = {
  branch: "main",
  dirtyFiles: [],
  upstream: "origin/main",
  remote: "origin",
  aheadOfUpstream: 0,
  behindUpstream: 0,
};
const options = { branch: "main" };

describe("preflightProblems", () => {
  it("passes a clean, pushed main", () => {
    expect(preflightProblems(clean, options)).toEqual([]);
  });

  it("rejects the wrong branch and a detached HEAD", () => {
    expect(preflightProblems({ ...clean, branch: "feature" }, options)[0]).toMatch(/feature/);
    expect(preflightProblems({ ...clean, branch: null }, options)[0]).toMatch(/detached/);
  });

  it("rejects uncommitted changes and summarises long lists", () => {
    const dirtyFiles = ["a", "b", "c", "d", "e", "f", "g"];
    const [problem] = preflightProblems({ ...clean, dirtyFiles }, options);
    expect(problem).toMatch(/uncommitted/);
    expect(problem).toMatch(/\+2 more/);
  });

  it("rejects unpushed, unpulled and upstream-less branches", () => {
    expect(preflightProblems({ ...clean, aheadOfUpstream: 2 }, options)[0]).toMatch(/not pushed/);
    expect(preflightProblems({ ...clean, behindUpstream: 1 }, options)[0]).toMatch(/pull first/);
    expect(preflightProblems({ ...clean, upstream: null }, options)[0]).toMatch(/no upstream/);
  });

  it("reports every problem at once", () => {
    const state: RepoState = { ...clean, branch: "x", dirtyFiles: ["a"], aheadOfUpstream: 1 };
    expect(preflightProblems(state, options)).toHaveLength(4); // wrong branch, dirty, wrong upstream, unpushed
  });

  it("rejects a branch tracking a different upstream branch", () => {
    expect(preflightProblems({ ...clean, upstream: "origin/other" }, options)[0]).toMatch(
      /tracks origin\/other/,
    );
  });
});

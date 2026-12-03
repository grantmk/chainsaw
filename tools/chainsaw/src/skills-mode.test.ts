import { describe, expect, it } from "vitest";
import { skillsMode } from "./skills-mode.ts";

const local = { sourceType: "node_modules", source: "@chainsaw/agent-skills" };
const remote = { sourceType: "github", source: "mattpocock/skills" };

describe("skillsMode", () => {
  it("links only chainsaw's own skills in the template (no lock, or local entries only)", () => {
    expect(skillsMode(null)).toBe("local");
    expect(skillsMode(JSON.stringify({ version: 2, skills: { "chainsaw-feature": local } }))).toBe(
      "local",
    );
  });

  it("restores everything once a project has been kicked off", () => {
    expect(
      skillsMode(
        JSON.stringify({ version: 2, skills: { "chainsaw-feature": local, tdd: remote } }),
      ),
    ).toBe("all");
  });
});

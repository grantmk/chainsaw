/**
 * Which skills to set up during bootstrap. The template's skills-lock.json only holds chainsaw's own
 * skills (packaged in @chainsaw/agent-skills), so nothing is downloaded until a project is kicked
 * off; after kickoff the lock also records the referenced third-party skills (docs/SKILLS.md).
 */
export type SkillsMode = "local" | "all";

export function skillsMode(lockJson: string | null): SkillsMode {
  if (!lockJson) return "local";
  const lock = JSON.parse(lockJson) as { skills?: Record<string, { sourceType?: string }> };
  const remote = Object.values(lock.skills ?? {}).some((s) => s.sourceType !== "node_modules");
  return remote ? "all" : "local";
}

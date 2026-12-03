import type { AppConfig } from "@chainsaw/config";

/** Values from the chainsaw template that must be replaced before an app ships anywhere. */
export function placeholderProblems(config: AppConfig): string[] {
  const problems: string[] = [];
  const domains = Object.entries(config.domains).filter(([, host]) =>
    /(^|\.)example\.(com|org|net)$/.test(host),
  );
  if (domains.length > 0)
    problems.push(`domains still use example.com: ${domains.map(([k]) => k).join(", ")}`);
  if (Object.values(config.servers).some((h) => /(^|\.)example\.(com|org|net)$/.test(h))) {
    problems.push("servers still point at example.com");
  }
  for (const key of ["bundleId", "androidPackage"] as const) {
    if (config[key].startsWith("com.example.")) problems.push(`${key} is still ${config[key]}`);
  }
  if (config.name === "My App") problems.push('name is still "My App"');
  if (/example\.com>$/.test(config.emailFrom)) problems.push("emailFrom still uses example.com");
  return problems.map((p) => `chainsaw.config.ts: ${p}`);
}

import appConfig from "../../../../chainsaw.config.ts";

export const theme = {
  primary: appConfig.brand.primary,
  background: appConfig.brand.background,
  text: "#111827",
  muted: "#6B7280",
  border: "#E5E7EB",
  danger: "#DC2626",
  radius: 10,
  space: (n: number) => n * 4,
} as const;

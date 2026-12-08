// The app's own tables (app-owned, ADR 0031): one file per feature, exported here in one line,
// e.g. `export * from "./notes.ts";`. Reference users with onDelete: "cascade". Their migrations
// go to ../../app-migrations with `pnpm --filter @chainsaw/db db:generate --name <feature>`.
// chainsaw's own tables are in ../schema.
export {};

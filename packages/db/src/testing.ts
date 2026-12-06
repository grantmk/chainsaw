/**
 * Test helper: a real, throwaway Postgres (Testcontainers) with every migration applied.
 * We test against real Postgres, never mocks (docs/STACK.md). Needs Docker running.
 */
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { runMigrations } from "./migrate.ts";

/** Same major version as infra/docker-compose.yml and production. */
export const POSTGRES_IMAGE = "postgres:18-alpine";

export interface TestDatabase {
  url: string;
  stop(): Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    POSTGRES_IMAGE,
  ).start();
  const url = container.getConnectionUri();
  await runMigrations(url);
  return {
    url,
    stop: async () => {
      await container.stop();
    },
  };
}

import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Start every E2E run from an empty data directory (SQLite + stored files). */
export default async function globalSetup(): Promise<void> {
  await rm(fileURLToPath(new URL('./.data', import.meta.url)), {
    recursive: true,
    force: true,
  });
}

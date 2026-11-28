import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config';
import { loadConfig } from '../config';
import { runCleanup } from '../cleanup';
import { openDb } from '../db';
import { LocalStorage } from '../storage/local';

/**
 * Cleanup only needs `DATA_DIR`. `loadConfig` is the single source of that
 * default, but it requires the auth secrets; supply placeholders when they are
 * absent because this command never authenticates.
 */
function loadCleanupConfig(): Config {
  return loadConfig({
    ...process.env,
    APP_PASSWORD: process.env.APP_PASSWORD ?? 'cleanup',
    SESSION_SECRET: process.env.SESSION_SECRET ?? 'cleanup',
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const apply = process.argv.slice(2).includes('--apply');

  let config: Config;
  try {
    config = loadCleanupConfig();
  } catch (error) {
    console.error(`无法读取配置：${errorMessage(error)}`);
    process.exitCode = 1;
    return;
  }

  const dbPath = join(config.dataDir, 'm-doc.sqlite');
  if (!existsSync(config.dataDir) || !existsSync(dbPath)) {
    console.error(
      `找不到数据目录或数据库（${dbPath}）。请确认 DATA_DIR 指向包含 m-doc.sqlite 的数据目录，并在服务停止后运行清理。`
    );
    process.exitCode = 1;
    return;
  }

  const db = openDb(config.dataDir);
  try {
    const report = await runCleanup({
      db,
      storage: new LocalStorage(config.dataDir),
      apply,
    });
    console.log(JSON.stringify(report, null, 2));
    if (apply) {
      console.error('清理完成。');
    } else {
      console.error('以上为预演清单，未删除任何数据。确认后使用 --apply 执行删除。');
    }
  } finally {
    db.close();
  }
}

void main().catch((error) => {
  console.error(`清理失败：${errorMessage(error)}`);
  process.exitCode = 1;
});

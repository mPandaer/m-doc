import { loadConfig } from './config';
import { buildApp } from './app';
import { openDb } from './db';
import { LocalStorage } from './storage/local';

const config = loadConfig();
const db = openDb(config.dataDir);
const app = buildApp({ config, db, storage: new LocalStorage(config.dataDir) });

let shuttingDown = false;

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    // Stop accepting new requests and let in-flight requests finish.
    await app.close();
    // Fold the WAL back into the main database so the data directory can be
    // copied safely once the process has exited.
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());

app.listen({ port: config.port, host: config.host }).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

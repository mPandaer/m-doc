import { loadConfig } from './config';
import { buildApp } from './app';
import { openDb } from './db';
import { LocalStorage } from './storage/local';

const config = loadConfig();
const db = openDb(config.dataDir);
const app = buildApp({ config, db, storage: new LocalStorage(config.dataDir) });

app.listen({ port: config.port, host: config.host }).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

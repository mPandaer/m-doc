import { loadConfig } from './config';
import { buildApp } from './app';
import { openDb } from './db';

const config = loadConfig();
const db = openDb(config.dataDir);
const app = buildApp({ config, db });

app.listen({ port: config.port, host: config.host }).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

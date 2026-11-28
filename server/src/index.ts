import { loadConfig } from './config';
import { buildApp } from './app';

const config = loadConfig();
const app = buildApp(config);

app.listen({ port: config.port, host: config.host }).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

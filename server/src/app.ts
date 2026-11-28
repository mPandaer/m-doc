import Fastify, { type FastifyInstance } from 'fastify';
import compress from '@fastify/compress';
import type Database from 'better-sqlite3';
import type { Config } from './config';
import { registerAuthGuard } from './auth/guard';
import { authRoutes } from './routes/auth';
import { healthRoutes } from './routes/health';

export interface AppDeps {
  config: Config;
  db: Database.Database;
}

export function buildApp({ config, db }: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
  app.register(compress);
  registerAuthGuard(app, config);
  app.register(healthRoutes);
  app.register(authRoutes, { config });
  return app;
}

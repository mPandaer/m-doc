import Fastify, { type FastifyInstance } from 'fastify';
import compress from '@fastify/compress';
import multipart from '@fastify/multipart';
import type Database from 'better-sqlite3';
import type { Config } from './config';
import { registerAuthGuard } from './auth/guard';
import { assetRoutes } from './routes/assets';
import { authRoutes } from './routes/auth';
import { healthRoutes } from './routes/health';
import { nodeRoutes } from './routes/nodes';
import type { Storage } from './storage/local';

declare module 'fastify' {
  interface FastifyInstance {
    db: Database.Database;
    storage: Storage;
  }
}

export interface AppDeps {
  config: Config;
  db: Database.Database;
  storage: Storage;
}

export function buildApp({ config, db, storage }: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
  app.decorate('db', db);
  app.decorate('storage', storage);
  app.register(compress);
  app.register(multipart, { limits: { fileSize: config.maxImageBytes } });
  registerAuthGuard(app, config);
  app.register(healthRoutes);
  app.register(authRoutes, { config });
  app.register(assetRoutes, { config });
  app.register(nodeRoutes);
  return app;
}

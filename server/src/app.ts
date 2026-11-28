import Fastify, { type FastifyInstance } from 'fastify';
import compress from '@fastify/compress';
import type { Config } from './config';
import { healthRoutes } from './routes/health';

export function buildApp(config: Config): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
  app.register(compress);
  app.register(healthRoutes);
  return app;
}

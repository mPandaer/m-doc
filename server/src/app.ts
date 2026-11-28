import Fastify, { type FastifyInstance } from 'fastify';
import compress from '@fastify/compress';
import multipart from '@fastify/multipart';
import type Database from 'better-sqlite3';
import type { Config } from './config';
import { registerAuthGuard } from './auth/guard';
import { ContentTooLargeError, registerDecompress } from './lib/decompress';
import { assetRoutes } from './routes/assets';
import { authRoutes } from './routes/auth';
import { boardRoutes } from './routes/boards';
import { exportRoutes } from './routes/export';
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

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

export function buildApp({ config, db, storage }: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
  app.decorate('db', db);
  app.decorate('storage', storage);
  // Response compression stays global; request decompression is handled by
  // registerDecompress so the decompressed size can be capped.
  app.register(compress, { globalDecompression: false });
  app.register(multipart, { limits: { fileSize: config.maxImageBytes } });
  registerDecompress(app, config);
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ContentTooLargeError) {
      return reply
        .code(413)
        .send({ error: { code: error.code, message: error.message } });
    }
    const code = errorCode(error);
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply
        .code(413)
        .send({ error: { code: 'PAYLOAD_TOO_LARGE', message: '文件超过大小限制' } });
    }
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      return reply
        .code(415)
        .send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '不支持的文件类型' } });
    }
    return reply.send(error);
  });
  registerAuthGuard(app, config);
  app.register(healthRoutes);
  app.register(authRoutes, { config });
  app.register(assetRoutes, { config });
  app.register(nodeRoutes);
  app.register(boardRoutes, { config });
  app.register(exportRoutes);
  return app;
}

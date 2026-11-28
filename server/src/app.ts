import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import compress from '@fastify/compress';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import type Database from 'better-sqlite3';
import type { Config } from './config';
import { registerAuthGuard } from './auth/guard';
import { SESSION_COOKIE, readCookie, verifySession } from './auth/session';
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
  const clientDir = resolve(config.clientDir);
  app.decorate('db', db);
  app.decorate('storage', storage);
  // Response compression stays global; request decompression is handled by
  // registerDecompress so the decompressed size can be capped.
  app.register(compress, { globalDecompression: false });
  app.register(multipart, { limits: { fileSize: config.maxImageBytes } });
  // Serve the built client files (hashed Vite assets under /assets/ and public
  // files such as /excalidraw-assets/). Explicit page routes below take
  // precedence, so /, /login, and /doc/* keep their gating behavior.
  app.register(fastifyStatic, {
    root: clientDir,
    prefix: '/',
    index: false,
    redirect: false,
  });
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

  const sendIndex = (reply: FastifyReply) => reply.sendFile('index.html', clientDir);
  const hasSession = (cookie: string | undefined): boolean => {
    const token = readCookie(cookie, SESSION_COOKIE);
    return Boolean(token && verifySession(token, config.sessionSecret));
  };

  app.get('/login', async (_req, reply) => sendIndex(reply));
  app.get('/', async (req, reply) => {
    if (!hasSession(req.headers.cookie)) return reply.redirect('/login', 302);
    return sendIndex(reply);
  });
  app.get('/doc/*', async (req, reply) => {
    if (!hasSession(req.headers.cookie)) return reply.redirect('/login', 302);
    return sendIndex(reply);
  });

  app.register(healthRoutes);
  app.register(authRoutes, { config });
  app.register(assetRoutes, { config });
  app.register(nodeRoutes);
  app.register(boardRoutes, { config });
  app.register(exportRoutes);
  return app;
}

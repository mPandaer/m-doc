import type { FastifyInstance } from 'fastify';
import type { Config } from '../config';
import { SESSION_COOKIE, readCookie, verifySession } from './session';

function isPublicPath(path: string): boolean {
  return path === '/api/health' || path.startsWith('/api/auth/');
}

export function registerAuthGuard(app: FastifyInstance, config: Config): void {
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) return;
    if (isPublicPath(path)) return;

    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (token && verifySession(token, config.sessionSecret)) return;

    return reply.code(401).send({
      error: { code: 'UNAUTHORIZED', message: '请先输入访问口令' },
    });
  });
}

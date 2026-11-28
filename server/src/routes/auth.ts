import type { FastifyPluginAsync } from 'fastify';
import type { Config } from '../config';
import {
  SESSION_COOKIE,
  checkPassword,
  clearedSessionCookie,
  readCookie,
  sessionCookie,
  signSession,
  verifySession,
} from '../auth/session';

const MAX_FAILURES = 5;
const WINDOW_MS = 60 * 1000;

interface Attempt {
  count: number;
  resetAt: number;
}

export const authRoutes: FastifyPluginAsync<{ config: Config }> = async (app, { config }) => {
  const attempts = new Map<string, Attempt>();

  app.post('/api/auth/login', async (req, reply) => {
    const now = Date.now();
    const ip = req.ip;

    for (const [key, attempt] of attempts) {
      if (attempt.resetAt <= now) attempts.delete(key);
    }

    const current = attempts.get(ip);
    if (current && current.count >= MAX_FAILURES) {
      return reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: '尝试次数过多，请稍后再试' },
      });
    }

    const body = req.body as { password?: unknown } | undefined;
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!checkPassword(password, config.password)) {
      if (current) current.count += 1;
      else attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', message: '访问口令错误' },
      });
    }

    attempts.delete(ip);
    reply.header('set-cookie', sessionCookie(signSession(config.sessionSecret, now)));
    return { ok: true };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.header('set-cookie', clearedSessionCookie());
    return { ok: true };
  });

  app.get('/api/auth/status', async (req) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    return { authenticated: Boolean(token && verifySession(token, config.sessionSecret)) };
  });
};

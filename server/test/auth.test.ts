import { describe, it, expect, beforeEach } from 'vitest';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

function makeApp() {
  const config = testConfig();
  return buildApp({
    config,
    db: openDb(config.dataDir),
    storage: new LocalStorage(config.dataDir),
  });
}

describe('auth', () => {
  let app: ReturnType<typeof makeApp>;
  beforeEach(() => { app = makeApp(); });

  it('rejects a wrong passcode', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { password: 'nope' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('sets an HttpOnly session cookie on success', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { password: 'test-password' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.cookies[0]).toMatchObject({ name: 'm_doc_session', httpOnly: true, sameSite: 'Lax' });
  });

  it('reports authenticated status and protects APIs', async () => {
    app.get('/api/_protected', async () => ({ ok: true }));
    const login = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { password: 'test-password' },
    });
    const cookie = login.cookies[0];
    const status = await app.inject({
      url: '/api/auth/status', cookies: { m_doc_session: cookie.value },
    });
    expect(status.json()).toEqual({ authenticated: true });
    const protectedRes = await app.inject({ url: '/api/_protected' });
    expect(protectedRes.statusCode).toBe(401);
  });

  it('rate limits repeated failures', async () => {
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'bad' } });
    }
    const sixth = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { password: 'bad' },
    });
    expect(sixth.statusCode).toBe(429);
  });
});

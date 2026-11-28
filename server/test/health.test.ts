import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { testConfig } from './helpers';

describe('health', () => {
  it('returns ok without a session', async () => {
    const config = testConfig();
    const db = openDb(config.dataDir);
    const app = buildApp({ config, db });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await app.close();
    db.close();
  });
});

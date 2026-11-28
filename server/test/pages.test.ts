import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app';
import { openDb } from '../src/db';
import { LocalStorage } from '../src/storage/local';
import { testConfig } from './helpers';

it('redirects unauthenticated pages to /login and serves the login page', async () => {
  const clientDir = mkdtempSync(join(tmpdir(), 'm-doc-client-'));
  writeFileSync(join(clientDir, 'index.html'), '<html><body><div id="root"></div></body></html>');
  const config = testConfig({ clientDir });
  const app = buildApp({ config, db: openDb(config.dataDir), storage: new LocalStorage(config.dataDir) });
  const root = await app.inject({ url: '/' });
  expect(root.statusCode).toBe(302);
  expect(root.headers.location).toBe('/login');
  const login = await app.inject({ url: '/login' });
  expect(login.statusCode).toBe(200);
  expect(login.body).toContain('id="root"');
});

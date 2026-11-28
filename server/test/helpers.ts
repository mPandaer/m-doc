import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Config } from '../src/config';

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), 'm-doc-test-')),
    port: 0,
    host: '127.0.0.1',
    password: 'test-password',
    sessionSecret: 'test-secret',
    maxContentBytes: 5 * 1024 * 1024,
    maxImageBytes: 20 * 1024 * 1024,
    maxBoardFileBytes: 10 * 1024 * 1024,
    maxBoardFilesBytes: 50 * 1024 * 1024,
    clientDir: mkdtempSync(join(tmpdir(), 'm-doc-client-test-')),
    ...overrides,
  };
}

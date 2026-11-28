import { describe, it, expect } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { gzipJson } from '../src/lib/gzip';

describe('gzipJson', () => {
  it('gzips the JSON body', async () => {
    const { body, headers } = await gzipJson({ hello: '世界' });
    expect(headers['Content-Encoding']).toBe('gzip');
    const raw = Buffer.from(await new Response(body).arrayBuffer());
    expect(JSON.parse(gunzipSync(raw).toString())).toEqual({ hello: '世界' });
  });
});

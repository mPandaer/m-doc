import { createGunzip } from 'node:zlib';
import { Transform, pipeline } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config';

export class ContentTooLargeError extends Error {
  readonly statusCode = 413;
  readonly code = 'CONTENT_TOO_LARGE';

  constructor() {
    super('文档内容超过 5MB，请拆分');
    this.name = 'ContentTooLargeError';
  }
}

interface CountedStream extends Transform {
  /**
   * Fastify compares this against the request's `content-length` header, which
   * describes the compressed payload while the returned stream emits the
   * decompressed bytes.
   */
  receivedEncodedLength?: number;
}

/**
 * Decompresses gzip request bodies before the JSON parser runs, enforcing the
 * configured cap on the decompressed size rather than on the wire size.
 */
export function registerDecompress(app: FastifyInstance, config: Config): void {
  app.addHook('preParsing', async (request, _reply, payload) => {
    const encoding = String(request.headers['content-encoding'] ?? '')
      .trim()
      .toLowerCase();
    if (encoding !== 'gzip') return payload;

    let decompressedBytes = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        decompressedBytes += chunk.length;
        if (decompressedBytes > config.maxContentBytes) {
          callback(new ContentTooLargeError());
          return;
        }
        callback(null, chunk);
      },
    }) as CountedStream;

    const contentLength = Number(request.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength >= 0) {
      limiter.receivedEncodedLength = contentLength;
    }

    pipeline(payload, createGunzip(), limiter, () => undefined);
    return limiter;
  });
}

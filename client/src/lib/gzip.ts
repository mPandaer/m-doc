export interface GzipResult {
  body: BodyInit;
  headers: Record<string, string>;
}

/**
 * Serialize a value as JSON and gzip it when the runtime supports
 * CompressionStream. Falls back to a plain JSON string otherwise.
 */
export async function gzipJson(value: unknown): Promise<GzipResult> {
  const json = JSON.stringify(value);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (typeof CompressionStream === 'undefined') {
    return { body: json, headers };
  }

  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const body = await new Response(stream).arrayBuffer();
  return { body, headers: { ...headers, 'Content-Encoding': 'gzip' } };
}

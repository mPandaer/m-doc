import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalStorage } from '../src/storage/local';

function makeStorage() {
  return new LocalStorage(mkdtempSync(join(tmpdir(), 'm-doc-store-')));
}

describe('LocalStorage', () => {
  it('writes, reads, lists, and deletes', async () => {
    const storage = makeStorage();
    await storage.put('uploads/a.txt', Buffer.from('hi'));
    expect((await storage.get('uploads/a.txt')).toString()).toBe('hi');
    expect(await storage.exists('uploads/a.txt')).toBe(true);
    expect(await storage.list('uploads')).toEqual(['uploads/a.txt']);
    await storage.delete('uploads/a.txt');
    expect(await storage.exists('uploads/a.txt')).toBe(false);
  });

  it('rejects path traversal', async () => {
    const storage = makeStorage();
    await expect(storage.put('../escape.txt', Buffer.from('x'))).rejects.toThrow(/invalid path/i);
  });

  it('rejects absolute paths and nested traversal', async () => {
    const storage = makeStorage();
    await expect(storage.put('/etc/passwd', Buffer.from('x'))).rejects.toThrow(/invalid path/i);
    await expect(storage.put('uploads/../../escape.txt', Buffer.from('x'))).rejects.toThrow(/invalid path/i);
  });

  it('lists nested files with slashes and deletes a prefix', async () => {
    const storage = makeStorage();
    await storage.put('uploads/2024/a.txt', Buffer.from('a'));
    await storage.put('uploads/b.txt', Buffer.from('b'));
    await storage.put('other/c.txt', Buffer.from('c'));

    expect(await storage.list('uploads')).toEqual(['uploads/2024/a.txt', 'uploads/b.txt']);

    await storage.deletePrefix('uploads');
    expect(await storage.exists('uploads/b.txt')).toBe(false);
    expect(await storage.exists('uploads/2024/a.txt')).toBe(false);
    expect(await storage.exists('other/c.txt')).toBe(true);
    expect(await storage.list('uploads')).toEqual([]);
  });
});

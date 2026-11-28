import { randomUUID } from 'node:crypto';
import type { Dirent } from 'node:fs';
import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

export interface Storage {
  put(relPath: string, data: Uint8Array): Promise<void>;
  get(relPath: string): Promise<Buffer>;
  delete(relPath: string): Promise<void>;
  exists(relPath: string): Promise<boolean>;
  list(prefix: string): Promise<string[]>;
  deletePrefix(prefix: string): Promise<void>;
}

const INVALID_PATH = 'invalid path';

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export class LocalStorage implements Storage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private normalize(relPath: string): string {
    if (!relPath || isAbsolute(relPath)) {
      throw new Error(`${INVALID_PATH}: ${relPath}`);
    }

    const segments: string[] = [];
    for (const segment of relPath.split(/[\\/]+/)) {
      if (!segment || segment === '.') continue;
      if (segment === '..') throw new Error(`${INVALID_PATH}: ${relPath}`);
      segments.push(segment);
    }

    if (segments.length === 0) throw new Error(`${INVALID_PATH}: ${relPath}`);
    return segments.join('/');
  }

  private resolve(relPath: string): { rel: string; abs: string } {
    const rel = this.normalize(relPath);
    const abs = resolve(this.root, rel);
    const rootPrefix = this.root.endsWith(sep) ? this.root : this.root + sep;
    if (abs !== this.root && !abs.startsWith(rootPrefix)) {
      throw new Error(`${INVALID_PATH}: ${relPath}`);
    }
    return { rel, abs };
  }

  async put(relPath: string, data: Uint8Array): Promise<void> {
    const { abs } = this.resolve(relPath);
    const directory = dirname(abs);
    await mkdir(directory, { recursive: true });

    const temp = join(directory, `.tmp-${randomUUID()}`);
    try {
      await writeFile(temp, data);
      await rename(temp, abs);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }

  async get(relPath: string): Promise<Buffer> {
    return readFile(this.resolve(relPath).abs);
  }

  async delete(relPath: string): Promise<void> {
    await rm(this.resolve(relPath).abs, { force: true });
  }

  async exists(relPath: string): Promise<boolean> {
    try {
      await access(this.resolve(relPath).abs);
      return true;
    } catch {
      return false;
    }
  }

  async list(prefix: string): Promise<string[]> {
    const { rel, abs } = this.resolve(prefix);
    const files: string[] = [];

    const walk = async (directory: string, relative: string): Promise<void> => {
      let entries: Dirent[];
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) return;
        throw error;
      }

      for (const entry of entries) {
        const childRelative = `${relative}/${entry.name}`;
        const childAbs = join(directory, entry.name);
        if (entry.isDirectory()) {
          await walk(childAbs, childRelative);
        } else if (entry.isFile()) {
          files.push(childRelative);
        }
      }
    };

    await walk(abs, rel);
    return files.sort();
  }

  async deletePrefix(prefix: string): Promise<void> {
    await rm(this.resolve(prefix).abs, { recursive: true, force: true });
  }
}

export interface Config {
  dataDir: string;
  port: number;
  host: string;
  password: string;
  sessionSecret: string;
  maxContentBytes: number;
  maxImageBytes: number;
  maxBoardFileBytes: number;
  maxBoardFilesBytes: number;
  clientDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (!env.APP_PASSWORD) throw new Error('APP_PASSWORD is required');
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is required');
  return {
    dataDir: env.DATA_DIR ?? './data',
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    password: env.APP_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    maxContentBytes: 5 * 1024 * 1024,
    maxImageBytes: 20 * 1024 * 1024,
    maxBoardFileBytes: 10 * 1024 * 1024,
    maxBoardFilesBytes: 50 * 1024 * 1024,
    clientDir: env.CLIENT_DIR ?? 'dist/client',
  };
}

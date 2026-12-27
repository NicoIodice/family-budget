import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Reads settings from .env; variables already in the environment win. */
export function loadSettings() {
  const envFile = path.join(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const { DATA_DIR, EXCEL_DIR = './excel', PORT = '3000' } = process.env;
  if (!DATA_DIR) {
    throw new Error('DATA_DIR is not defined. Copy .env.example to .env and set it.');
  }
  return {
    dataDir: path.resolve(ROOT, DATA_DIR),
    excelDir: path.resolve(ROOT, EXCEL_DIR),
    port: Number(PORT),
  };
}

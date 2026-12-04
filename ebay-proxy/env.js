import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const envPath = [
  process.env.DOTENV_CONFIG_PATH,
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '.env'),
]
  .filter(Boolean)
  .map((candidate) => path.resolve(candidate))
  .find((candidate) => fs.existsSync(candidate));

if (envPath) dotenv.config({ path: envPath });

export const ENV_PATH = envPath || null;

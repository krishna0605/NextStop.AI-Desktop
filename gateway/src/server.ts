import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { buildGatewayApp } from './app.js';

const currentFile = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFile);
const envCandidates = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(currentDir, '..', '.env'),
  path.resolve(currentDir, '..', '..', '.env'),
];
const envPath = envCandidates.find((candidate) => fs.existsSync(candidate));

dotenv.config(envPath ? { path: envPath } : undefined);

const app = buildGatewayApp();

const port = Number(process.env.PORT || 8787);
app
  .listen({ port, host: '127.0.0.1' })
  .then(() => {
    app.log.info(`NextStop AI Gateway listening on http://127.0.0.1:${port}`);
  })
  .catch((error) => {
    app.log.error(error);
    process.exit(1);
  });

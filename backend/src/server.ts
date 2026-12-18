import express, { Request, Response } from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

const candidateFrontendDirs = [
  path.resolve(process.cwd(), 'frontend'),
  path.resolve(__dirname, '../../frontend'),
  path.resolve(__dirname, '../../../frontend'),
];

const frontendDir =
  candidateFrontendDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
  candidateFrontendDirs[0];

app.use(express.static(frontendDir));

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`ICE SAF server running at http://${HOST}:${PORT}`);
});

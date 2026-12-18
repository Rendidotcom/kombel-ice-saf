import 'dotenv/config';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Session signing key: uses process.env.SESSION_SECRET when set, or a fresh per-boot random secret.
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

interface ClaimedAdminCredential {
  salt: string;
  hash: string;
}

let claimedAdminCredential: ClaimedAdminCredential | null = null;

function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function signAdminToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(12).toString('hex'),
    }),
    'utf8'
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  if (!payload || !signature) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest();

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(signature, 'base64url');
  } catch {
    return false;
  }

  if (actualSig.length !== expectedSig.length) return false;
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: unknown;
      exp?: unknown;
    };
    return (
      parsed.role === 'admin' &&
      typeof parsed.exp === 'number' &&
      Number.isFinite(parsed.exp) &&
      parsed.exp > Date.now()
    );
  } catch {
    return false;
  }
}

// Security headers (preserve iframe compatibility without X-Frame-Options or frame-ancestors 'none')
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https://drive.google.com https://*.googleusercontent.com https://placehold.co data:",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  next();
});

// Strict origin check (no wildcard CORS)
function isOriginAllowed(origin: string, req: Request): boolean {
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const forwardedHost = req.headers['x-forwarded-host'];
  const rawHost = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost || req.headers.host;
  if (rawHost && parsedOrigin.host.toLowerCase() === rawHost.trim().toLowerCase()) {
    return true;
  }

  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return extraOrigins.includes(parsedOrigin.origin);
}

app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    if (!isOriginAllowed(origin, req)) {
      return res.status(403).json({ success: false, error: 'Origin tidak diizinkan.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
});

// Sliding-window in-memory rate limiter
interface RateRecord {
  timestamps: number[];
}

function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }) {
  const store = new Map<string, RateRecord>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${clientIp}`;
    const record = store.get(key) || { timestamps: [] };
    const cutoff = now - options.windowMs;
    record.timestamps = record.timestamps.filter((t) => t > cutoff);

    if (record.timestamps.length >= options.max) {
      const retryAfterSec = Math.ceil((record.timestamps[0] + options.windowMs - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      return res.status(429).json({
        success: false,
        error: 'Terlalu banyak permintaan. Silakan coba beberapa saat lagi.',
      });
    }

    record.timestamps.push(now);
    store.set(key, record);

    // Periodic cleanup to keep memory bounded
    if (store.size > 5000) {
      for (const [k, v] of store.entries()) {
        if (v.timestamps.every((t) => t <= cutoff)) {
          store.delete(k);
        }
      }
    }

    return next();
  };
}

const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, keyPrefix: 'auth' });
const certificateLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 15, keyPrefix: 'cert' });
const publicReadLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60, keyPrefix: 'flyers' });
const adminMutationLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 20, keyPrefix: 'admin_mut' });

const smallJsonParser = express.json({ limit: '64kb' });
const uploadJsonParser = express.json({ limit: '8mb' });

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Autentikasi admin diperlukan.' });
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ success: false, error: 'Sesi admin tidak valid atau kedaluwarsa.' });
  }
  return next();
}

function getValidatedAppsScriptUrl(): URL | null {
  const raw = process.env.APPS_SCRIPT_URL?.trim();
  if (!raw) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Konfigurasi APPS_SCRIPT_URL tidak valid.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'script.google.com' ||
    !parsed.pathname.startsWith('/macros/s/')
  ) {
    throw new Error('APPS_SCRIPT_URL harus mengarah ke https://script.google.com/macros/s/...');
  }

  return parsed;
}

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

function isTrustedGoogleDownloadUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'drive.google.com' ||
      host === 'docs.google.com' ||
      host.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

function isValidDriveFileId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{5,120}$/.test(value);
}

function isValidDateString(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isAllowedImageBuffer(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

// --- Admin Auth Endpoints ---
app.get('/api/admin/status', (_req: Request, res: Response) => {
  const mode = isEnvPasscodeConfigured()
    ? 'env'
    : claimedAdminCredential !== null
      ? 'claimed'
      : 'unclaimed';
  return res.json({
    configured: mode !== 'unclaimed',
    mode,
  });
});

app.post('/api/admin/setup', authLimiter, smallJsonParser, (req: Request, res: Response) => {
  if (isEnvPasscodeConfigured() || claimedAdminCredential !== null) {
    return res.status(409).json({
      success: false,
      error: 'Passcode admin sudah dikonfigurasi.',
    });
  }

  const passcode = req.body?.passcode;
  if (typeof passcode !== 'string' || passcode.length < 8 || passcode.length > 128) {
    return res.status(400).json({
      success: false,
      error: 'Passcode admin harus antara 8 hingga 128 karakter.',
    });
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  claimedAdminCredential = { salt, hash };

  const token = signAdminToken();
  return res.json({ success: true, token });
});

app.post('/api/admin/login', authLimiter, smallJsonParser, (req: Request, res: Response) => {
  const passcode = req.body?.passcode;
  if (typeof passcode !== 'string' || passcode.length === 0 || passcode.length > 128) {
    return res.status(400).json({
      success: false,
      error: 'Passcode admin wajib diisi.',
    });
  }

  if (isEnvPasscodeConfigured()) {
    const expected = process.env.ADMIN_PASSCODE!.trim();
    const ok = crypto.timingSafeEqual(sha256Buffer(passcode), sha256Buffer(expected));
    if (!ok) {
      return res.status(401).json({ success: false, error: 'Passcode admin salah.' });
    }
    return res.json({ success: true, token: signAdminToken() });
  }

  if (claimedAdminCredential !== null) {
    const derived = crypto.scryptSync(passcode, claimedAdminCredential.salt, 64);
    const stored = Buffer.from(claimedAdminCredential.hash, 'hex');
    if (derived.length !== stored.length || !crypto.timingSafeEqual(derived, stored)) {
      return res.status(401).json({ success: false, error: 'Passcode admin salah.' });
    }
    return res.json({ success: true, token: signAdminToken() });
  }

  return res.status(403).json({
    success: false,
    error: 'Passcode admin belum diatur. Silakan selesaikan setup terlebih dahulu.',
  });
});

// --- Public Read / Certificate Endpoints ---
app.get('/api/certificate', certificateLimiter, async (req: Request, res: Response) => {
  const rawEmail = req.query.email;
  if (typeof rawEmail !== 'string') {
    return res.status(400).json({ success: false, message: 'Silakan masukkan email peserta.' });
  }

  const email = rawEmail.trim();
  if (email.length === 0 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ success: false, message: 'Format email tidak valid.' });
  }

  let upstreamBase: URL | null;
  try {
    upstreamBase = getValidatedAppsScriptUrl();
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'Konfigurasi server tidak valid.',
    });
  }

  if (!upstreamBase) {
    return res.status(503).json({
      success: false,
      message: 'Layanan sertifikat belum dikonfigurasi pada server (APPS_SCRIPT_URL).',
    });
  }

  try {
    const target = new URL(upstreamBase.toString());
    target.searchParams.set('action', 'generateCertificate');
    target.searchParams.set('email', email);

    const upstreamRes = await fetch(target.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(15000),
    });

    const data = (await upstreamRes.json()) as {
      success?: unknown;
      message?: unknown;
      nama?: unknown;
      url?: unknown;
    };

    if (!data || data.success !== true) {
      return res.status(upstreamRes.ok ? 200 : 502).json({
        success: false,
        message: sanitizeText(data?.message, 250) || 'Sertifikat tidak ditemukan.',
      });
    }

    if (!isTrustedGoogleDownloadUrl(data.url)) {
      return res.status(502).json({
        success: false,
        message: 'Tautan unduhan sertifikat dari server upstream tidak valid.',
      });
    }

    return res.json({
      success: true,
      nama: sanitizeText(data.nama, 120) || 'Peserta',
      url: data.url,
    });
  } catch {
    return res.status(502).json({
      success: false,
      message: 'Terjadi kesalahan saat menghubungi server sertifikat.',
    });
  }
});

app.get('/api/flyers', publicReadLimiter, async (_req: Request, res: Response) => {
  let upstreamBase: URL | null;
  try {
    upstreamBase = getValidatedAppsScriptUrl();
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Konfigurasi server tidak valid.',
    });
  }

  if (!upstreamBase) {
    return res.status(503).json({
      success: false,
      error: 'Layanan flyer belum dikonfigurasi pada server (APPS_SCRIPT_URL).',
    });
  }

  try {
    const target = new URL(upstreamBase.toString());
    target.searchParams.set('action', 'getFlyers');

    const upstreamRes = await fetch(target.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(15000),
    });

    const rawData = await upstreamRes.json();
    if (!Array.isArray(rawData)) {
      return res.status(502).json({ success: false, error: 'Data API tidak valid.' });
    }

    const sanitized = rawData.slice(0, 200).map((item: Record<string, unknown>) => ({
      fileId: isValidDriveFileId(item?.fileId) ? item.fileId : '',
      judul: sanitizeText(item?.judul, 200),
      nama: sanitizeText(item?.nama, 120),
      tanggal: sanitizeText(item?.tanggal, 40),
      tempat: sanitizeText(item?.tempat, 150),
      waktu: sanitizeText(item?.waktu, 80),
    }));

    return res.json(sanitized);
  } catch {
    return res.status(502).json({ success: false, error: 'Gagal memuat data flyer.' });
  }
});

// --- Protected Admin Mutation Endpoints ---
app.post(
  '/api/narasumber',
  requireAdmin,
  adminMutationLimiter,
  smallJsonParser,
  async (req: Request, res: Response) => {
    const nama = sanitizeText(req.body?.nama, 120);
    const judul = sanitizeText(req.body?.judul, 200);
    const tanggal = req.body?.tanggal;
    const tempat = sanitizeText(req.body?.tempat, 150);
    const waktu = sanitizeText(req.body?.waktu, 80);

    if (nama.length < 2 || judul.length < 2 || tempat.length < 2 || waktu.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Semua kolom jadwal narasumber wajib diisi dengan benar.',
      });
    }

    if (!isValidDateString(tanggal)) {
      return res.status(400).json({
        success: false,
        error: 'Format tanggal tidak valid (gunakan YYYY-MM-DD).',
      });
    }

    let upstreamBase: URL | null;
    try {
      upstreamBase = getValidatedAppsScriptUrl();
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Konfigurasi server tidak valid.',
      });
    }

    if (!upstreamBase) {
      return res.status(503).json({
        success: false,
        error: 'Layanan belum dikonfigurasi pada server (APPS_SCRIPT_URL).',
      });
    }

    try {
      const payload = new URLSearchParams();
      payload.append('action', 'saveNarasumber');
      payload.append('nama', nama);
      payload.append('judul', judul);
      payload.append('tanggal', tanggal);
      payload.append('tempat', tempat);
      payload.append('waktu', waktu);

      const upstreamRes = await fetch(upstreamBase.toString(), {
        method: 'POST',
        body: payload,
        signal: AbortSignal.timeout(15000),
      });

      const result = (await upstreamRes.json()) as { success?: unknown; error?: unknown };
      if (!result || result.success !== true) {
        return res.status(502).json({
          success: false,
          error: sanitizeText(result?.error, 200) || 'Gagal menyimpan jadwal narasumber.',
        });
      }

      return res.json({ success: true });
    } catch {
      return res.status(502).json({
        success: false,
        error: 'Gagal menghubungi layanan penyimpanan jadwal.',
      });
    }
  }
);

app.post(
  '/api/upload-flyer',
  requireAdmin,
  adminMutationLimiter,
  uploadJsonParser,
  async (req: Request, res: Response) => {
    const nama = sanitizeText(req.body?.nama, 120);
    const tanggal = req.body?.tanggal;
    const rawPhotoName = typeof req.body?.photoName === 'string' ? req.body.photoName : '';
    const photoBase64 = typeof req.body?.photoBase64 === 'string' ? req.body.photoBase64.trim() : '';

    if (nama.length < 2) {
      return res.status(400).json({ success: false, error: 'Nama pemateri wajib diisi.' });
    }

    if (!isValidDateString(tanggal)) {
      return res.status(400).json({
        success: false,
        error: 'Format tanggal tidak valid (gunakan YYYY-MM-DD).',
      });
    }

    const safePhotoName = path.basename(rawPhotoName).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (
      !safePhotoName ||
      safePhotoName.length > 100 ||
      !/\.(jpe?g|png|webp)$/i.test(safePhotoName)
    ) {
      return res.status(400).json({
        success: false,
        error: 'Nama atau format file harus berupa gambar (.jpg, .jpeg, .png, .webp).',
      });
    }

    if (
      photoBase64.length === 0 ||
      photoBase64.length > 8 * 1024 * 1024 ||
      !/^[A-Za-z0-9+/=]+$/.test(photoBase64)
    ) {
      return res.status(400).json({
        success: false,
        error: 'Data gambar tidak valid atau terlalu besar (maksimal 5MB).',
      });
    }

    const decodedBuffer = Buffer.from(photoBase64, 'base64');
    if (decodedBuffer.length === 0 || decodedBuffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: 'Ukuran file gambar maksimal 5MB.',
      });
    }

    if (!isAllowedImageBuffer(decodedBuffer)) {
      return res.status(400).json({
        success: false,
        error: 'Isi file bukan gambar JPEG, PNG, atau WebP yang valid.',
      });
    }

    let upstreamBase: URL | null;
    try {
      upstreamBase = getValidatedAppsScriptUrl();
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Konfigurasi server tidak valid.',
      });
    }

    if (!upstreamBase) {
      return res.status(503).json({
        success: false,
        error: 'Layanan belum dikonfigurasi pada server (APPS_SCRIPT_URL).',
      });
    }

    try {
      const payload = new URLSearchParams();
      payload.append('action', 'uploadFlyer');
      payload.append('nama', nama);
      payload.append('tanggal', tanggal);
      payload.append('photoName', safePhotoName);
      payload.append('photoBase64', photoBase64);

      const upstreamRes = await fetch(upstreamBase.toString(), {
        method: 'POST',
        body: payload,
        signal: AbortSignal.timeout(20000),
      });

      const text = await upstreamRes.text();
      let result: { success?: unknown; error?: unknown };
      try {
        result = JSON.parse(text) as { success?: unknown; error?: unknown };
      } catch {
        return res.status(502).json({ success: false, error: 'Respons server upstream tidak valid.' });
      }

      if (!result || result.success !== true) {
        return res.status(502).json({
          success: false,
          error: sanitizeText(result?.error, 200) || 'Upload gagal.',
        });
      }

      return res.json({ success: true });
    } catch {
      return res.status(502).json({
        success: false,
        error: 'Gagal menghubungi layanan upload flyer.',
      });
    }
  }
);

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Block dotfiles and non-public config/package files inside frontend directory
const BLOCKED_STATIC_NAMES = new Set([
  '/package.json',
  '/package-lock.json',
  '/tsconfig.json',
  '/vercel.json',
  '/bun.lock',
  '/.gitignore',
  '/.env',
  '/.env.example',
]);

app.use((req: Request, res: Response, next: NextFunction) => {
  const normalizedPath = req.path.toLowerCase();
  if (
    normalizedPath.includes('..') ||
    /(^|\/)\.[^/]+/.test(normalizedPath) ||
    BLOCKED_STATIC_NAMES.has(normalizedPath)
  ) {
    return res.status(404).send('Not Found');
  }
  return next();
});

const candidateFrontendDirs = [
  path.resolve(process.cwd(), 'frontend'),
  path.resolve(__dirname, '../../frontend'),
  path.resolve(__dirname, '../../../frontend'),
];

const frontendDir =
  candidateFrontendDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
  candidateFrontendDirs[0];

app.use(
  express.static(frontendDir, {
    dotfiles: 'deny',
    index: ['index.html'],
  })
);

app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`ICE SAF server running at http://${HOST}:${PORT}`);
});

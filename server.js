import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip as gzipCallback } from 'node:zlib';
import { RoomError, RoomManager } from './server/games/meja-memori/roomManager.js';
import { handleMejaMemoriRoutes } from './server/games/meja-memori/routes.js';
import { UnoRoomError, UnoRoomManager } from './server/games/uno-klasik/roomManager.js';
import { handleUnoRoutes } from './server/games/uno-klasik/routes.js';
import { CaturRoomError, CaturRoomManager } from './server/games/catur/roomManager.js';
import { handleCaturRoutes } from './server/games/catur/routes.js';
import { LudoRoomError, LudoRoomManager } from './server/games/ludo-kayu/roomManager.js';
import { handleLudoRoutes } from './server/games/ludo-kayu/routes.js';
import { SnakesRoomError, UlarTanggaRoomManager } from './server/games/ular-tangga/roomManager.js';
import { handleUlarTanggaRoutes } from './server/games/ular-tangga/routes.js';
import { SequenceRoomManager } from './server/games/urut-kilat/roomManager.js';
import { handleSequenceRoutes } from './server/games/urut-kilat/routes.js';
import { SambungKataRoomManager } from './server/games/sambung-kata/roomManager.js';
import { handleSambungKataRoutes } from './server/games/sambung-kata/routes.js';
import { getServerDictionaryDb } from './server/games/sambung-kata/dictionary.js';
import { createSambungKataDictionaryDb } from './server/games/sambung-kata/dictionaryDb.js';
import { createWordValidator } from './server/games/sambung-kata/wordValidator.js';
import { createDurableDictionaryDb, createSnapshotDictionaryDb, probeDurableDictionary } from './server/games/sambung-kata/durableDictionary.js';
import { createDictionaryLifecycle } from './server/games/sambung-kata/dictionaryLifecycle.js';
import { BoardRoomError } from './server/shared/roomBase.js';
import { createFeedbackStore } from './server/shared/feedbackStore.js';
import { createEmailService } from './server/shared/emailService.js';
import { createTournamentStore } from './server/shared/tournamentStore.js';
import { createTournamentRooms } from './server/shared/tournamentRooms.js';
import { attachDurableAppStores } from './server/shared/durableAppStores.js';
import {
  validateWinnerClaimFeedback,
  validatePostMatchFeedback,
  validateSurveyFeedback,
  validateProblemReport
} from './public/js/core/feedbackValidation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_SNAPSHOT_PATH = path.join(__dirname, 'data', 'sambung-kata-snapshot.json.gz');
const gzipAsync = promisify(gzipCallback);
const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.json', '.txt', '.svg', '.xml']);
const STATIC_GZIP_CACHE = new Map();
const MAX_STATIC_GZIP_CACHE = 64;

const MAX_JSON_BYTES = 16 * 1024;
const MAX_SSE_CONNECTIONS = 500;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4'
};

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://*.googlesyndication.com https://*.googleadservices.com https://*.googletagservices.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.google.com https://*.gstatic.com https://adservice.google.co.id",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "media-src 'self'",
  "connect-src 'self' https://*.googlesyndication.com https://*.googleadservices.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.google.com https://*.gstatic.com https://adservice.google.co.id",
  "frame-src 'self' https://*.googlesyndication.com https://*.googleadservices.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'"
].join('; ');

export function getSecurityHeaders(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': CSP_POLICY
  };
  if (req?.headers?.['x-forwarded-proto'] === 'https') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains; preload';
  }
  return headers;
}

function getClientIp(req) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const parts = forwarded
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1].slice(0, 64);
    }
  }
  return req?.socket?.remoteAddress || 'unknown';
}

function createRateLimiter() {
  const buckets = new Map();

  function allow(key, maxHits, windowMs) {
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      if (buckets.size > 5000) {
        for (const [k, v] of buckets.entries()) {
          if (now >= v.resetAt) buckets.delete(k);
        }
        if (buckets.size >= 20_000) {
          const dropCount = buckets.size - 15_000;
          let dropped = 0;
          for (const k of buckets.keys()) {
            buckets.delete(k);
            dropped += 1;
            if (dropped >= dropCount) break;
          }
        }
      }
      entry = { count: 1, resetAt: now + windowMs };
      buckets.set(key, entry);
      return true;
    }
    entry.count += 1;
    return entry.count <= maxHits;
  }

  return { allow, buckets };
}

function sanitizeJsonValue(value, depth = 0) {
  if (depth > 4) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeJsonValue(item, depth + 1));
  }
  const clean = Object.create(null);
  for (const [k, v] of Object.entries(value)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    clean[k] = sanitizeJsonValue(v, depth + 1);
  }
  return clean;
}

function isSameOriginAllowed(req) {
  const origin = req?.headers?.origin;
  if (!origin) return true;
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
  if (!host) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = String(host).split(',')[0].trim().toLowerCase();
    return originHost === requestHost;
  } catch {
    return false;
  }
}

function sendJson(res, statusCode, data, req = null) {
  if (statusCode === 429) {
    if (!res.hasHeader('Retry-After')) res.setHeader('Retry-After', '60');
    res.setHeader('X-RateLimit-Source', 'mejamain');
    data = { ...data, code: data.code || 'RATE_LIMITED', requestId: res.getHeader('X-Request-ID') };
  }
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...getSecurityHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req) {
  const maxBytes = req.url?.split('?')[0] === '/api/sambung-kata/admin/words/bulk-import' ? 256 * 1024 : MAX_JSON_BYTES;
  const declaredLength = Number(req?.headers?.['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new RoomError('Ukuran permintaan terlalu besar.', 413);
  }
  const chunks = [];
  let totalSize = 0;
  for await (const chunk of req) {
    totalSize += chunk.length;
    if (totalSize > maxBytes) {
      throw new RoomError('Ukuran permintaan terlalu besar.', 413);
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RoomError('Format JSON tidak valid.', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RoomError('Isi permintaan harus berupa objek JSON.', 400);
  }
  return sanitizeJsonValue(parsed);
}

function escapeHtmlAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const OG_GAME_NAMES = {
  catur: 'Catur Kayu',
  'uno-klasik': 'UNO Klasik',
  'meja-memori': 'Meja Memori',
  'ludo-kayu': 'Ludo Kayu',
  'ular-tangga': 'Ular Tangga Klasik',
  'urut-kilat': 'Urut Kilat',
  'sambung-kata': 'Sambung Kata'
};

const OG_TRN_STATUS_LABELS = {
  registration: 'Pendaftaran Dibuka',
  active: 'Sedang Berlangsung',
  dispute_window: 'Masa Sanggah',
  payout_pending: 'Menunggu Pencairan',
  finished: 'Selesai'
};

function buildDynamicIndexHtml(html, url, req, tournamentStore) {
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = protoHeader === 'http' || protoHeader === 'https' ? protoHeader : 'https';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'mejamain.web.id').split(',')[0].trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : 'mejamain.web.id';
  const baseUrl = `${proto}://${safeHost}`;

  let title = 'Meja Main | Koleksi Permainan Meja & Adu Otak';
  let description =
    'Main UNO Klasik, UNO No Mercy, Catur Kayu, Ludo Kayu, Ular Tangga, Meja Memori & Turnamen langsung di browser tanpa instalasi.';
  let image = `${baseUrl}/assets/Bocah%20Chibi/perks-mascot.png`;
  let pageUrl = `${baseUrl}/`;

  const trnCode = url.searchParams.get('tournament')?.trim().toUpperCase();
  const roomCode = url.searchParams.get('room')?.trim().toUpperCase();
  const gameParam = url.searchParams.get('game')?.trim().toLowerCase();
  const nonCanonicalKeys = ['admin', 'room', 'claim', 'magic', 'survey', 'main', 'game', 'view', 'tournament'];
  const isNonCanonicalQuery = nonCanonicalKeys.some((key) => url.searchParams.has(key));

  if (trnCode && tournamentStore) {
    const cleanTrn = trnCode.replace(/[^A-Z0-9]/g, '').slice(0, 12);
    if (cleanTrn) {
      pageUrl = `${baseUrl}/?tournament=${encodeURIComponent(cleanTrn)}`;
    }
    const res = tournamentStore.getTournament(trnCode);
    if (res?.ok && res.tournament) {
      const t = res.tournament;
      const gameLabel = OG_GAME_NAMES[t.gameId] || t.gameId || 'Meja Main';
      const statusLabel = OG_TRN_STATUS_LABELS[t.status] || 'Turnamen';
      const prizePart = t.prize ? ` · Hadiah: ${t.prize}` : '';
      const schedPart = t.scheduleText ? ` · Jadwal: ${t.scheduleText}` : '';
      title = `🏆 ${t.title} · Turnamen ${gameLabel} | Meja Main`;
      description = `${statusLabel}${prizePart} · ${t.participantCount}/${t.maxPlayers} Peserta${schedPart} — Daftar & pantau bagan langsung di Meja Main!`;
      image = `${baseUrl}/assets/Bocah%20Chibi/hub-icon-trophy.png`;
    }
  } else if (roomCode) {
    const cleanRoom = roomCode.replace(/[^A-Z0-9]/g, '').slice(0, 12);
    const gameLabel = OG_GAME_NAMES[gameParam] || '';
    if (cleanRoom) {
      title = `🎲 Gabung Room ${gameLabel ? `${gameLabel} ` : ''}(${cleanRoom}) | Meja Main`;
      description = `Kamu diundang main bareng di Meja Main! Klik tautan untuk langsung masuk ke room ${cleanRoom} tanpa instalasi.`;
    }
  }

  const eTitle = escapeHtmlAttr(title);
  const eDesc = escapeHtmlAttr(description);
  const eImg = escapeHtmlAttr(image);
  const eUrl = escapeHtmlAttr(pageUrl);

  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title>${eTitle}</title>`)
    .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${eDesc}$2`)
    .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${eTitle}$2`)
    .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${eDesc}$2`)
    .replace(/(<meta\s+property="og:image"\s+content=")[^"]*(")/, `$1${eImg}$2`)
    .replace(/(<meta\s+property="og:url"\s+content=")[^"]*(")/, `$1${eUrl}$2`)
    .replace(/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${eTitle}$2`)
    .replace(/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, `$1${eDesc}$2`)
    .replace(/(<meta\s+name="twitter:image"\s+content=")[^"]*(")/, `$1${eImg}$2`);

  if (isNonCanonicalQuery && !/<meta\s+name="robots"/i.test(out)) {
    out = out.replace('</head>', '  <meta name="robots" content="noindex, nofollow" />\n</head>');
  }
  return out;
}

const CANONICAL_REDIRECTS = new Map([
  ['/aturan', '/aturan.html'],
  ['/aturan/', '/aturan.html'],
  ['/panduan', '/panduan/index.html'],
  ['/panduan/', '/panduan/index.html'],
  ['/privasi', '/privasi.html'],
  ['/privasi/', '/privasi.html'],
  ['/kebijakan-privasi', '/privasi.html'],
  ['/kebijakan-privasi/', '/privasi.html'],
  ['/tentang', '/tentang.html'],
  ['/tentang/', '/tentang.html'],
  ['/syarat-ketentuan', '/syarat-ketentuan.html'],
  ['/syarat-ketentuan/', '/syarat-ketentuan.html'],
  ['/bantuan', '/bantuan.html'],
  ['/bantuan/', '/bantuan.html'],
  ['/kontak', '/bantuan.html'],
  ['/kontak/', '/bantuan.html'],
  ['/kredit', '/kredit.html'],
  ['/kredit/', '/kredit.html']
]);

async function sendHtmlNotFound(req, res, fallbackMessage = 'Halaman tidak ditemukan.') {
  const acceptsHtml = String(req?.headers?.accept || '').toLowerCase().includes('text/html');
  if ((req?.method === 'GET' || req?.method === 'HEAD') && acceptsHtml) {
    try {
      const notFoundPath = path.join(PUBLIC_DIR, '404.html');
      const body = await fs.readFile(notFoundPath);
      res.writeHead(404, {
        ...getSecurityHeaders(req),
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    } catch {
      // Fallback to JSON 404 if 404.html is unavailable.
    }
  }
  sendJson(res, 404, { error: fallbackMessage }, req);
}

async function serveStatic(req, res, pathname, { transformHtml = null } = {}) {
  let decodedPath = pathname;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: 'Path URL tidak valid.' }, req);
    return;
  }

  if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
    sendJson(res, 400, { error: 'Path URL tidak valid.' }, req);
    return;
  }

  const cleanPath = decodedPath === '/' ? '/index.html' : decodedPath;
  if (cleanPath.split('/').some((seg) => seg && seg.startsWith('.'))) {
    sendJson(res, 403, { error: 'Akses ditolak.' }, req);
    return;
  }
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  const rel = path.relative(PUBLIC_DIR, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    sendJson(res, 403, { error: 'Akses ditolak.' }, req);
    return;
  }

  try {
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) {
      await sendHtmlNotFound(req, res, 'Berkas tidak ditemukan.');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isAudioMedia = ['.mp3', '.ogg', '.wav', '.m4a'].includes(ext);
    const isDynamicHtml = cleanPath === '/index.html' && typeof transformHtml === 'function';
    const isImmutableMedia = ['.webp', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.woff', '.woff2', '.mp3', '.ogg', '.wav', '.m4a'].includes(ext);
    const hasVersionQuery = typeof req.url === 'string' && req.url.includes('?v=');
    let cacheControl = 'no-cache, must-revalidate';
    if (ext === '.html') {
      cacheControl = 'no-cache, must-revalidate';
    } else if (isImmutableMedia || ((ext === '.js' || ext === '.css') && hasVersionQuery)) {
      cacheControl = 'public, max-age=31536000, immutable';
    }

    if (isAudioMedia) {
      const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
      const ifNoneMatch = String(req?.headers?.['if-none-match'] || '').trim();
      if (ifNoneMatch && ifNoneMatch === etag) {
        res.writeHead(304, {
          ...getSecurityHeaders(req),
          ETag: etag,
          'Accept-Ranges': 'bytes',
          'Cache-Control': cacheControl
        });
        res.end();
        return;
      }
      const totalSize = stat.size;
      const rangeHeader = String(req?.headers?.range || '').trim();
      if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
        const [, rawRange] = rangeHeader.split('=');
        const [rawStart, rawEnd] = rawRange.split('-');
        let start = rawStart === '' ? 0 : Number.parseInt(rawStart, 10);
        let end = rawEnd === '' ? totalSize - 1 : Number.parseInt(rawEnd, 10);
        if (rawStart === '' && rawEnd !== '') {
          const suffixLen = Number.parseInt(rawEnd, 10);
          start = Math.max(0, totalSize - suffixLen);
          end = totalSize - 1;
        }
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          end < start ||
          start >= totalSize
        ) {
          res.writeHead(416, {
            ...getSecurityHeaders(req),
            'Content-Range': `bytes */${totalSize}`,
            'Accept-Ranges': 'bytes'
          });
          res.end();
          return;
        }
        end = Math.min(end, totalSize - 1);
        const chunkSize = end - start + 1;
        res.writeHead(206, {
          ...getSecurityHeaders(req),
          'Content-Type': contentType,
          'Content-Length': chunkSize,
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          ETag: etag,
          'Cache-Control': cacheControl
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = createReadStream(resolved, { start, end });
        stream.on('error', () => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
        return;
      }
      res.writeHead(200, {
        ...getSecurityHeaders(req),
        'Content-Type': contentType,
        'Content-Length': totalSize,
        'Accept-Ranges': 'bytes',
        ETag: etag,
        'Cache-Control': cacheControl
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = createReadStream(resolved);
      stream.on('error', () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      stream.pipe(res);
      return;
    }

    let content = await fs.readFile(resolved);
    if (isDynamicHtml) {
      content = Buffer.from(transformHtml(content.toString('utf8')), 'utf8');
    }
    const etag = isDynamicHtml
      ? `W/"${createHash('sha256').update(content).digest('hex').slice(0, 20)}"`
      : `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
    const ifNoneMatch = String(req?.headers?.['if-none-match'] || '').trim();
    if (ifNoneMatch && ifNoneMatch === etag) {
      const notModifiedHeaders = {
        ...getSecurityHeaders(req),
        ETag: etag,
        'Cache-Control': cacheControl,
        Vary: 'Accept-Encoding'
      };
      if (ext === '.html') {
        notModifiedHeaders.Pragma = 'no-cache';
        notModifiedHeaders.Expires = '0';
      }
      res.writeHead(304, notModifiedHeaders);
      res.end();
      return;
    }
    const acceptEncoding = String(req?.headers?.['accept-encoding'] || '');
    const shouldGzip = COMPRESSIBLE_EXTS.has(ext) && content.length >= 1024 && /\bgzip\b/i.test(acceptEncoding);
    let body = content;
    if (shouldGzip) {
      const cacheKey = isDynamicHtml ? null : `${resolved}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
      const cached = cacheKey ? STATIC_GZIP_CACHE.get(cacheKey) : null;
      if (cached) {
        body = cached;
      } else {
        body = await gzipAsync(content, { level: 6 });
        if (cacheKey) {
          if (STATIC_GZIP_CACHE.size >= MAX_STATIC_GZIP_CACHE) {
            STATIC_GZIP_CACHE.delete(STATIC_GZIP_CACHE.keys().next().value);
          }
          STATIC_GZIP_CACHE.set(cacheKey, body);
        }
      }
    }
    const headers = {
      ...getSecurityHeaders(req),
      'Content-Type': contentType,
      'Content-Length': body.length,
      ETag: etag,
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding'
    };
    if (shouldGzip) {
      headers['Content-Encoding'] = 'gzip';
    }
    if (ext === '.html') {
      headers.Pragma = 'no-cache';
      headers.Expires = '0';
    }
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    if (err.code === 'ENOENT') {
      await sendHtmlNotFound(req, res, 'Halaman tidak ditemukan.');
      return;
    }
    sendJson(res, 500, { error: 'Gagal memuat berkas statis.' }, req);
  }
}

export function createAppServer(roomManager = new RoomManager(), options = {}) {
  const unoRoomManager = options.unoRoomManager || new UnoRoomManager();
  const ownsUnoManager = !options.unoRoomManager;
  const caturRoomManager = options.caturRoomManager || new CaturRoomManager();
  const ownsCaturManager = !options.caturRoomManager;
  const ludoRoomManager = options.ludoRoomManager || new LudoRoomManager();
  const ownsLudoManager = !options.ludoRoomManager;
  const ularTanggaRoomManager = options.ularTanggaRoomManager || new UlarTanggaRoomManager();
  const ownsUlarTanggaManager = !options.ularTanggaRoomManager;
  const sequenceRoomManager = options.sequenceRoomManager || new SequenceRoomManager();
  const ownsSequenceManager = !options.sequenceRoomManager;
  const sambungKataRoomManager = options.sambungKataRoomManager || new SambungKataRoomManager();
  const ownsSambungKataManager = !options.sambungKataRoomManager;
  const sseConnections = new Set();
  const sseByIp = new Map();
  const rateLimiter = createRateLimiter();
  const maxSse = Number(options.maxSseConnections) || MAX_SSE_CONNECTIONS;
  const maxSsePerIp = Number(options.maxSsePerIp) || 10;
  const disableRateLimit = Boolean(options.disableRateLimit);
  let failureLogWindow = 0, failureLogCount = 0;
  const feedbackStore =
    options.feedbackStore ||
    createFeedbackStore({
      adminKey: options.feedbackAdminKey
    });
  const emailService =
    options.emailService ||
    createEmailService({
      provider: options.emailProvider,
      resendApiKey: options.resendApiKey,
      brevoApiKey: options.brevoApiKey,
      fromAddress: options.emailFrom,
      publicBaseUrl: options.publicBaseUrl,
      onSend: options.onSendEmail
    });
  const tournamentStore =
    options.tournamentStore ||
    createTournamentStore({
      storePath: options.tournamentStorePath,
      adminKey: options.tournamentAdminKey ?? options.feedbackAdminKey,
      payoutKey: options.payoutEncryptionKey,
      emailService
    });
  const tournamentRooms = createTournamentRooms(tournamentStore, {
    'meja-memori': roomManager,
    'uno-klasik': unoRoomManager,
    'urut-kilat': sequenceRoomManager,
    catur: caturRoomManager,
    'ludo-kayu': ludoRoomManager,
    'ular-tangga': ularTanggaRoomManager,
    'sambung-kata': sambungKataRoomManager
  });

  const acquireSseSlot = (ip) => {
    if (sseConnections.size >= maxSse) {
      return { ok: false, status: 503, error: 'Koneksi live server sedang penuh. Coba lagi sebentar.' };
    }
    if (!disableRateLimit && (sseByIp.get(ip) || 0) >= maxSsePerIp) {
      return { ok: false, status: 429, error: 'Terlalu banyak koneksi live dari alamat IP Anda.' };
    }
    sseByIp.set(ip, (sseByIp.get(ip) || 0) + 1);
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        const cur = sseByIp.get(ip) || 0;
        if (cur <= 1) sseByIp.delete(ip);
        else sseByIp.set(ip, cur - 1);
      }
    };
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method || 'GET';
    const ip = getClientIp(req);
    const requestId = randomUUID();
    res.setHeader('X-Request-ID', requestId);
    const requestStarted = performance.now();
    res.once('finish', () => {
      if (res.statusCode === 429 || res.statusCode >= 500) {
        const window = Math.floor(Date.now()/10_000);
        if (window !== failureLogWindow) { failureLogWindow = window; failureLogCount = 0; }
        if (failureLogCount++ >= 5) return;
        // No URL queries, IPs, bodies, headers, or credentials in incident logs.
        console.warn('HTTP failure:', { requestId, route: pathname.startsWith('/api/sambung-kata/admin/') ? 'dictionary-admin' : pathname === '/api/health' ? 'health' : 'other', status:res.statusCode, durationMs:Math.round(performance.now()-requestStarted) });
      }
    });

    try {
      const dictionaryAdminAuth = pathname.startsWith('/api/sambung-kata/admin/')
        ? feedbackStore.verifyAdminKey(req.headers['x-admin-key'])
        : null;
      const validDictionaryAdmin = dictionaryAdminAuth?.ok === true;
      if (!(method === 'GET' && pathname === '/api/health') && !validDictionaryAdmin && !disableRateLimit && !rateLimiter.allow(`http:${ip}`, 300, 60_000)) {
        res.setHeader('Retry-After', '10');
        sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
        return;
      }

      if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/ready')) {
        const persistence = sambungKataRoomManager.dictionaryDb?.durableStatus?.();
        const dictionary = persistence?.writable === false ? {status:'unavailable',errorClass:persistence.errorClass}
          : sambungKataRoomManager.dictionaryState || { status:sambungKataRoomManager.durableUnavailable ? 'unavailable' : 'ready' };
        const ready = dictionary.status === 'ready';
        sendJson(
          res,
          pathname === '/api/ready' && !ready ? 503 : 200,
          {
            ok: pathname === '/api/ready' ? ready : true,
            status: ready ? 'ready' : 'degraded',
            dictionary: { status:dictionary.status, errorClass:dictionary.errorClass || null, nextRetryAt:dictionary.nextRetryAt || null },
            rooms: roomManager.rooms.size,
            unoRooms: unoRoomManager.rooms.size,
            caturRooms: caturRoomManager.rooms.size,
            ludoRooms: ludoRoomManager.rooms.size,
            snakesRooms: ularTanggaRoomManager.rooms.size,
            sequenceRooms: sequenceRoomManager.rooms.size,
            sambungKataRooms: sambungKataRoomManager.rooms.size
          },
          req
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/voice/ice') {
        if (!disableRateLimit && !rateLimiter.allow(`voice_ice:${ip}`, 15, 60_000)) {
          sendJson(res, 429, { error: 'Terlalu banyak permintaan koneksi suara.' }, req);
          return;
        }
        const defaultStun = [
          { urls: 'stun:stun.cloudflare.com:3478' },
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' }
        ];
        const urls = (process.env.TURN_URLS || '').split(',').map((url) => url.trim())
          .filter((url) => /^(stuns?|turns?):\S+$/.test(url));
        const secret = (process.env.TURN_SHARED_SECRET || '').trim();
        const staticUser = (process.env.TURN_USERNAME || '').trim();
        const staticCred = (process.env.TURN_CREDENTIAL || '').trim();
        const turnApiUrl = (process.env.TURN_API_URL || '').trim();
        const cfTokenId = (process.env.CLOUDFLARE_TURN_TOKEN_ID || '').trim();
        const cfApiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
        const expiresIn = 3600;
        let turnServers = [];

        if (secret && urls.length) {
          const username = `${Math.floor(Date.now() / 1000) + expiresIn}:${randomUUID()}`;
          turnServers = [{
            urls,
            username,
            credential: createHmac('sha1', secret).update(username).digest('base64')
          }];
        } else if (staticUser && staticCred && urls.length) {
          turnServers = [{
            urls,
            username: staticUser,
            credential: staticCred
          }];
        } else if (cfTokenId && cfApiToken) {
          try {
            const now = Date.now();
            if (globalThis.__mejaTurnCache && globalThis.__mejaTurnCache.expiresAt > now) {
              turnServers = globalThis.__mejaTurnCache.servers;
            } else {
              const cfRes = await fetch(
                `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTokenId)}/credentials/generate-ice-servers`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${cfApiToken}`,
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({ ttl: expiresIn }),
                  signal: AbortSignal.timeout(4000)
                }
              );
              if (cfRes.ok) {
                const payload = await cfRes.json();
                const list = Array.isArray(payload?.iceServers)
                  ? payload.iceServers
                  : payload?.iceServers ? [payload.iceServers] : [];
                if (list.length) {
                  turnServers = list;
                  globalThis.__mejaTurnCache = { servers: list, expiresAt: now + 600_000 };
                }
              }
            }
          } catch {
            // Fall through to STUN-only if Cloudflare TURN API is temporarily unreachable.
          }
        } else if (turnApiUrl && /^https?:\/\//i.test(turnApiUrl)) {
          try {
            const now = Date.now();
            if (globalThis.__mejaTurnCache && globalThis.__mejaTurnCache.expiresAt > now) {
              turnServers = globalThis.__mejaTurnCache.servers;
            } else {
              const apiRes = await fetch(turnApiUrl, { signal: AbortSignal.timeout(4000) });
              if (apiRes.ok) {
                const payload = await apiRes.json();
                const list = Array.isArray(payload)
                  ? payload
                  : Array.isArray(payload?.iceServers) ? payload.iceServers : [];
                if (list.length) {
                  turnServers = list;
                  globalThis.__mejaTurnCache = { servers: list, expiresAt: now + 600_000 };
                }
              }
            }
          } catch {
            // Fall through to STUN-only if TURN API is temporarily unreachable.
          }
        }

        const hasTurn = turnServers.some((entry) => {
          const list = Array.isArray(entry?.urls) ? entry.urls : [entry?.urls];
          return list.some((u) => typeof u === 'string' && /^turns?:/i.test(u));
        });
        sendJson(res, 200, { iceServers: [...turnServers, ...defaultStun], expiresIn, hasTurn }, req);
        return;
      }

      if (pathname === '/api/feedback' && method === 'POST') {
        if (!isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Asal permintaan (Origin) tidak diizinkan.' }, req);
          return;
        }
        if (!disableRateLimit && !rateLimiter.allow(`feedback_submit:${ip}`, 5, 600_000)) {
          sendJson(res, 429, { error: 'Terlalu sering mengirim masukan. Coba lagi nanti.' }, req);
          return;
        }
        const body = await readJsonBody(req);
        const result = feedbackStore.submit({
          category: body.category,
          name: body.name,
          message: body.message,
          page: body.page
        });
        if (!result.ok) {
          sendJson(res, result.status, { error: result.error }, req);
          return;
        }
        sendJson(res, 201, { ok: true, entry: result.entry }, req);
        return;
      }

      if (pathname === '/api/feedback/admin' && method === 'GET') {
        if (!disableRateLimit && !rateLimiter.allow(`feedback_admin:${ip}`, 40, 300_000)) {
          sendJson(res, 429, { error: 'Terlalu banyak percobaan akses masukan. Coba lagi nanti.' }, req);
          return;
        }
        const auth = feedbackStore.verifyAdminKey(req.headers['x-admin-key']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error }, req);
          return;
        }
        const from = url.searchParams.get('from') || '';
        const to = url.searchParams.get('to') || '';
        const includeArchived = url.searchParams.get('includeArchived') === 'true';
        const list = feedbackStore.list({
          sourceType: url.searchParams.get('sourceType') || '',
          category: url.searchParams.get('category') || '',
          tournamentCode: url.searchParams.get('tournamentCode') || '',
          rating: url.searchParams.get('rating') || '',
          adaBug: url.searchParams.get('adaBug') || '',
          unreadOnly: url.searchParams.get('unreadOnly') || '',
          lowQualityOnly: url.searchParams.get('lowQualityOnly') || '',
          from,
          to,
          includeArchived,
          webOnly: !includeArchived && !from && !to
        });
        const summary = feedbackStore.getSummary();
        sendJson(res, 200, { ok: true, total: list.length, items: list, summary }, req);
        return;
      }

      if (pathname === '/api/feedback/admin/read' && method === 'POST') {
        if (!isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Asal permintaan (Origin) tidak diizinkan.' }, req);
          return;
        }
        if (!disableRateLimit && !rateLimiter.allow(`feedback_admin:${ip}`, 30, 300_000)) {
          sendJson(res, 429, { error: 'Terlalu banyak percobaan akses masukan. Coba lagi nanti.' }, req);
          return;
        }
        const auth = feedbackStore.verifyAdminKey(req.headers['x-admin-key']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error }, req);
          return;
        }
        const body = await readJsonBody(req);
        const result = feedbackStore.markRead(body.id, body.dibaca !== false);
        if (!result.ok) {
          sendJson(res, result.status, { error: result.error }, req);
          return;
        }
        sendJson(res, 200, { ok: true, entry: result.entry }, req);
        return;
      }

      if (pathname === '/api/feedback/admin/delete' && method === 'POST') {
        if (!isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Asal permintaan (Origin) tidak diizinkan.' }, req);
          return;
        }
        if (!disableRateLimit && !rateLimiter.allow(`feedback_admin:${ip}`, 20, 300_000)) {
          sendJson(res, 429, { error: 'Terlalu banyak percobaan akses masukan. Coba lagi nanti.' }, req);
          return;
        }
        const auth = feedbackStore.verifyAdminKey(req.headers['x-admin-key']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error }, req);
          return;
        }
        const body = await readJsonBody(req);
        const deleted = feedbackStore.remove(body.id);
        sendJson(res, 200, { ok: true, deleted }, req);
        return;
      }

      if (pathname === '/api/tournaments' || pathname.startsWith('/api/tournaments/')) {
        if (method !== 'GET' && method !== 'HEAD' && !isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Asal permintaan (Origin) tidak diizinkan.' }, req);
          return;
        }
        const hostToken = typeof req.headers['x-host-token'] === 'string' ? req.headers['x-host-token'] : '';
        const playerToken = typeof req.headers['x-player-token'] === 'string' ? req.headers['x-player-token'] : '';
        const adminKey = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'] : '';
        const claimToken = typeof req.headers['x-claim-token'] === 'string' ? req.headers['x-claim-token'] : '';

        if (pathname === '/api/tournaments' && method === 'GET') {
          if (!disableRateLimit && !rateLimiter.allow(`api:${ip}`, 240, 60_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
            return;
          }
          const gameId = url.searchParams.get('game') || '';
          const status = url.searchParams.get('status') || '';
          const listed = tournamentStore.listPublic({ gameId, status });
          sendJson(
            res,
            200,
            { ok: true, tournaments: listed.tournaments, availableGames: listed.availableGames },
            req
          );
          return;
        }

        if (pathname === '/api/tournaments/admin/check' && method === 'GET') {
          if (!disableRateLimit && !rateLimiter.allow(`tournament_admin:${ip}`, 20, 300_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak percobaan akses admin. Coba lagi nanti.' }, req);
            return;
          }
          const auth = tournamentStore.verifyAdminKey(adminKey);
          if (!auth.ok) {
            sendJson(res, auth.status, { error: auth.error, code: auth.code }, req);
            return;
          }
          sendJson(res, 200, { ok: true }, req);
          return;
        }

        if (pathname === '/api/tournaments' && method === 'POST') {
          if (!disableRateLimit && !rateLimiter.allow(`tournament_admin:${ip}`, 20, 300_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak percobaan akses admin. Coba lagi nanti.' }, req);
            return;
          }
          const auth = tournamentStore.verifyAdminKey(adminKey);
          if (!auth.ok) {
            sendJson(res, auth.status, { error: auth.error, code: auth.code }, req);
            return;
          }
          if (!disableRateLimit && !rateLimiter.allow(`tournament_create:${ip}`, 10, 600_000)) {
            sendJson(res, 429, { error: 'Terlalu sering membuat turnamen. Coba lagi sebentar.' }, req);
            return;
          }
          const body = await readJsonBody(req);
          const result = tournamentStore.createTournament(body);
          if (!result.ok) {
            sendJson(res, result.status, { error: result.error, code: result.code }, req);
            return;
          }
          sendJson(res, 201, { ok: true, code: result.code, hostToken: result.hostToken, tournament: result.tournament }, req);
          return;
        }

        const detailMatch = pathname.match(/^\/api\/tournaments\/([A-Za-z0-9]+)$/);
        if (detailMatch && method === 'GET') {
          if (!disableRateLimit && !rateLimiter.allow(`api:${ip}`, 240, 60_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
            return;
          }
          const result = tournamentStore.getTournament(detailMatch[1], {
            hostToken,
            playerToken,
            adminKey,
            claimToken
          });
          if (!result.ok) {
            sendJson(res, result.status, { error: result.error, code: result.code }, req);
            return;
          }
          sendJson(
            res,
            200,
            {
              ok: true,
              isHost: result.isHost,
              viewerParticipantId: result.viewerParticipantId,
              claimTokenValid: Boolean(result.claimTokenValid),
              viewerFeedback: result.viewerFeedback || null,
              tournament: result.tournament
            },
            req
          );
          return;
        }

        const surveyGetMatch = pathname.match(/^\/api\/tournaments\/([A-Za-z0-9]+)\/feedback\/survey$/);
        if (surveyGetMatch && method === 'GET') {
          if (!disableRateLimit && !rateLimiter.allow(`api:${ip}`, 120, 60_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
            return;
          }
          const token = url.searchParams.get('token') || '';
          const result = tournamentStore.validateSurveyToken(surveyGetMatch[1], token);
          if (!result.ok) {
            sendJson(res, result.status, { error: result.error, code: result.code }, req);
            return;
          }
          sendJson(
            res,
            200,
            {
              ok: true,
              tournamentCode: result.tournamentCode,
              tournamentTitle: result.tournamentTitle,
              gameName: result.gameName,
              displayName: result.displayName
            },
            req
          );
          return;
        }

        const payoutAdminMatch = pathname.match(/^\/api\/tournaments\/([A-Za-z0-9]+)\/payout\/admin$/);
        if (payoutAdminMatch && method === 'GET') {
          if (!disableRateLimit && !rateLimiter.allow(`tournament_admin:${ip}`, 20, 300_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak percobaan akses admin. Coba lagi nanti.' }, req);
            return;
          }
          const result = tournamentStore.getAdminPayout(payoutAdminMatch[1], { hostToken, adminKey });
          if (!result.ok) {
            sendJson(res, result.status, { error: result.error, code: result.code }, req);
            return;
          }
          sendJson(res, 200, { ok: true, payoutDetail: result.payoutDetail }, req);
          return;
        }

        if (method === 'POST') {
          if (!disableRateLimit && !rateLimiter.allow(`tournament_write:${ip}`, 40, 60_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak aksi turnamen. Tunggu sebentar ya.' }, req);
            return;
          }

          const regOtpMatch = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/register\/(request-otp|resend-otp|verify-otp)$/
          );
          if (regOtpMatch) {
            const [, code, step] = regOtpMatch;
            if (
              step === 'request-otp' &&
              !disableRateLimit &&
              !rateLimiter.allow(`tournament_otp:${ip}`, 8, 600_000)
            ) {
              sendJson(res, 429, { error: 'Terlalu sering meminta kode OTP. Coba lagi beberapa menit lagi.' }, req);
              return;
            }
            const body = await readJsonBody(req);
            let result;
            if (step === 'request-otp') {
              result = await tournamentStore.requestRegistrationOtp(code, body, ip);
            } else if (step === 'resend-otp') {
              result = await tournamentStore.resendRegistrationOtp(code, body);
            } else {
              result = await tournamentStore.verifyRegistrationOtp(code, body);
            }
            if (!result.ok) {
              sendJson(res, result.status, { error: result.error, code: result.code }, req);
              return;
            }
            sendJson(res, result.status || 200, result, req);
            return;
          }

          const authCodeMatch = pathname.match(/^\/api\/tournaments\/([A-Za-z0-9]+)\/auth\/(code|resend-access)$/);
          if (authCodeMatch) {
            const [, code, authAction] = authCodeMatch;
            const body = await readJsonBody(req);
            const result =
              authAction === 'resend-access'
                ? await tournamentStore.resendParticipantAccess(code, body)
                : tournamentStore.authByCode(code, body);
            if (!result.ok) {
              sendJson(res, result.status, { error: result.error, code: result.code }, req);
              return;
            }
            sendJson(res, 200, result, req);
            return;
          }

          const payoutFbMatch = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/payout\/(feedback|exempt-feedback)$/
          );
          if (payoutFbMatch) {
            const [, code, fbAction] = payoutFbMatch;
            const body = await readJsonBody(req);
            if (fbAction === 'exempt-feedback') {
              if (!disableRateLimit && !rateLimiter.allow(`tournament_admin:${ip}`, 20, 300_000)) {
                sendJson(res, 429, { error: 'Terlalu banyak percobaan akses admin. Coba lagi nanti.' }, req);
                return;
              }
              const result = tournamentStore.exemptWinnerFeedback(code, {
                reason: body.reason,
                hostToken,
                adminKey
              });
              if (!result.ok) {
                sendJson(res, result.status, { error: result.error, code: result.code }, req);
                return;
              }
              sendJson(res, 200, result, req);
              return;
            }

            if (!disableRateLimit && !rateLimiter.allow(`feedback_submit:${ip}`, 15, 600_000)) {
              sendJson(res, 429, { error: 'Terlalu sering mengirim masukan. Coba lagi nanti.' }, req);
              return;
            }
            const auth = tournamentStore.resolveClaimAuth(code, {
              claimToken: body.claimToken || claimToken,
              playerToken
            });
            if (!auth.ok) {
              sendJson(res, auth.status, { error: auth.error, code: auth.code }, req);
              return;
            }
            const val = validateWinnerClaimFeedback(body);
            if (!val.ok) {
              sendJson(res, 400, { error: val.error, code: 'INVALID_FEEDBACK' }, req);
              return;
            }
            const fbRes = feedbackStore.submitStructured({
              sourceType: 'winner_claim',
              claimKind: auth.claimKind,
              tournamentCode: auth.tournamentCode,
              gameName: auth.gameName,
              participantId: auth.participantId,
              displayName: auth.displayName,
              rating: val.data.rating,
              topik: val.data.topik,
              jawabanUtama: val.data.jawabanUtama,
              adaBug: val.data.adaBug,
              detailBug: val.data.detailBug,
              saranLain: val.data.saranLain,
              lowQuality: val.data.lowQuality,
              rewardEligible: true,
              konteksTeknis: body.konteksTeknis || null,
              clientRequestId: body.clientRequestId || null
            });
            if (!fbRes.ok) {
              sendJson(res, fbRes.status || 500, { error: fbRes.error, code: fbRes.code }, req);
              return;
            }
            const linked = tournamentStore.markWinnerFeedbackSubmitted(code, {
              participantId: auth.participantId,
              feedbackId: fbRes.entry.id,
              claimKind: auth.claimKind
            });
            if (!linked.ok) {
              sendJson(res, linked.status, { error: linked.error, code: linked.code }, req);
              return;
            }
            sendJson(
              res,
              200,
              {
                ok: true,
                duplicate: Boolean(fbRes.duplicate),
                entry: fbRes.entry,
                viewerFeedback: linked.viewerFeedback,
                tournament: linked.tournament
              },
              req
            );
            return;
          }

          const trnFbMatch = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/feedback\/(post-match|survey|problem-report)$/
          );
          if (trnFbMatch) {
            const [, code, fbKind] = trnFbMatch;
            if (!disableRateLimit && !rateLimiter.allow(`feedback_submit:${ip}`, 15, 600_000)) {
              sendJson(res, 429, { error: 'Terlalu sering mengirim masukan. Coba lagi nanti.' }, req);
              return;
            }
            const body = await readJsonBody(req);

            if (fbKind === 'post-match') {
              const auth = tournamentStore.resolveParticipantAuth(code, { playerToken });
              if (!auth.ok) {
                sendJson(res, auth.status, { error: auth.error, code: auth.code }, req);
                return;
              }
              const val = validatePostMatchFeedback(body);
              if (!val.ok) {
                sendJson(res, 400, { error: val.error, code: 'INVALID_FEEDBACK' }, req);
                return;
              }
              const cleanMatchId = typeof body.matchId === 'string' ? body.matchId.trim().slice(0, 32) : null;
              const fbRes = feedbackStore.submitStructured({
                sourceType: 'participant_post_match',
                tournamentCode: auth.tournamentCode,
                gameName: auth.gameName,
                matchId: cleanMatchId,
                participantId: auth.participantId,
                displayName: auth.displayName,
                rating: val.data.rating,
                jawabanUtama: val.data.jawabanUtama,
                lowQuality: val.data.lowQuality,
                rewardEligible: true,
                konteksTeknis: body.konteksTeknis || null,
                clientRequestId: body.clientRequestId || null
              });
              if (!fbRes.ok) {
                sendJson(res, fbRes.status || 500, { error: fbRes.error, code: fbRes.code }, req);
                return;
              }
              const rec = tournamentStore.recordParticipantFeedback(code, {
                participantId: auth.participantId,
                sourceType: 'participant_post_match',
                matchId: cleanMatchId,
                feedbackId: fbRes.entry.id
              });
              sendJson(
                res,
                200,
                {
                  ok: true,
                  duplicate: Boolean(fbRes.duplicate),
                  entry: fbRes.entry,
                  viewerFeedback: rec.ok ? rec.viewerFeedback : null
                },
                req
              );
              return;
            }

            if (fbKind === 'survey') {
              const sv = tournamentStore.validateSurveyToken(code, body.surveyToken || '');
              if (!sv.ok) {
                sendJson(res, sv.status, { error: sv.error, code: sv.code }, req);
                return;
              }
              const val = validateSurveyFeedback(body);
              if (!val.ok) {
                sendJson(res, 400, { error: val.error, code: 'INVALID_FEEDBACK' }, req);
                return;
              }
              const fbRes = feedbackStore.submitStructured({
                sourceType: 'participant_survey',
                tournamentCode: sv.tournamentCode,
                gameName: sv.gameName,
                participantId: sv.participantId,
                displayName: sv.displayName,
                rating: val.data.rating,
                jawabanUtama: val.data.jawabanUtama,
                adaBug: val.data.adaBug,
                detailBug: val.data.detailBug,
                lowQuality: val.data.lowQuality,
                rewardEligible: true,
                konteksTeknis: body.konteksTeknis || null,
                clientRequestId: body.clientRequestId || null
              });
              if (!fbRes.ok) {
                sendJson(res, fbRes.status || 500, { error: fbRes.error, code: fbRes.code }, req);
                return;
              }
              tournamentStore.consumeSurveyToken(code, body.surveyToken || '', fbRes.entry.id);
              sendJson(
                res,
                200,
                {
                  ok: true,
                  duplicate: Boolean(fbRes.duplicate),
                  entry: fbRes.entry
                },
                req
              );
              return;
            }

            // problem-report
            const auth = tournamentStore.resolveParticipantAuth(code, {
              playerToken,
              hostToken,
              adminKey,
              allowHost: true
            });
            if (!auth.ok) {
              sendJson(res, auth.status, { error: auth.error, code: auth.code }, req);
              return;
            }
            const val = validateProblemReport(body);
            if (!val.ok) {
              sendJson(res, 400, { error: val.error, code: 'INVALID_FEEDBACK' }, req);
              return;
            }
            const cleanMatchId = typeof body.matchId === 'string' ? body.matchId.trim().slice(0, 32) : null;
            const fbRes = feedbackStore.submitStructured({
              sourceType: 'problem_report',
              tournamentCode: auth.tournamentCode,
              gameName: auth.gameName,
              matchId: cleanMatchId,
              participantId: auth.participantId,
              displayName: auth.displayName,
              topik: val.data.topik,
              jawabanUtama: val.data.jawabanUtama,
              adaBug: true,
              lowQuality: val.data.lowQuality,
              rewardEligible: true,
              konteksTeknis: body.konteksTeknis || null,
              clientRequestId: body.clientRequestId || null
            });
            if (!fbRes.ok) {
              sendJson(res, fbRes.status || 500, { error: fbRes.error, code: fbRes.code }, req);
              return;
            }
            if (auth.participantId !== 'host') {
              tournamentStore.recordParticipantFeedback(code, {
                participantId: auth.participantId,
                sourceType: 'problem_report',
                matchId: cleanMatchId,
                feedbackId: fbRes.entry.id
              });
            }
            sendJson(
              res,
              200,
              {
                ok: true,
                duplicate: Boolean(fbRes.duplicate),
                entry: fbRes.entry
              },
              req
            );
            return;
          }

          const payoutActionMatch = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/payout\/(send-claim|resend-claim|submit|request-correction|mark-paid|forfeit-to-runnerup)$/
          );
          if (payoutActionMatch) {
            const [, code, pAction] = payoutActionMatch;
            const body = await readJsonBody(req);
            let result;
            if (pAction === 'send-claim') {
              result = await tournamentStore.sendWinnerClaim(code, { hostToken, adminKey });
            } else if (pAction === 'resend-claim') {
              result = await tournamentStore.resendWinnerClaim(code, { playerToken });
            } else if (pAction === 'submit') {
              result = tournamentStore.submitWinnerPayout(code, body);
            } else if (pAction === 'request-correction') {
              result = await tournamentStore.requestPayoutCorrection(code, {
                reason: body.reason,
                hostToken,
                adminKey
              });
            } else if (pAction === 'forfeit-to-runnerup') {
              result = tournamentStore.forfeitPayoutToRunnerUp(code, { hostToken, adminKey });
            } else {
              result = await tournamentStore.markPayoutPaid(code, {
                proofNote: body.proofNote,
                hostToken,
                adminKey
              });
            }
            if (!result.ok) {
              sendJson(res, result.status, { error: result.error, code: result.code }, req);
              return;
            }
            sendJson(res, 200, result, req);
            return;
          }

          const actionMatch = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/(join|leave|close-registration|draw-bracket|publish-bracket|start|pause|resume|cancel|delete)$/
          );
          if (actionMatch) {
            const code = actionMatch[1];
            const action = actionMatch[2];
            const body = await readJsonBody(req);
            let result;
            if (action === 'join') {
              result = tournamentStore.joinTournament(code, body, { hostToken, adminKey });
              if (result.ok) {
                sendJson(
                  res,
                  201,
                  {
                    ok: true,
                    participantId: result.participantId,
                    participantCode: result.participantCode,
                    playerToken: result.playerToken,
                    tournament: result.tournament
                  },
                  req
                );
                return;
              }
            } else if (action === 'leave') {
              result = await tournamentStore.leaveTournament(code, {
                participantId: body.participantId,
                hostToken,
                playerToken,
                adminKey
              });
            } else if (action === 'close-registration') {
              result = await tournamentStore.closeRegistration(code, { hostToken, adminKey });
            } else if (action === 'draw-bracket') {
              result = tournamentStore.drawBracket(code, {
                swapA: body.swapA,
                swapB: body.swapB,
                hostToken,
                adminKey
              });
            } else if (action === 'publish-bracket') {
              result = await tournamentStore.publishBracket(code, { hostToken, adminKey });
            } else if (action === 'start') {
              result = tournamentStore.startTournament(code, {
                roundSchedules: body.roundSchedules,
                hostToken,
                adminKey
              });
            } else if (action === 'pause') {
              result = tournamentStore.pauseTournament(code, {
                reason: body.reason,
                hostToken,
                adminKey
              });
            } else if (action === 'resume') {
              result = tournamentStore.resumeTournament(code, { hostToken, adminKey });
            } else if (action === 'cancel') {
              result = await tournamentStore.cancelTournament(code, {
                reason: body.reason,
                hostToken,
                adminKey
              });
            } else if (action === 'delete') {
              result = tournamentStore.deleteTournament(code, { hostToken, adminKey });
              if (result.ok) {
                sendJson(res, 200, { ok: true, deleted: true }, req);
                return;
              }
            }
            if (result && !result.ok) {
              sendJson(res, result.status, { error: result.error, code: result.code }, req);
              return;
            }
            if (result) {
              sendJson(res, result.status || 200, { ok: true, tournament: result.tournament }, req);
              return;
            }
          }

          const dqMatch = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/participants\/([A-Za-z0-9_-]+)\/disqualify$/
          );
          if (dqMatch) {
            const [, code, pid] = dqMatch;
            const body = await readJsonBody(req);
            const result = tournamentStore.disqualifyParticipant(code, pid, {
              reason: body.reason,
              hostToken,
              adminKey
            });
            if (!result.ok) {
              sendJson(res, result.status, { error: result.error, code: result.code }, req);
              return;
            }
            sendJson(res, 200, { ok: true, tournament: result.tournament }, req);
            return;
          }

          const matchAction = pathname.match(
            /^\/api\/tournaments\/([A-Za-z0-9]+)\/matches\/([A-Za-z0-9_-]+)\/(checkin|ticket|room|report|ticket-report|dispute|admin-dispute|admin-resolve|result)$/
          );
          if (matchAction) {
            const [, code, matchId, subAction] = matchAction;
            const body = await readJsonBody(req);
            let result;
            if (subAction === 'checkin') {
              result = tournamentStore.checkInMatch(code, matchId, { playerToken });
              if (result.ok) {
                tournamentRooms.sync();
                result = tournamentStore.getTournament(code, { playerToken });
              }
            } else if (subAction === 'ticket') {
              tournamentRooms.sync();
              result = tournamentStore.issueMatchTicket(code, matchId, {
                playerToken,
                hostToken,
                adminKey
              });
              if (result.ok) {
                sendJson(res, 200, { ok: true, ticket: result.ticket, roomCode: result.roomCode }, req);
                return;
              }
            } else if (subAction === 'room') {
              result = tournamentStore.attachMatchRoom(code, matchId, {
                roomCode: body.roomCode,
                hostToken,
                playerToken,
                adminKey
              });
            } else if (subAction === 'report' || subAction === 'ticket-report' || subAction === 'dispute') {
              result = tournamentStore.reportMatchIssue(code, matchId, {
                reason: body.reason,
                playerToken
              });
            } else if (subAction === 'admin-dispute') {
              result = tournamentStore.adminDisputeMatch(code, matchId, {
                reason: body.reason,
                hostToken,
                adminKey
              });
            } else if (subAction === 'admin-resolve') {
              result = tournamentStore.adminResolveDispute(code, matchId, {
                action: body.action,
                winnerId: body.winnerId,
                placements: body.placements,
                reasonType: body.reasonType,
                note: body.note,
                hostToken,
                adminKey
              });
            } else if (subAction === 'result') {
              result = tournamentStore.setMatchResult(code, matchId, {
                winnerId: body.winnerId,
                placements: body.placements,
                reasonType: body.reasonType,
                note: body.note,
                confirmCascade: body.confirmCascade,
                hostToken,
                adminKey
              });
            }
            if (!result.ok) {
              sendJson(res, result.status, { error: result.error, code: result.code }, req);
              return;
            }
            sendJson(res, 200, { ok: true, tournament: result.tournament }, req);
            return;
          }
        }
      }

      if (pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD' && !isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Asal permintaan (Origin) tidak diizinkan.' }, req);
          return;
        }

        if (!disableRateLimit) {
          const isCreateRoom =
            method === 'POST' &&
            (pathname === '/api/rooms' ||
              pathname === '/api/uno/rooms' ||
              pathname === '/api/catur/rooms' ||
              pathname === '/api/ludo/rooms' ||
              pathname === '/api/ular-tangga/rooms' ||
              pathname === '/api/urut-kilat/rooms' ||
              pathname === '/api/sambung-kata/rooms');
          const isLookupOrJoin =
            /^\/api\/(?:(?:uno|catur|ludo|ular-tangga|urut-kilat|sambung-kata)\/)?rooms\/[A-Za-z0-9]+\/(?:info|join)$/.test(pathname) &&
            (method === 'GET' || method === 'POST');
          const isGameplayAction =
            method === 'POST' &&
            /^\/api\/(?:(?:uno|catur|ludo|ular-tangga|urut-kilat|sambung-kata)\/)?rooms\/[A-Za-z0-9]+\/[a-z-]+$/.test(pathname) &&
            !isLookupOrJoin;

          if (isCreateRoom) {
            if (!rateLimiter.allow(`create:${ip}`, 15, 60_000)) {
              sendJson(res, 429, { error: 'Terlalu banyak membuat room. Tunggu sebentar ya.' }, req);
              return;
            }
          } else if (isLookupOrJoin) {
            if (!rateLimiter.allow(`lookup:${ip}`, 20, 60_000)) {
              sendJson(res, 429, { error: 'Terlalu banyak memeriksa atau mencoba masuk room. Tunggu sebentar ya.' }, req);
              return;
            }
          } else if (isGameplayAction) {
            if (!rateLimiter.allow(`action:${ip}`, 60, 10_000)) {
              sendJson(res, 429, { error: 'Terlalu cepat mengirim aksi. Tunggu sebentar ya.' }, req);
              return;
            }
          } else if (validDictionaryAdmin) {
            if (!rateLimiter.allow(`dictionary_admin:${ip}`, 120, 60_000)) {
              sendJson(res, 429, { error: 'Terlalu banyak permintaan admin. Tunggu sebentar lalu coba lagi.' }, req);
              return;
            }
          } else if (!rateLimiter.allow(`api:${ip}`, 240, 60_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
            return;
          }
        }
      }

      const tournamentJoin = pathname.match(/^\/api\/tournament-rooms\/([A-Za-z0-9]+)\/(join|forfeit)$/);
      if (method === 'POST' && tournamentJoin) {
        if (!isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Asal permintaan (Origin) tidak diizinkan.' }, req);
          return;
        }
        const body = await readJsonBody(req);
        tournamentRooms.sync();
        const roomCode = tournamentJoin[1].toUpperCase();
        const result = tournamentJoin[2] === 'join'
          ? tournamentRooms.join(roomCode, body.ticket)
          : tournamentRooms.forfeit(roomCode, body.playerId, req.headers['x-player-token']);
        sendJson(res, 200, result, req);
        return;
      }

      tournamentRooms.enforce(pathname, method);
      const handledMejaMemori = await handleMejaMemoriRoutes({
        req,
        res,
        url,
        pathname,
        method,
        roomManager,
        unoRoomManager,
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledMejaMemori) {
        return;
      }

      const handledUno = await handleUnoRoutes({
        req,
        res,
        url,
        pathname,
        method,
        unoRoomManager,
        mejaMemoriRoomManager: roomManager,
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledUno) {
        return;
      }

      const otherManagers = [roomManager, unoRoomManager, caturRoomManager, ludoRoomManager, ularTanggaRoomManager, sequenceRoomManager, sambungKataRoomManager];

      const handledCatur = await handleCaturRoutes({
        req,
        res,
        url,
        pathname,
        method,
        caturRoomManager,
        otherManagers: otherManagers.filter((m) => m !== caturRoomManager),
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledCatur) {
        return;
      }

      const handledLudo = await handleLudoRoutes({
        req,
        res,
        url,
        pathname,
        method,
        ludoRoomManager,
        otherManagers: otherManagers.filter((m) => m !== ludoRoomManager),
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledLudo) {
        return;
      }

      const handledUlarTangga = await handleUlarTanggaRoutes({
        req,
        res,
        url,
        pathname,
        method,
        ularTanggaRoomManager,
        otherManagers: otherManagers.filter((m) => m !== ularTanggaRoomManager),
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledUlarTangga) {
        return;
      }

      const handledSequence = await handleSequenceRoutes({
        req,
        res,
        url,
        pathname,
        method,
        sequenceRoomManager,
        otherManagers: otherManagers.filter((manager) => manager !== sequenceRoomManager),
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledSequence) {
        return;
      }

      const handledSambungKata = await handleSambungKataRoutes({
        req,
        res,
        url,
        pathname,
        method,
        sambungKataRoomManager,
        sambungKataDictionaryDb: options.sambungKataDictionaryDb || sambungKataRoomManager.dictionaryDb,
        sambungKataWordValidator: options.sambungKataWordValidator || sambungKataRoomManager.wordValidator,
        verifyAdminKey: (key) => feedbackStore.verifyAdminKey(key),
        otherManagers: otherManagers.filter((manager) => manager !== sambungKataRoomManager),
        sseConnections,
        maxSseConnections: maxSse,
        acquireSseSlot: () => acquireSseSlot(ip),
        securityHeaders: getSecurityHeaders(req),
        sendJson: (targetRes, status, payload) => sendJson(targetRes, status, payload, req),
        readJsonBody
      });
      if (handledSambungKata) {
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' }, req);
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const redirectTarget = CANONICAL_REDIRECTS.get(pathname);
        if (redirectTarget) {
          res.writeHead(301, {
            ...getSecurityHeaders(req),
            Location: redirectTarget,
            'Cache-Control': 'public, max-age=3600'
          });
          res.end();
          return;
        }
        await serveStatic(req, res, pathname, {
          transformHtml: (html) => buildDynamicIndexHtml(html, url, req, tournamentStore)
        });
        return;
      }

      sendJson(res, 405, { error: 'Metode tidak didukung.' }, req);
    } catch (err) {
      if (err?.code === 'DICTIONARY_UNAVAILABLE') {
        sendJson(res,503,{error:'Penyimpanan kamus belum tersedia. Perubahan belum dikonfirmasi; coba lagi setelah koneksi pulih.',code:err.code,requestId},req);
        return;
      }
      if (
        err instanceof RoomError ||
        err instanceof UnoRoomError ||
        err instanceof BoardRoomError ||
        err instanceof CaturRoomError ||
        err instanceof LudoRoomError ||
        err instanceof SnakesRoomError
      ) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code }, req);
        return;
      }
      console.error('Server error:', { requestId, errorClass:err?.code || err?.name || 'unknown' });
      sendJson(res, 500, { error: 'Terjadi kesalahan pada server.' }, req);
    }
  });

  // Render reverse proxy compatibility & slowloris mitigation
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 65_000;

  server.on('close', () => {
    if (ownsUnoManager) {
      unoRoomManager.dispose();
    }
    if (ownsCaturManager) {
      caturRoomManager.dispose();
    }
    if (ownsLudoManager) {
      ludoRoomManager.dispose();
    }
    if (ownsUlarTanggaManager) {
      ularTanggaRoomManager.dispose();
    }
    if (ownsSequenceManager) {
      sequenceRoomManager.dispose();
    }
    if (ownsSambungKataManager) {
      sambungKataRoomManager.dispose();
    }
    for (const conn of sseConnections) {
      clearInterval(conn.heartbeat);
      if (!conn.res.writableEnded) {
        conn.res.end();
      }
    }
    sseConnections.clear();
  });

  server.feedbackStore = feedbackStore;
  server.tournamentStore = tournamentStore;
  const tournamentTickTimer = setInterval(() => {
    tournamentStore.tickTimers();
    tournamentRooms.sync();
  }, 2000);
  tournamentTickTimer.unref();
  server.on('close', () => {
    clearInterval(tournamentTickTimer);
  });

  return server;
}

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const list of Object.values(interfaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }
  return addresses;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const localEnvFile = path.join(__dirname, '.env');
  if (existsSync(localEnvFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(localEnvFile);
  }
  const port = Number(process.env.PORT) || 3000;
  const roomManager = new RoomManager();
  const unoRoomManager = new UnoRoomManager();
  const caturRoomManager = new CaturRoomManager();
  const ludoRoomManager = new LudoRoomManager();
  const ularTanggaRoomManager = new UlarTanggaRoomManager();
  const sequenceRoomManager = new SequenceRoomManager();
  let sambungKataDictionaryDb = null;
  let dictionaryLifecycle = null;
  const configuredSnapshotPath = process.env.SAMBUNG_KATA_SNAPSHOT_PATH || (existsSync(DEFAULT_SNAPSHOT_PATH) ? DEFAULT_SNAPSHOT_PATH : null);
  const snapshotUrl = String(process.env.SAMBUNG_KATA_SNAPSHOT_URL || '').trim();
  const hasDurableUrl = Boolean(process.env.SAMBUNG_KATA_DATABASE_URL);
  const usesAsyncDictionaryBoot = hasDurableUrl || Boolean(configuredSnapshotPath) || Boolean(snapshotUrl);
  let sambungKataDatabaseUnavailable = usesAsyncDictionaryBoot;
  if (usesAsyncDictionaryBoot) {
    sambungKataDictionaryDb = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
  }
  const sambungKataRoomManager = new SambungKataRoomManager(
    sambungKataDictionaryDb ? { dictionaryDb: sambungKataDictionaryDb } : {}
  );
  sambungKataRoomManager.durableUnavailable = sambungKataDatabaseUnavailable;
  async function resolveRuntimeSnapshotPath(signal) {
    if (configuredSnapshotPath && existsSync(configuredSnapshotPath)) return configuredSnapshotPath;
    if (!snapshotUrl) return null;
    const targetPath = configuredSnapshotPath || DEFAULT_SNAPSHOT_PATH;
    const res = await fetch(snapshotUrl, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
    if (!res.ok) throw new Error(`Snapshot download HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, bytes);
    console.info('Downloaded runtime dictionary snapshot:', { bytes: bytes.length });
    return targetPath;
  }
  if (usesAsyncDictionaryBoot) {
    dictionaryLifecycle = createDictionaryLifecycle({
      probe: hasDurableUrl ? probeDurableDictionary : null,
      async load(signal) {
        const staging = createSambungKataDictionaryDb({ dbPath: ':memory:', autoBootstrap: false });
        try {
          const resolvedSnapshotPath = await resolveRuntimeSnapshotPath(signal);
          if (!hasDurableUrl && resolvedSnapshotPath) {
            return await createSnapshotDictionaryDb(staging, resolvedSnapshotPath, {
              signal,
              onMetric: info => console.info('Dictionary bootstrap:', info)
            });
          }
          const disableFullBootstrap = process.env.SAMBUNG_KATA_DISABLE_FULL_BOOTSTRAP === 'true';
          const pauseUsageWrites = process.env.SAMBUNG_KATA_PAUSE_USAGE_WRITES === 'true';
          const optionalDbDelta = process.env.SAMBUNG_KATA_OPTIONAL_DB_DELTA !== 'false';
          const writeOverlay = process.env.SAMBUNG_KATA_WRITE_OVERLAY === 'true';
          const separateUsageTable = process.env.SAMBUNG_KATA_SEPARATE_USAGE !== 'false';
          try {
            return await createDurableDictionaryDb(staging, {
              memoryWords: true,
              signal,
              snapshotPath: resolvedSnapshotPath,
              disableFullBootstrap,
              pauseUsageWrites,
              writeOverlay,
              separateUsageTable,
              onMetric: info => console.info('Dictionary bootstrap:', info)
            });
          } catch (error) {
            if (resolvedSnapshotPath && optionalDbDelta && !signal?.aborted && error?.code !== 'DICTIONARY_CAPACITY') {
              console.warn('Dictionary DB delta unavailable; falling back to read-only local snapshot:', {
                errorClass: error?.code || error?.name || 'dependency'
              });
              return await createSnapshotDictionaryDb(staging, resolvedSnapshotPath, {
                signal,
                onMetric: info => console.info('Dictionary bootstrap:', info)
              });
            }
            throw error;
          }
        } catch (error) { staging.close(); throw error; }
      },
      publish(ready) {
        sambungKataDictionaryDb.close();
        sambungKataDictionaryDb = ready;
        sambungKataRoomManager.dictionaryDb = ready;
        sambungKataRoomManager.wordValidator = createWordValidator({ db: ready });
        sambungKataRoomManager.durableUnavailable = false;
      }
    });
    sambungKataRoomManager.dictionaryState = dictionaryLifecycle.state;
  }
  const cleanupInterval = setInterval(() => {
    roomManager.cleanupStaleRooms();
    unoRoomManager.cleanupStaleRooms();
    caturRoomManager.cleanupStaleRooms();
    ludoRoomManager.cleanupStaleRooms();
    ularTanggaRoomManager.cleanupStaleRooms();
    sequenceRoomManager.cleanupStaleRooms();
    sambungKataRoomManager.cleanupStaleRooms();
  }, 15 * 60 * 1000);
  cleanupInterval.unref();

  const server = createAppServer(roomManager, {
    unoRoomManager,
    caturRoomManager,
    ludoRoomManager,
    ularTanggaRoomManager,
    sequenceRoomManager,
    sambungKataRoomManager
  });
  let durableAppStoresHandle = null;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Meja Main berjalan di http://localhost:${port}`);
    if (dictionaryLifecycle) setImmediate(() => { void dictionaryLifecycle.start(); });
    const appDbUrl = process.env.MEJA_MAIN_DATABASE_URL || process.env.SAMBUNG_KATA_DATABASE_URL || '';
    if (appDbUrl) {
      setImmediate(() => {
        void attachDurableAppStores({
          connectionString: appDbUrl,
          feedbackStore: server.feedbackStore,
          tournamentStore: server.tournamentStore,
          onMetric: (info) => console.warn('App stores metric:', info)
        })
          .then((handle) => {
            durableAppStoresHandle = handle;
            if (handle?.enabled) console.info('Durable app stores connected (tournaments & feedback)');
          })
          .catch((error) => {
            console.warn('Durable app stores unavailable; using local disk fallback:', {
              errorClass: error?.code || error?.name || 'error'
            });
          });
      });
    }
    if (process.env.NODE_ENV !== 'production') {
      const lanIps = getLanAddresses();
      for (const ip of lanIps) {
        console.log(`Akses jaringan lokal (LAN): http://${ip}:${port}`);
      }
    }
  });

  const eventLoopDelay = monitorEventLoopDelay({ resolution: 100 });
  eventLoopDelay.enable();
  const runtimeMonitor = setInterval(() => {
    const maxDelayMs = Math.round(eventLoopDelay.max / 1e6);
    const rssMiB = Math.round(process.memoryUsage().rss / 1024 / 1024);
    if (maxDelayMs >= 1000 || rssMiB >= 350) {
      const memory = process.memoryUsage();
      console.warn('Server resource pressure:', { maxDelayMs, rssMiB, p50Ms:Math.round(eventLoopDelay.percentile(50)/1e6), p95Ms:Math.round(eventLoopDelay.percentile(95)/1e6), p99Ms:Math.round(eventLoopDelay.percentile(99)/1e6), windowSeconds:10,
        heapUsedMiB:Math.round(memory.heapUsed/1048576), heapTotalMiB:Math.round(memory.heapTotal/1048576), externalMiB:Math.round(memory.external/1048576), arrayBuffersMiB:Math.round(memory.arrayBuffers/1048576), uptimeSeconds: Math.round(process.uptime()) });
    }
    eventLoopDelay.reset();
  }, 10_000);
  runtimeMonitor.unref();

  let recoveringWrites = false;
  const dictionaryRecovery = setInterval(async () => {
    if (recoveringWrites) return;
    const status = sambungKataDictionaryDb?.durableStatus?.();
    if (status && !status.writable && !['quota','auth','schema'].includes(status.errorClass)) {
      recoveringWrites = true;
      try {
        await sambungKataDictionaryDb.durableRecover();
        sambungKataRoomManager.flushPendingMatchStats();
        await sambungKataDictionaryDb.durableFlush();
        console.info('Dictionary writes recovered');
      } catch { console.warn('Dictionary writes unavailable; next probe in 60s'); }
      finally { recoveringWrites = false; }
    } else if (!status || status.writable) {
      sambungKataRoomManager.flushPendingMatchStats();
    }
  },60_000);
  dictionaryRecovery.unref();
  const dictionaryDeltaSync = setInterval(() => {
    if ([...sambungKataRoomManager.rooms.values()].some(room => room.status === 'playing')) {
      void sambungKataDictionaryDb?.syncDictionaryDelta?.().catch(error => console.warn('Dictionary delta unavailable:', { errorClass: error?.code || 'dependency' }));
    }
  }, 300_000);
  dictionaryDeltaSync.unref();

  const shutdown = () => {
    clearInterval(dictionaryDeltaSync);
    clearInterval(dictionaryRecovery);
    clearInterval(runtimeMonitor);
    eventLoopDelay.disable();
    clearInterval(cleanupInterval);
    roomManager.dispose();
    unoRoomManager.dispose();
    caturRoomManager.dispose();
    ludoRoomManager.dispose();
    ularTanggaRoomManager.dispose();
    sequenceRoomManager.dispose();
    sambungKataRoomManager.dispose();
    server.close(async () => {
      try {
        await dictionaryLifecycle?.stop();
        await durableAppStoresHandle?.close?.();
        await sambungKataDictionaryDb?.closeDurable?.();
        process.exit(0);
      } catch (error) {
        console.error('Gagal menyimpan perubahan kamus saat server ditutup:', error);
        process.exit(1);
      }
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

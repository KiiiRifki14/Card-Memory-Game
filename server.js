import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { BoardRoomError } from './server/shared/roomBase.js';
import { createFeedbackStore } from './server/shared/feedbackStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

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
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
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
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...getSecurityHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req) {
  const declaredLength = Number(req?.headers?.['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BYTES) {
    throw new RoomError('Ukuran permintaan terlalu besar.', 413);
  }
  const chunks = [];
  let totalSize = 0;
  for await (const chunk of req) {
    totalSize += chunk.length;
    if (totalSize > MAX_JSON_BYTES) {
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

async function serveStatic(req, res, pathname) {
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
      sendJson(res, 404, { error: 'Berkas tidak ditemukan.' }, req);
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const content = await fs.readFile(resolved);
    const isImmutableMedia = ['.webp', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.woff', '.woff2', '.mp3', '.ogg', '.wav'].includes(ext);
    const hasVersionQuery = typeof req.url === 'string' && req.url.includes('?v=');
    let cacheControl = 'no-cache, must-revalidate';
    if (ext === '.html') {
      cacheControl = 'no-cache, must-revalidate';
    } else if (isImmutableMedia || ((ext === '.js' || ext === '.css') && hasVersionQuery)) {
      cacheControl = 'public, max-age=31536000, immutable';
    }
    const headers = {
      ...getSecurityHeaders(req),
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': cacheControl
    };
    if (ext === '.html') {
      headers.Pragma = 'no-cache';
      headers.Expires = '0';
    }
    res.writeHead(200, headers);
    res.end(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      sendJson(res, 404, { error: 'Halaman tidak ditemukan.' }, req);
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
  const sseConnections = new Set();
  const sseByIp = new Map();
  const rateLimiter = createRateLimiter();
  const maxSse = Number(options.maxSseConnections) || MAX_SSE_CONNECTIONS;
  const maxSsePerIp = Number(options.maxSsePerIp) || 10;
  const disableRateLimit = Boolean(options.disableRateLimit);
  const feedbackStore =
    options.feedbackStore ||
    createFeedbackStore({
      adminKey: options.feedbackAdminKey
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

    try {
      if (!disableRateLimit && !rateLimiter.allow(`http:${ip}`, 300, 60_000)) {
        res.setHeader('Retry-After', '10');
        sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(
          res,
          200,
          {
            ok: true,
            rooms: roomManager.rooms.size,
            unoRooms: unoRoomManager.rooms.size,
            caturRooms: caturRoomManager.rooms.size,
            ludoRooms: ludoRoomManager.rooms.size,
            snakesRooms: ularTanggaRoomManager.rooms.size
          },
          req
        );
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
        if (!disableRateLimit && !rateLimiter.allow(`feedback_admin:${ip}`, 20, 300_000)) {
          sendJson(res, 429, { error: 'Terlalu banyak percobaan akses masukan. Coba lagi nanti.' }, req);
          return;
        }
        const auth = feedbackStore.verifyAdminKey(req.headers['x-admin-key']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error }, req);
          return;
        }
        const list = feedbackStore.list();
        sendJson(res, 200, { ok: true, total: list.length, items: list }, req);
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
              pathname === '/api/ular-tangga/rooms');
          const isLookupOrJoin =
            /^\/api\/(?:(?:uno|catur|ludo|ular-tangga)\/)?rooms\/[A-Za-z0-9]+\/(?:info|join)$/.test(pathname) &&
            (method === 'GET' || method === 'POST');
          const isGameplayAction =
            method === 'POST' &&
            /^\/api\/(?:(?:uno|catur|ludo|ular-tangga)\/)?rooms\/[A-Za-z0-9]+\/[a-z-]+$/.test(pathname) &&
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
          } else if (!rateLimiter.allow(`api:${ip}`, 240, 60_000)) {
            sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, req);
            return;
          }
        }
      }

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

      const otherManagers = [roomManager, unoRoomManager, caturRoomManager, ludoRoomManager, ularTanggaRoomManager];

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

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' }, req);
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        await serveStatic(req, res, pathname);
        return;
      }

      sendJson(res, 405, { error: 'Metode tidak didukung.' }, req);
    } catch (err) {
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
      console.error('Server error:', err);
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
    for (const conn of sseConnections) {
      clearInterval(conn.heartbeat);
      if (!conn.res.writableEnded) {
        conn.res.end();
      }
    }
    sseConnections.clear();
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
  const port = Number(process.env.PORT) || 3000;
  const roomManager = new RoomManager();
  const unoRoomManager = new UnoRoomManager();
  const caturRoomManager = new CaturRoomManager();
  const ludoRoomManager = new LudoRoomManager();
  const ularTanggaRoomManager = new UlarTanggaRoomManager();
  const cleanupInterval = setInterval(() => {
    roomManager.cleanupStaleRooms();
    unoRoomManager.cleanupStaleRooms();
    caturRoomManager.cleanupStaleRooms();
    ludoRoomManager.cleanupStaleRooms();
    ularTanggaRoomManager.cleanupStaleRooms();
  }, 15 * 60 * 1000);
  cleanupInterval.unref();

  const server = createAppServer(roomManager, {
    unoRoomManager,
    caturRoomManager,
    ludoRoomManager,
    ularTanggaRoomManager
  });
  server.listen(port, '0.0.0.0', () => {
    console.log(`Meja Main berjalan di http://localhost:${port}`);
    if (process.env.NODE_ENV !== 'production') {
      const lanIps = getLanAddresses();
      for (const ip of lanIps) {
        console.log(`Akses jaringan lokal (LAN): http://${ip}:${port}`);
      }
    }
  });

  const shutdown = () => {
    clearInterval(cleanupInterval);
    roomManager.dispose();
    unoRoomManager.dispose();
    caturRoomManager.dispose();
    ludoRoomManager.dispose();
    ularTanggaRoomManager.dispose();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

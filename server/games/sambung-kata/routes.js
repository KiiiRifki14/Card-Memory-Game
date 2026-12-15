import { createHash } from 'node:crypto';
import { withDeadline } from '../../shared/asyncDeadline.js';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { gunzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
const gzipAsync = promisify(gzip), gunzipAsync = promisify(gunzip);
const fallbackCompression = new WeakMap();
import { getAuthFromRequest, handleCommonRoomRoutes } from '../../shared/routeHelper.js';
import { AVAILABLE_CATEGORIES } from '../../../public/games/sambung-kata/dictionary.js';
import { normalizeStreakConfig } from '../../../public/games/sambung-kata/engine.js';
import { WORD_CSV_COLUMNS, writeCsv } from '../../../public/games/sambung-kata/csv.js';
import { createSambungKataWorkbook } from './excelExport.js';

export async function handleSambungKataRoutes({
  sambungKataRoomManager: manager,
  sambungKataDictionaryDb: dictDbOption,
  sambungKataWordValidator: validatorOption,
  verifyAdminKey,
  ...context
}) {
  const dictDb = dictDbOption || manager?.dictionaryDb || null;
  const validator = validatorOption || manager?.wordValidator || null;
  const { pathname, method, url, req, res, sendJson, readJsonBody } = context;

  if (manager?.durableUnavailable && pathname.startsWith('/api/sambung-kata/')) {
    sendJson(res, 503, { error: 'Kamus Sambung Kata sedang dimuat atau koneksi database belum siap. Coba lagi sebentar.' });
    return true;
  }

  if (pathname === '/api/sambung-kata/dictionary/categories' && method === 'GET') {
    sendJson(res, 200, { categories: dictDb?.getAvailableCategories() || AVAILABLE_CATEGORIES });
    return true;
  }

  // 1. Snapshot kamus VERIFIED terkompresi (gzip + ETag) untuk Solo & Lokal
  if (pathname === '/api/sambung-kata/dictionary/snapshot' && method === 'GET') {
    if (!dictDb) {
      sendJson(res, 200, { version: 2, entries: [] });
      return true;
    }
    const cacheControl = 'public, max-age=300, stale-while-revalidate=600';
    let compressed = await dictDb.getCompressedSnapshot?.();
    if (!compressed) {
      const payload = dictDb.getSnapshotPayload();
      if (!fallbackCompression.has(payload)) fallbackCompression.set(payload, (async () => {
        const jsonBuf = Buffer.from(JSON.stringify(payload), 'utf8');
        const gzipBuffer = await gzipAsync(jsonBuf, { level: 6 });
        const etag = `"${createHash('sha256').update(gzipBuffer).digest('hex').slice(0, 24)}"`;
        return { gzipBuffer, etag, rawLength: jsonBuf.length };
      })().catch(error => { fallbackCompression.delete(payload); throw error; }));
      compressed = await fallbackCompression.get(payload);
    }
    const ifNoneMatch = String(req?.headers?.['if-none-match'] || '').trim();
    if (ifNoneMatch && ifNoneMatch === compressed.etag) {
      res.writeHead(304, {
        ...context.securityHeaders,
        ETag: compressed.etag,
        'Cache-Control': cacheControl,
        Vary: 'Accept-Encoding'
      });
      res.end();
      return true;
    }
    const acceptEncoding = String(req?.headers?.['accept-encoding'] || '');
    const supportsGzip = /\bgzip\b/i.test(acceptEncoding);
    const body = supportsGzip ? compressed.gzipBuffer : await gunzipAsync(compressed.gzipBuffer);
    const headers = {
      ...context.securityHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      ETag: compressed.etag,
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding'
    };
    if (supportsGzip) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(body);
    return true;
  }

  // 2. Smart Word Validation untuk Solo / Lokal 1 Layar
  if (pathname === '/api/sambung-kata/validate-word' && method === 'POST') {
    if (!validator) {
      sendJson(res, 503, { ok: false, temporary: true, code: 'VALIDATION_UNAVAILABLE', message: 'Layanan validasi tidak tersedia.' });
      return true;
    }
    const body = await readJsonBody(req);
    const result = await withDeadline(() => validator.validateCandidateWord(body?.word, {
      config: body?.config || null,
      actorId: body?.playerId || body?.playerName || 'solo-player',
      persistenceTimeoutMs: 1500
    }), 6000);
    const statusCode = result.ok ? 200 : (result.temporary ? 503 : 400);
    sendJson(res, statusCode, result);
    return true;
  }

  // 3. Statistik & Achievement Profil Pemain
  if (pathname === '/api/sambung-kata/stats' && method === 'GET') {
    if (!dictDb) {
      sendJson(res, 503, { error: 'Database statistik belum aktif.' });
      return true;
    }
    const playerKey = url.searchParams.get('playerKey') || 'pemain';
    sendJson(res, 200, { ok: true, stats: dictDb.getPlayerStats(playerKey) });
    return true;
  }

  if (pathname === '/api/sambung-kata/stats/record' && method === 'POST') {
    if (!dictDb) {
      sendJson(res, 503, { error: 'Database statistik belum aktif.' });
      return true;
    }
    const body = await readJsonBody(req);
    const stats = dictDb.recordMatchStats(
      body?.playerKey || body?.displayName || 'pemain',
      body?.displayName || 'Pemain 1',
      body?.summary || {}
    );
    await dictDb.durableFlush?.();
    sendJson(res, 200, { ok: true, stats });
    return true;
  }

  // 4. Admin Dictionary Management (RBAC via x-admin-key)
  if (pathname.startsWith('/api/sambung-kata/admin/')) {
    const auth = typeof verifyAdminKey === 'function'
      ? verifyAdminKey(req.headers['x-admin-key'])
      : { ok: false, status: 503, error: 'Autentikasi admin belum dikonfigurasi.' };
    if (!auth.ok) {
      sendJson(res, auth.status || 403, { error: auth.error || 'Akses admin ditolak.' });
      return true;
    }
    if (!dictDb) {
      sendJson(res, 503, { error: 'Database kamus tidak aktif.' });
      return true;
    }
    if (method === 'POST' && process.env.NODE_ENV === 'production' && !dictDb.durable) {
      sendJson(res, 503, { error: 'Penyimpanan permanen kamus belum terhubung. Impor kata ditangguhkan agar data tidak hilang.' });
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/stats' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        growth: dictDb.getGrowthStats(),
        auditLogs: dictDb.getAuditLogs(40),
        streakConfig: dictDb.getConfig('streakConfig', null),
        availableCategories: dictDb.getAvailableCategories()
      });
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/export' && method === 'GET') {
      const catalog = dictDb.getAvailableCategories();
      const labels = new Map(catalog.map((c) => [c.id, c.label]));
      const kind = url.searchParams.get('kind') || 'words';
      if (url.searchParams.get('format') === 'xlsx') {
        const xlsxDisabled = process.env.SAMBUNG_KATA_DISABLE_XLSX_EXPORT === 'true'
          || (process.env.NODE_ENV === 'production' && process.env.SAMBUNG_KATA_ALLOW_XLSX_EXPORT !== 'true');
        const totalWords = dictDb.getGrowthStats?.().totalWords ?? 0;
        if (xlsxDisabled || totalWords > 25_000) {
          sendJson(res, 503, {
            ok: false,
            code: 'XLSX_EXPORT_DISABLED',
            error: 'Ekspor Excel (.xlsx) dinonaktifkan untuk melindungi memori server pada katalog besar. Gunakan ekspor CSV.'
          });
          return true;
        }
        const workbook = await createSambungKataWorkbook(await (dictDb.exportWordsAsync || dictDb.exportWords)(), catalog);
        res.writeHead(200, { ...context.securityHeaders, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="sambung-kata-kamus.xlsx"', 'Cache-Control': 'no-store' });
        res.end(workbook);
        return true;
      }
      const csvOptions = { separator: ';', excel: true };
      const csvHeaders = { ...context.securityHeaders, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="sambung-kata-${['categories', 'template'].includes(kind) ? kind : 'words'}.csv"`, 'Cache-Control': 'no-store' };
      if (kind === 'categories') {
        res.writeHead(200, csvHeaders);
        res.end(writeCsv(['id', 'label', 'count'], catalog.map((c) => [c.id, c.label, c.count]), csvOptions));
        return true;
      }
      if (kind === 'template') {
        res.writeHead(200, csvHeaders);
        res.end(writeCsv(WORD_CSV_COLUMNS, [['ngulik', 'SLANG|TECH', 'id', '', 'Mempelajari secara mendalam', 'VERIFIED', 'Bahasa Gaul / Slang|Teknologi', 'admin-csv', true, false, false]], csvOptions));
        return true;
      }
      const allWords = await (dictDb.exportWordsAsync || dictDb.exportWords)();
      const mapRow = (w) => [w.word, w.categories.join('|'), w.language, w.region, w.meaning, w.status, w.categories.map((id) => labels.get(id) || id).join('|'), w.source, w.isSlang, w.isProperNoun, w.isOffensive];
      if (typeof res.write === 'function') {
        res.writeHead(200, csvHeaders);
        res.write(writeCsv(WORD_CSV_COLUMNS, [], csvOptions));
        const chunkSize = 500;
        for (let offset = 0; offset < allWords.length; offset += chunkSize) {
          const rows = allWords.slice(offset, offset + chunkSize).map(mapRow);
          // Write data rows without repeating BOM/header prefix (header already ends with \r\n)
          const bodyCsv = writeCsv(['_'], rows, { separator: ';', excel: false }).replace(/^\uFEFF_\r\n/, '');
          if (bodyCsv) res.write(bodyCsv);
          if (offset + chunkSize < allWords.length) await yieldTurn();
        }
        res.end();
        return true;
      }
      const csv = writeCsv(WORD_CSV_COLUMNS, allWords.map(mapRow), csvOptions);
      res.writeHead(200, csvHeaders);
      res.end(csv);
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/words' && method === 'GET') {
      const result = await (dictDb.searchWordsAsync || dictDb.searchWords)({
        q: url.searchParams.get('q') || '',
        status: url.searchParams.get('status') || '',
        category: url.searchParams.get('category') || '',
        language: url.searchParams.get('language') || '',
        firstLetter: url.searchParams.get('firstLetter') || '',
        limit: Number(url.searchParams.get('limit') || 40),
        offset: Number(url.searchParams.get('offset') || 0)
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/words' && method === 'POST') {
      const body = await readJsonBody(req);
      const resAdd = dictDb.addWordAdmin(body || {}, 'admin');
      if (!resAdd.ok) {
        sendJson(res, 400, { ok: false, error: resAdd.error });
        return true;
      }
      await dictDb.durableFlush?.();
      sendJson(res, 201, resAdd);
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/words/update' && method === 'POST') {
      const body = await readJsonBody(req);
      const target = body?.id || body?.normalizedWord;
      if (!target) {
        sendJson(res, 400, { ok: false, error: 'ID atau kata target wajib diisi.' });
        return true;
      }
      const resUpdate = dictDb.updateWordAdmin(target, body?.patch || body, 'admin');
      if (!resUpdate.ok) {
        sendJson(res, 404, { ok: false, error: resUpdate.error });
        return true;
      }
      await dictDb.durableFlush?.();
      sendJson(res, 200, resUpdate);
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/words/revalidate' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!validator || !body?.word) {
        sendJson(res, 400, { ok: false, error: 'Kata target wajib diisi.' });
        return true;
      }
      const result = await validator.revalidateWord(String(body.word), 'admin');
      await dictDb.durableFlush?.();
      sendJson(res, result.temporary ? 503 : 200, { ok: result.ok, result });
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/words/bulk-moderate' && method === 'POST') {
      const body = await readJsonBody(req);
      const ids = body?.pendingOnly === true && body?.status === 'VERIFIED'
        ? (await (dictDb.searchWordsAsync || dictDb.searchWords)({ status: 'PENDING', limit: 1000 })).items.map((word) => word.id)
        : Array.isArray(body?.ids) ? body.ids : [];
      if (ids.length > 1000) {
        sendJson(res, 400, { ok: false, error: 'Maksimal 1000 kata per verifikasi.' });
        return true;
      }
      const resBulk = dictDb.bulkModerate(ids, body?.status, 'admin');
      if (!resBulk.ok) {
        sendJson(res, 400, { ok: false, error: resBulk.error });
        return true;
      }
      await dictDb.durableFlush?.();
      sendJson(res, 200, resBulk);
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/words/bulk-import' && method === 'POST') {
      const body = await readJsonBody(req);
      const entries = Array.isArray(body?.entries) ? body.entries : [];
      if (!entries.length) {
        sendJson(res, 400, { ok: false, error: 'Daftar entri kosong.' });
        return true;
      }
      if (entries.length > 1000) {
        sendJson(res, 400, { ok: false, error: 'Maksimal 1000 entri per permintaan impor.' });
        return true;
      }
      const categories = Array.isArray(body?.categories) ? body.categories : [];
      if (categories.length > 1000 || categories.some((c) => !c || !/^[A-Z][A-Z0-9_]{0,47}$/.test(c.id))) {
        sendJson(res, 400, { ok: false, error: 'ID kategori tidak valid. Gunakan huruf kapital, angka, dan garis bawah.' });
        return true;
      }
      const resImport = dictDb.batchImportEntries(
        entries,
        {
          datasetId: body?.datasetId || `admin_import_${Date.now()}`,
          name: body?.name || 'Admin Bulk Import',
          source: body?.source || 'admin-bulk-import',
          license: body?.license || 'Admin Verified',
          version: '1.0.0'
        },
        'admin'
      );
      if (categories.length) dictDb.registerCategories(categories);
      await dictDb.durableFlush?.();
      sendJson(res, 200, { ok: true, ...resImport });
      return true;
    }

    if (pathname === '/api/sambung-kata/admin/config' && method === 'POST') {
      const body = await readJsonBody(req);
      const out = {};
      if (body?.streakConfig) {
        out.streakConfig = dictDb.setConfig(
          'streakConfig',
          normalizeStreakConfig(body.streakConfig),
          'admin'
        );
      }
      if (Array.isArray(body?.availableCategories)) {
        out.availableCategories = dictDb.setConfig(
          'availableCategories',
          body.availableCategories,
          'admin'
        );
      }
      await dictDb.durableFlush?.();
      sendJson(res, 200, { ok: true, config: out });
      return true;
    }

    sendJson(res, 404, { error: 'Endpoint admin kamus tidak ditemukan.' });
    return true;
  }

  // 5. Room routes standar + submitWord (async + idempotency key)
  const typingMatch = pathname.match(/^\/api\/sambung-kata\/rooms\/([A-Za-z0-9]+)\/typing$/);
  if (typingMatch && method === 'POST') {
    const body = await readJsonBody(req);
    sendJson(res, 200, manager.setTyping({ code: typingMatch[1], ...getAuthFromRequest(req, body), word: body?.word, roundNumber: body?.roundNumber }));
    return true;
  }
  const common = await handleCommonRoomRoutes({
    ...context,
    prefix: '/api/sambung-kata/rooms',
    gameName: 'Sambung Kata',
    manager
  });
  if (common.handled) return true;
  if (!common.code || common.action !== 'word' || method !== 'POST') return false;

  const body = await readJsonBody(req);
  const auth = getAuthFromRequest(req, body);
  const room = await manager.submitWord({
    code: common.code,
    playerId: auth.playerId,
    playerToken: auth.playerToken,
    word: body?.word,
    actionId: body?.actionId
  });
  sendJson(res, 200, { room });
  return true;
}

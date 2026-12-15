import { BoardRoomError } from './roomBase.js';
import { createSseWriter } from './sseWriter.js';

export function getAuthFromRequest(req, body = {}) {
  const headerToken = req.headers['x-player-token'];
  const playerToken =
    typeof headerToken === 'string' && headerToken.trim()
      ? headerToken.trim()
      : typeof body.playerToken === 'string'
        ? body.playerToken.trim()
        : '';
  const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
  return { playerId, playerToken };
}

export async function handleCommonRoomRoutes({
  prefix,
  gameName,
  manager,
  otherManagers = [],
  req,
  res,
  url,
  pathname,
  method,
  sseConnections,
  maxSseConnections = 500,
  acquireSseSlot = null,
  securityHeaders = {},
  sendJson,
  readJsonBody
}) {
  if (method === 'GET' && pathname === prefix) {
    sendJson(res, 200, { rooms: manager.listRooms() });
    return { handled: true };
  }

  if (method === 'POST' && pathname === prefix) {
    const body = await readJsonBody(req);
    const result = manager.createRoom(body);
    sendJson(res, 201, result);
    return { handled: true };
  }

  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = pathname.match(new RegExp(`^${escaped}\\/([A-Za-z0-9]+)(?:\\/([a-z-]+))?$`));
  if (!match) {
    return { handled: false };
  }

  const code = match[1];
  const action = match[2] || '';

  if (method === 'GET' && action === 'events') {
    if (url.searchParams.has('token') || url.searchParams.has('playerToken')) {
      sendJson(res, 401, { error: 'Gunakan tiket SSE sekali pakai, bukan playerToken di URL.' });
      return { handled: true };
    }
    const sseSlot = acquireSseSlot
      ? acquireSseSlot()
      : sseConnections.size >= maxSseConnections
        ? { ok: false, status: 503, error: 'Koneksi live server sedang penuh. Coba lagi sebentar.' }
        : { ok: true, release: () => {} };
    if (!sseSlot.ok) {
      sendJson(res, sseSlot.status, { error: sseSlot.error });
      return { handled: true };
    }

    const ticket = url.searchParams.get('ticket') || '';
    req.setTimeout?.(0);
    res.setTimeout?.(0);

    res.writeHead(200, {
      ...securityHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });

    let slow = false, cleanup = () => {};
    const writeFrame = createSseWriter(res, () => { slow = true; cleanup(); });
    const writeSse = (eventName, payload) => writeFrame(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);

    const listener = (eventName, payload) => {
      writeSse(eventName, payload);
      if (eventName === 'kicked' && !res.writableEnded) {
        res.end();
      }
    };

    let sub;
    try {
      sub = manager.subscribeWithTicket(code, ticket, listener);
    } catch (err) {
      sseSlot.release();
      const status = err?.statusCode || 401;
      writeSse('error', { message: err.message, status });
      res.end();
      return { handled: true };
    }

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        writeFrame(': ping\n\n');
      }
    }, 20_000);

    const connRecord = { res, heartbeat, closeHandler: null };
    let cleaned = false;
    const closeHandler = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      sseConnections.delete(connRecord);
      sseSlot.release();
      manager.unsubscribe(code, sub.record);
    };
    connRecord.closeHandler = closeHandler;
    cleanup = closeHandler;
    sseConnections.add(connRecord);
    req.on('close', closeHandler);
    if (slow) closeHandler();
    else writeSse('state', sub.snapshot);
    return { handled: true };
  }

  if (method === 'GET' && action === 'info') {
    try {
      const info = manager.getRoomPublicInfo(code);
      sendJson(res, 200, { info });
      return { handled: true };
    } catch (err) {
      if (err?.statusCode === 404) {
        for (const other of otherManagers) {
          if (!other) continue;
          try {
            const info = other.getRoomPublicInfo(code);
            sendJson(res, 200, { info });
            return { handled: true };
          } catch {
            // Try next manager
          }
        }
      }
      throw err;
    }
  }

  if (method === 'POST' && action === 'sse-ticket') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const ticketResult = manager.issueSseTicket({ code, playerId, playerToken });
    sendJson(res, 200, ticketResult);
    return { handled: true };
  }

  if (method === 'POST' && action === 'join') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    try {
      const result = manager.joinRoom({
        code,
        guestName: body.guestName,
        playerId,
        playerToken,
        expectedGameId: body.expectedGameId,
        viaDirectory: Boolean(body.viaDirectory)
      });
      sendJson(res, 200, result);
    } catch (err) {
      if (err?.statusCode === 404) {
        for (const other of otherManagers) {
          if (!other) continue;
          try {
            const otherInfo = other.getRoomPublicInfo(code);
            if (otherInfo) {
              throw new BoardRoomError(
                `Kode room ${otherInfo.code} adalah milik permainan ${otherInfo.gameName}, bukan ${gameName}.`,
                400,
                'WRONG_GAME'
              );
            }
          } catch (inner) {
            if (inner instanceof BoardRoomError && inner.code === 'WRONG_GAME') throw inner;
          }
        }
      }
      throw err;
    }
    return { handled: true };
  }

  if (method === 'POST' && action === 'config') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.updateConfig({ code, playerId, playerToken, ...body });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'request-join') {
    const body = await readJsonBody(req);
    const result = manager.requestJoin({
      code,
      guestName: body.guestName,
      expectedGameId: body.expectedGameId
    });
    sendJson(res, 201, result);
    return { handled: true };
  }

  if (method === 'POST' && action === 'request-status') {
    const body = await readJsonBody(req);
    const result = manager.getJoinRequestStatus({
      code,
      requestId: body.requestId,
      requestToken: body.requestToken
    });
    sendJson(res, 200, result);
    return { handled: true };
  }

  if (method === 'POST' && action === 'cancel-request') {
    const body = await readJsonBody(req);
    const result = manager.cancelJoinRequest({
      code,
      requestId: body.requestId,
      requestToken: body.requestToken
    });
    sendJson(res, 200, result);
    return { handled: true };
  }

  if (method === 'POST' && action === 'respond-request') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.respondJoinRequest({
      code,
      playerId,
      playerToken,
      requestId: body.requestId,
      accept: Boolean(body.accept)
    });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'ready') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.setReady({ code, playerId, playerToken, ready: body.ready });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'kick') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = manager.kickPlayer({
      code,
      playerId,
      playerToken,
      targetPlayerId: body.targetPlayerId
    });
    sendJson(res, 200, result);
    return { handled: true };
  }

  if (method === 'POST' && action === 'start') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.startGame({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'rematch') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.rematch({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'return-to-lobby') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.returnToLobby({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'chat') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = manager.sendChat({ code, playerId, playerToken, message: body.message });
    sendJson(res, 200, result);
    return { handled: true };
  }

  if (method === 'POST' && action === 'emote') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    sendJson(res, 200, manager.sendEmote({ code, playerId, playerToken, emoteId: body.emoteId }));
    return { handled: true };
  }

  if (method === 'POST' && action === 'voice') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = manager.sendVoiceSignal({
      code,
      playerId,
      playerToken,
      kind: body.kind,
      toPeer: body.toPeer,
      data: body.data
    });
    sendJson(res, 200, result);
    return { handled: true };
  }

  if (method === 'POST' && action === 'surrender') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = manager.surrender({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  if (method === 'POST' && action === 'leave') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = manager.leaveRoom({ code, playerId, playerToken });
    sendJson(res, 200, result);
    return { handled: true };
  }

  if (method === 'GET' && action === '') {
    const playerId = url.searchParams.get('playerId') || '';
    const { playerToken } = getAuthFromRequest(req, {});
    const room = manager.getRoomState({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return { handled: true };
  }

  return { handled: false, code, action };
}

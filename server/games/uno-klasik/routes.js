import { UnoRoomError } from './roomManager.js';

function getAuthFromRequest(req, body = {}) {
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

export async function handleUnoRoutes({
  req,
  res,
  url,
  pathname,
  method,
  unoRoomManager,
  mejaMemoriRoomManager = null,
  sseConnections,
  maxSseConnections = 500,
  acquireSseSlot = null,
  securityHeaders = {},
  sendJson,
  readJsonBody
}) {
  if (method === 'GET' && pathname === '/api/uno/rooms') {
    const rooms = unoRoomManager.listRooms();
    sendJson(res, 200, { rooms });
    return true;
  }

  if (method === 'POST' && pathname === '/api/uno/rooms') {
    const body = await readJsonBody(req);
    const result = unoRoomManager.createRoom({
      hostName: body.hostName,
      maxPlayers: body.maxPlayers,
      variant: body.variant,
      deckType: body.deckType,
      gameMode: body.gameMode,
      wildDraw4Rule: body.wildDraw4Rule,
      allowStacking: body.allowStacking,
      initialHandSize: body.initialHandSize,
      finishMode: body.finishMode,
      turnSeconds: body.turnSeconds,
      mercyLimit: body.mercyLimit,
      enable07Rules: body.enable07Rules,
      enableJumpIn: body.enableJumpIn,
      manualSevenSwap: body.manualSevenSwap,
      plusCardScale: body.plusCardScale,
      pointTarget: body.pointTarget,
      drawMode: body.drawMode,
      stackingRule: body.stackingRule,
      openingCardRule: body.openingCardRule,
      unoPenalty: body.unoPenalty,
      maxStackPenalty: body.maxStackPenalty,
      fillWithBots: body.fillWithBots,
      visibility: body.visibility
    });
    sendJson(res, 201, result);
    return true;
  }

  const roomMatch = pathname.match(/^\/api\/uno\/rooms\/([A-Za-z0-9]+)(?:\/([a-z-]+))?$/);
  if (!roomMatch) {
    return false;
  }

  const code = roomMatch[1];
  const action = roomMatch[2] || '';

  if (method === 'GET' && action === 'events') {
    // Security rule: never accept long-lived playerToken in URL query string
    if (url.searchParams.has('token') || url.searchParams.has('playerToken')) {
      sendJson(res, 401, { error: 'Gunakan tiket SSE sekali pakai, bukan playerToken di URL.' });
      return true;
    }

    const sseSlot = acquireSseSlot
      ? acquireSseSlot()
      : sseConnections.size >= maxSseConnections
        ? { ok: false, status: 503, error: 'Koneksi live server sedang penuh. Coba lagi sebentar.' }
        : { ok: true, release: () => {} };
    if (!sseSlot.ok) {
      sendJson(res, sseSlot.status, { error: sseSlot.error });
      return true;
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

    let subscription;
    try {
      subscription = unoRoomManager.subscribeWithTicket(code, ticket, listener);
    } catch (err) {
      sseSlot.release();
      const status = err instanceof UnoRoomError ? err.statusCode : 401;
      writeSse('error', { message: err.message, status });
      res.end();
      return true;
    }

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        writeFrame(': ping\n\n');
      }
    }, 20000);

    const connRecord = { res, heartbeat, closeHandler: null };
    let cleaned = false;
    const closeHandler = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      sseConnections.delete(connRecord);
      sseSlot.release();
      unoRoomManager.unsubscribe(code, listener);
    };
    connRecord.closeHandler = closeHandler;
    cleanup = closeHandler;
    sseConnections.add(connRecord);

    req.on('close', closeHandler);
    if (slow) closeHandler();
    else writeSse('state', subscription.snapshot);
    return true;
  }

  if (method === 'GET' && action === 'info') {
    try {
      const info = unoRoomManager.getRoomPublicInfo(code);
      sendJson(res, 200, { info });
    } catch (err) {
      if (mejaMemoriRoomManager && err?.statusCode === 404) {
        const memInfo = mejaMemoriRoomManager.getRoomPublicInfo(code);
        sendJson(res, 200, { info: memInfo });
        return true;
      }
      throw err;
    }
    return true;
  }

  if (method === 'POST' && action === 'sse-ticket') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const ticketResult = unoRoomManager.issueSseTicket({ code, playerId, playerToken });
    sendJson(res, 200, ticketResult);
    return true;
  }

  if (method === 'POST' && action === 'join') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    try {
      const result = unoRoomManager.joinRoom({
        code,
        guestName: body.guestName,
        playerId,
        playerToken,
        expectedGameId: body.expectedGameId,
        viaDirectory: Boolean(body.viaDirectory)
      });
      sendJson(res, 200, result);
    } catch (err) {
      if (mejaMemoriRoomManager && err?.statusCode === 404) {
        let otherInfo = null;
        try {
          otherInfo = mejaMemoriRoomManager.getRoomPublicInfo(code);
        } catch {
          otherInfo = null;
        }
        if (otherInfo) {
          throw new UnoRoomError(
            `Kode room ${otherInfo.code} adalah milik permainan ${otherInfo.gameName}, bukan UNO Klasik.`,
            400
          );
        }
      }
      throw err;
    }
    return true;
  }

  if (method === 'POST' && action === 'config') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.updateConfig({
      code,
      playerId,
      playerToken,
      maxPlayers: body.maxPlayers,
      variant: body.variant,
      deckType: body.deckType,
      gameMode: body.gameMode,
      wildDraw4Rule: body.wildDraw4Rule,
      allowStacking: body.allowStacking,
      initialHandSize: body.initialHandSize,
      finishMode: body.finishMode,
      turnSeconds: body.turnSeconds,
      mercyLimit: body.mercyLimit,
      enable07Rules: body.enable07Rules,
      enableJumpIn: body.enableJumpIn,
      manualSevenSwap: body.manualSevenSwap,
      plusCardScale: body.plusCardScale,
      pointTarget: body.pointTarget,
      drawMode: body.drawMode,
      stackingRule: body.stackingRule,
      openingCardRule: body.openingCardRule,
      unoPenalty: body.unoPenalty,
      maxStackPenalty: body.maxStackPenalty,
      fillWithBots: body.fillWithBots,
      visibility: body.visibility
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'request-join') {
    const body = await readJsonBody(req);
    const result = unoRoomManager.requestJoin({
      code,
      guestName: body.guestName,
      expectedGameId: body.expectedGameId
    });
    sendJson(res, 201, result);
    return true;
  }

  if (method === 'POST' && action === 'request-status') {
    const body = await readJsonBody(req);
    const result = unoRoomManager.getJoinRequestStatus({
      code,
      requestId: body.requestId,
      requestToken: body.requestToken
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'cancel-request') {
    const body = await readJsonBody(req);
    const result = unoRoomManager.cancelJoinRequest({
      code,
      requestId: body.requestId,
      requestToken: body.requestToken
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'respond-request') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.respondJoinRequest({
      code,
      playerId,
      playerToken,
      requestId: body.requestId,
      accept: Boolean(body.accept)
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'ready') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.setReady({
      code,
      playerId,
      playerToken,
      ready: body.ready
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'kick') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = unoRoomManager.kickPlayer({
      code,
      playerId,
      playerToken,
      targetPlayerId: body.targetPlayerId
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'start') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.startGame({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'play') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.play({
      code,
      playerId,
      playerToken,
      cardId: body.cardId,
      swapTargetId: body.swapTargetId,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'color') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.chooseColor({
      code,
      playerId,
      playerToken,
      color: body.color,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'draw') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.draw({
      code,
      playerId,
      playerToken,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'drawn-action') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.resolveDrawn({
      code,
      playerId,
      playerToken,
      decision: body.decision,
      swapTargetId: body.swapTargetId,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'challenge') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.respondChallenge({
      code,
      playerId,
      playerToken,
      action: body.action,
      cardId: body.cardId,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'uno') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.callUno({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'catch') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.catchUno({
      code,
      playerId,
      playerToken,
      targetId: body.targetId
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'next-round') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.nextRound({
      code,
      playerId,
      playerToken,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'rematch') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.rematch({
      code,
      playerId,
      playerToken,
      expectedVersion: body.expectedVersion
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'return-to-lobby') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.returnToLobby({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'emote') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = unoRoomManager.sendEmote({
      code,
      playerId,
      playerToken,
      emoteId: body.emoteId
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'chat') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = unoRoomManager.sendChat({
      code,
      playerId,
      playerToken,
      message: body.message
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'voice') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = unoRoomManager.sendVoiceSignal({
      code,
      playerId,
      playerToken,
      kind: body.kind,
      toPeer: body.toPeer,
      data: body.data
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'surrender') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = unoRoomManager.surrender({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'leave') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const result = unoRoomManager.leaveRoom({ code, playerId, playerToken });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'GET' && action === '') {
    const playerId = url.searchParams.get('playerId') || '';
    const { playerToken } = getAuthFromRequest(req, {});
    const room = unoRoomManager.getRoomState({ code, playerId, playerToken });
    sendJson(res, 200, { room });
    return true;
  }

  return false;
}
import { createSseWriter } from '../../shared/sseWriter.js';

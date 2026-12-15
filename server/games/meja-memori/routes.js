import { RoomError } from './roomManager.js';

export async function handleMejaMemoriRoutes({
  req,
  res,
  url,
  pathname,
  method,
  roomManager,
  unoRoomManager = null,
  sseConnections,
  maxSseConnections = 500,
  acquireSseSlot = null,
  securityHeaders = {},
  sendJson,
  readJsonBody
}) {
  if (method === 'GET' && pathname === '/api/rooms') {
    const rooms = roomManager.listRooms();
    sendJson(res, 200, { rooms });
    return true;
  }

  if (method === 'POST' && pathname === '/api/rooms') {
    const body = await readJsonBody(req);
    const result = roomManager.createRoom({
      hostName: body.hostName,
      cardCount: body.cardCount,
      peekSeconds: body.peekSeconds,
      turnSeconds: body.turnSeconds,
      maxPlayers: body.maxPlayers,
      skillsEnabled: body.skillsEnabled,
      visibility: body.visibility
    });
    sendJson(res, 201, result);
    return true;
  }

  const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/([a-z-]+))?$/);
  if (!roomMatch) {
    return false;
  }

  const code = roomMatch[1];
  const action = roomMatch[2] || '';
  const playerToken = req.headers['x-player-token'];
  const readPlayerBody = async () => {
    const body = await readJsonBody(req);
    roomManager.requirePlayerToken(code, body.playerId, playerToken);
    return body;
  };

  if (method === 'POST' && action === 'sse-ticket') {
    const body = await readJsonBody(req);
    sendJson(res, 201, roomManager.createSseTicket(code, body.playerId, playerToken));
    return true;
  }

  if (method === 'GET' && action === 'events') {
    const playerId = roomManager.consumeSseTicket(code, url.searchParams.get('ticket'));
    const sseSlot = acquireSseSlot
      ? acquireSseSlot()
      : sseConnections.size >= maxSseConnections
        ? { ok: false, status: 503, error: 'Koneksi live server sedang penuh. Coba lagi sebentar.' }
        : { ok: true, release: () => {} };
    if (!sseSlot.ok) {
      sendJson(res, sseSlot.status, { error: sseSlot.error });
      return true;
    }

    let subscription;

    req.setTimeout?.(0);
    res.setTimeout?.(0);

    res.writeHead(200, {
      ...securityHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });

    let slow = false, cleanup = () => {};
    const writeFrame = createSseWriter(res, () => { slow = true; cleanup(); });
    const writeSse = (eventName, payload) => writeFrame(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);

    const listener = (eventName, payload) => {
      writeSse(eventName, payload);
    };

    try {
      subscription = roomManager.subscribe(code, playerId, listener);
    } catch (err) {
      sseSlot.release();
      const status = err instanceof RoomError ? err.statusCode : 400;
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
      roomManager.unsubscribe(code, playerId, listener);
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
      const info = roomManager.getRoomPublicInfo(code);
      sendJson(res, 200, { info });
    } catch (err) {
      if (unoRoomManager && err?.statusCode === 404) {
        const unoInfo = unoRoomManager.getRoomPublicInfo(code);
        sendJson(res, 200, { info: unoInfo });
        return true;
      }
      throw err;
    }
    return true;
  }

  if (method === 'POST' && action === 'join') {
    const body = await readJsonBody(req);
    try {
      const result = roomManager.joinRoom({
        code,
        guestName: body.guestName,
        playerId: body.playerId,
        playerToken,
        expectedGameId: body.expectedGameId,
        viaDirectory: Boolean(body.viaDirectory)
      });
      sendJson(res, 200, result);
    } catch (err) {
      if (unoRoomManager && err?.statusCode === 404) {
        let otherInfo = null;
        try {
          otherInfo = unoRoomManager.getRoomPublicInfo(code);
        } catch {
          otherInfo = null;
        }
        if (otherInfo) {
          throw new RoomError(
            `Kode room ${otherInfo.code} adalah milik permainan ${otherInfo.gameName}, bukan Meja Memori.`,
            400
          );
        }
      }
      throw err;
    }
    return true;
  }

  if (method === 'POST' && action === 'config') {
    const body = await readPlayerBody();
    const room = roomManager.updateConfig({
      code,
      playerId: body.playerId,
      cardCount: body.cardCount,
      peekSeconds: body.peekSeconds,
      turnSeconds: body.turnSeconds,
      maxPlayers: body.maxPlayers,
      skillsEnabled: body.skillsEnabled,
      visibility: body.visibility
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'request-join') {
    const body = await readJsonBody(req);
    const result = roomManager.requestJoin({
      code,
      guestName: body.guestName,
      expectedGameId: body.expectedGameId
    });
    sendJson(res, 201, result);
    return true;
  }

  if (method === 'POST' && action === 'request-status') {
    const body = await readJsonBody(req);
    const result = roomManager.getJoinRequestStatus({
      code,
      requestId: body.requestId,
      requestToken: body.requestToken
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'cancel-request') {
    const body = await readJsonBody(req);
    const result = roomManager.cancelJoinRequest({
      code,
      requestId: body.requestId,
      requestToken: body.requestToken
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'respond-request') {
    const body = await readPlayerBody();
    const room = roomManager.respondJoinRequest({
      code,
      playerId: body.playerId,
      requestId: body.requestId,
      accept: Boolean(body.accept)
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'ready') {
    const body = await readPlayerBody();
    const room = roomManager.setRematchReady({
      code,
      playerId: body.playerId,
      ready: body.ready !== undefined ? body.ready : true
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'start') {
    const body = await readPlayerBody();
    const room = roomManager.startGame({
      code,
      playerId: body.playerId,
      cardCount: body.cardCount,
      peekSeconds: body.peekSeconds,
      turnSeconds: body.turnSeconds,
      skillsEnabled: body.skillsEnabled
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'flip') {
    const body = await readPlayerBody();
    const room = roomManager.flipCard({
      code,
      playerId: body.playerId,
      cardIndex: body.cardIndex
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'skill') {
    const body = await readPlayerBody();
    const room = roomManager.useSkill({
      code,
      playerId: body.playerId,
      skillId: body.skillId
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'surrender') {
    const body = await readPlayerBody();
    const room = roomManager.surrender({
      code,
      playerId: body.playerId
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'return-to-lobby') {
    const body = await readPlayerBody();
    const room = roomManager.returnToLobby({
      code,
      playerId: body.playerId
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && action === 'leave') {
    const body = await readPlayerBody();
    const result = roomManager.leaveRoom({
      code,
      playerId: body.playerId
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'chat') {
    const body = await readPlayerBody();
    const result = roomManager.sendChat({
      code,
      playerId: body.playerId,
      message: body.message
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'POST' && action === 'emote') {
    const body = await readPlayerBody();
    sendJson(res, 200, roomManager.sendEmote({ code, playerId: body.playerId, emoteId: body.emoteId }));
    return true;
  }

  if (method === 'POST' && action === 'voice') {
    const body = await readPlayerBody();
    const result = roomManager.sendVoiceSignal({
      code,
      playerId: body.playerId,
      kind: body.kind,
      toPeer: body.toPeer,
      data: body.data
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === 'GET' && action === '') {
    const playerId = url.searchParams.get('playerId') || '';
    roomManager.requirePlayerToken(code, playerId, playerToken);
    const room = roomManager.getRoomState({ code, playerId });
    sendJson(res, 200, { room });
    return true;
  }

  return false;
}
import { createSseWriter } from '../../shared/sseWriter.js';

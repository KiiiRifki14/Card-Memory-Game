import { getAuthFromRequest, handleCommonRoomRoutes } from '../../shared/routeHelper.js';

export async function handleLudoRoutes({
  req,
  res,
  url,
  pathname,
  method,
  ludoRoomManager,
  otherManagers = [],
  sseConnections,
  maxSseConnections = 500,
  acquireSseSlot = null,
  securityHeaders = {},
  sendJson,
  readJsonBody
}) {
  const common = await handleCommonRoomRoutes({
    prefix: '/api/ludo/rooms',
    gameName: 'Ludo Kayu',
    manager: ludoRoomManager,
    otherManagers,
    req,
    res,
    url,
    pathname,
    method,
    sseConnections,
    maxSseConnections,
    acquireSseSlot,
    securityHeaders,
    sendJson,
    readJsonBody
  });

  if (common.handled) return true;
  if (!common.code) return false;

  if (method === 'POST' && common.action === 'roll') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = ludoRoomManager.rollDice({
      code: common.code,
      playerId,
      playerToken,
      expectedRevision: body.expectedRevision,
      actionId: body.actionId
    });
    sendJson(res, 200, { room });
    return true;
  }

  if (method === 'POST' && common.action === 'move') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = ludoRoomManager.moveToken({
      code: common.code,
      playerId,
      playerToken,
      tokenId: body.tokenId,
      expectedRevision: body.expectedRevision,
      actionId: body.actionId
    });
    sendJson(res, 200, { room });
    return true;
  }

  return false;
}

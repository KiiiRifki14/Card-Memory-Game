import { getAuthFromRequest, handleCommonRoomRoutes } from '../../shared/routeHelper.js';

export async function handleUlarTanggaRoutes({
  req,
  res,
  url,
  pathname,
  method,
  ularTanggaRoomManager,
  otherManagers = [],
  sseConnections,
  maxSseConnections = 500,
  acquireSseSlot = null,
  securityHeaders = {},
  sendJson,
  readJsonBody
}) {
  const common = await handleCommonRoomRoutes({
    prefix: '/api/ular-tangga/rooms',
    gameName: 'Ular Tangga Klasik',
    manager: ularTanggaRoomManager,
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
    const room = ularTanggaRoomManager.rollDice({
      code: common.code,
      playerId,
      playerToken,
      expectedRevision: body.expectedRevision,
      actionId: body.actionId
    });
    sendJson(res, 200, { room });
    return true;
  }

  return false;
}

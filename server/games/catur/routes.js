import { getAuthFromRequest, handleCommonRoomRoutes } from '../../shared/routeHelper.js';

export async function handleCaturRoutes({
  req,
  res,
  url,
  pathname,
  method,
  caturRoomManager,
  otherManagers = [],
  sseConnections,
  maxSseConnections = 500,
  acquireSseSlot = null,
  securityHeaders = {},
  sendJson,
  readJsonBody
}) {
  const common = await handleCommonRoomRoutes({
    prefix: '/api/catur/rooms',
    gameName: 'Catur Kayu',
    manager: caturRoomManager,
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

  if (method === 'POST' && common.action === 'action') {
    const body = await readJsonBody(req);
    const { playerId, playerToken } = getAuthFromRequest(req, body);
    const room = caturRoomManager.performAction({
      code: common.code,
      playerId,
      playerToken,
      action: body
    });
    sendJson(res, 200, { room });
    return true;
  }

  return false;
}

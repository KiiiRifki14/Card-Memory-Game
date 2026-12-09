import { getAuthFromRequest, handleCommonRoomRoutes } from '../../shared/routeHelper.js';

export async function handleSequenceRoutes({ sequenceRoomManager: manager, ...context }) {
  const common = await handleCommonRoomRoutes({
    ...context,
    prefix: '/api/urut-kilat/rooms',
    gameName: 'Urut Kilat',
    manager
  });
  if (common.handled) return true;
  if (!common.code || common.action !== 'tile' || context.method !== 'POST') return false;

  const body = await context.readJsonBody(context.req);
  const auth = getAuthFromRequest(context.req, body);
  const room = manager.pressTile({ code: common.code, ...auth, tileIndex: body.tileIndex });
  context.sendJson(context.res, 200, { room });
  return true;
}

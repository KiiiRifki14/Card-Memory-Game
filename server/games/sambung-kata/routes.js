import { getAuthFromRequest, handleCommonRoomRoutes } from '../../shared/routeHelper.js';

export async function handleSambungKataRoutes({ sambungKataRoomManager: manager, ...context }) {
  const common = await handleCommonRoomRoutes({
    ...context,
    prefix: '/api/sambung-kata/rooms',
    gameName: 'Sambung Kata',
    manager
  });
  if (common.handled) return true;
  if (!common.code || common.action !== 'word' || context.method !== 'POST') return false;

  const body = await context.readJsonBody(context.req);
  const auth = getAuthFromRequest(context.req, body);
  const room = manager.submitWord({
    code: common.code,
    playerId: auth.playerId,
    playerToken: auth.playerToken,
    word: body?.word
  });
  context.sendJson(context.res, 200, { room });
  return true;
}

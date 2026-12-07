import { SNAKES_GAME_ID } from './domain.js?v=44';
import { BoardOnlineClientBase, makeActionId } from '../shared/boardOnlineBase.js?v=50';

export { SNAKES_GAME_ID };

export class SnakesOnlineClient extends BoardOnlineClientBase {
  constructor(callbacks = {}) {
    super({
      gameId: SNAKES_GAME_ID,
      apiPrefix: '/api/ular-tangga/rooms',
      storageKey: 'ular-tangga-online-session',
      ...callbacks
    });
  }

  async rollDice(expectedRevision) {
    const actionId = makeActionId('snakes_roll');
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'SnakesRollDice',
        { expectedRevision, actionId },
        'RoomState'
      );
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/roll`, {
      method: 'POST',
      body: { playerId: this.playerId, expectedRevision, actionId }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async rematch() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('SnakesRematch', undefined, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/rematch`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    this._applyRoom(res.room);
    return res.room;
  }
}

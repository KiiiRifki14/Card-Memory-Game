import { LUDO_GAME_ID } from './domain.js?v=37';
import { BoardOnlineClientBase, makeActionId } from '../shared/boardOnlineBase.js?v=54';

export { LUDO_GAME_ID };

export class LudoOnlineClient extends BoardOnlineClientBase {
  constructor(callbacks = {}) {
    super({
      gameId: LUDO_GAME_ID,
      apiPrefix: '/api/ludo/rooms',
      storageKey: 'ludo-kayu-online-session',
      ...callbacks
    });
  }

  async rollDice(expectedRevision) {
    const actionId = makeActionId('ludo_roll');
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'LudoRollDice',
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

  async moveToken(tokenId, expectedRevision) {
    const actionId = makeActionId('ludo_move');
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request(
        'LudoMoveToken',
        { tokenId, expectedRevision, actionId },
        'RoomState'
      );
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/move`, {
      method: 'POST',
      body: { playerId: this.playerId, tokenId, expectedRevision, actionId }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async rematch() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('LudoRematch', undefined, 'RoomState');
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

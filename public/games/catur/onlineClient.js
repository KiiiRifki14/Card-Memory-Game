import { CATUR_GAME_ID } from './domain.js?v=39';
import { BoardOnlineClientBase, makeActionId } from '../shared/boardOnlineBase.js?v=54';

export { CATUR_GAME_ID };

export class CaturOnlineClient extends BoardOnlineClientBase {
  constructor(callbacks = {}) {
    super({
      gameId: CATUR_GAME_ID,
      apiPrefix: '/api/catur/rooms',
      storageKey: 'catur-kayu-online-session',
      ...callbacks
    });
  }

  async sendChessAction(actionObj) {
    const action = {
      ...actionObj,
      actionId: actionObj.actionId || makeActionId('catur')
    };
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('ChessAction', { action }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/action`, {
      method: 'POST',
      body: { playerId: this.playerId, ...action }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async rematch() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('ChessRematch', undefined, 'RoomState');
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

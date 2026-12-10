import { SAMBUNG_KATA_GAME_ID } from './engine.js';
import { BoardOnlineClientBase } from '../shared/boardOnlineBase.js?v=54';

export { SAMBUNG_KATA_GAME_ID };

export class SambungKataOnlineClient extends BoardOnlineClientBase {
  constructor(callbacks = {}) {
    super({
      gameId: SAMBUNG_KATA_GAME_ID,
      apiPrefix: '/api/sambung-kata/rooms',
      storageKey: 'sambung-kata-online-session',
      ...callbacks
    });
  }

  async submitWord(word) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('SambungKataSubmitWord', { word }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/word`, {
      method: 'POST',
      body: { playerId: this.playerId, word }
    });
    this._applyRoom(res.room);
    return res.room;
  }

  async rematch() {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('SambungKataRematch', undefined, 'RoomState');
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

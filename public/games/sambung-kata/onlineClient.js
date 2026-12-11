import { SAMBUNG_KATA_GAME_ID } from './engine.js?v=5';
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
    this.onTyping = callbacks.onTyping;
    this._onTyping = (payload) => { if (payload?.code === this.code) this.onTyping?.(payload); };
  }

  _bindWsListeners() {
    super._bindWsListeners();
    this.ws.off('SambungKataTyping', this._onTyping);
    this.ws.on('SambungKataTyping', this._onTyping);
  }

  _unbindWsListeners() {
    this.ws?.off('SambungKataTyping', this._onTyping);
    super._unbindWsListeners();
  }

  async connectEvents() {
    await super.connectEvents();
    this.eventSource?.addEventListener('typing', (event) => {
      try { this._onTyping(JSON.parse(event.data)); } catch { /* Ignore malformed draft. */ }
    });
  }

  async sendTyping(word, roundNumber) {
    if (!this.code || !this.playerId) return;
    if (await this._useWs()) {
      this._bindWsListeners();
      this.ws.emit('SambungKataTyping', { word, roundNumber });
      return;
    }
    await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/typing`, { method: 'POST', body: { playerId: this.playerId, word, roundNumber } });
  }

  async joinRoom(options) {
    const code = String(options.code || '').trim().toUpperCase();
    const saved = this.loadSession();
    if (!options.playerId && saved?.code === code && saved.playerId && saved.playerToken) {
      try { return await super.joinRoom({ ...options, playerId: saved.playerId, playerToken: saved.playerToken }); }
      catch (err) {
        if (![401, 403].includes(err.statusCode || err.status)) throw err;
        this.clearSession();
      }
    }
    return super.joinRoom(options);
  }

  _nextActionId() {
    return `sk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async submitWord(word, actionId = this._nextActionId()) {
    if (await this._useWs()) {
      this._bindWsListeners();
      const { payload } = await this.ws.request('SambungKataSubmitWord', { word, actionId }, 'RoomState');
      return payload;
    }
    const res = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/word`, {
      method: 'POST',
      body: { playerId: this.playerId, word, actionId }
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

import { BoardOnlineClientBase } from '../shared/boardOnlineBase.js?v=54';

export const URUT_KILAT_GAME_ID = 'urut-kilat';

export class SequenceOnlineClient extends BoardOnlineClientBase {
  constructor(options = {}) {
    super({
      ...options,
      gameId: URUT_KILAT_GAME_ID,
      apiPrefix: '/api/urut-kilat/rooms',
      storageKey: 'urut-kilat-online-session'
    });
  }

  async pressTile(tileIndex) {
    if (await this._useWs()) {
      const { payload } = await this.ws.request('SeqPressTile', { tileIndex }, 'RoomState');
      return payload;
    }
    const { room } = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/tile`, {
      method: 'POST',
      body: { playerId: this.playerId, tileIndex }
    });
    this._applyRoom(room);
    return room;
  }

  async rematch() {
    if (await this._useWs()) return this.startGame();
    const { room } = await this._request(`${this.apiPrefix}/${encodeURIComponent(this.code)}/rematch`, {
      method: 'POST',
      body: { playerId: this.playerId }
    });
    this._applyRoom(room);
    return room;
  }

  getJoinRequestStatus(request) {
    return this.checkJoinRequest(request);
  }

  applyApprovedJoin({ room }) {
    if (!(this.ws?.isOpen())) this._applyRoom(room);
  }

  async connectEvents() {
    try {
      await super.connectEvents();
    } catch (err) {
      if (this.manualDisconnect || !this.code) return;
      if (err.statusCode === 401 || err.statusCode === 403 || err.statusCode === 404) {
        this.disconnect();
        this.clearSession();
        this.onError?.(err.message);
        return;
      }
      if (this.reconnectAttempts === 0) throw err;
      const delay = Math.min(8000, 900 * 2 ** this.reconnectAttempts++);
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.connectEvents().catch(() => {}), delay);
    }
  }

  _applyRoom(room) {
    if (room && this.code && room.code !== this.code) return;
    if (room && !this.code) return;
    if (room?.yourIndex >= 0) this.playerIndex = room.yourIndex;
    super._applyRoom(room);
  }
}

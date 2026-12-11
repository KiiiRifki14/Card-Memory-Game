import { MejaSocket, detectBackendTransport } from './wsClient.js';
import { applySharedUi } from './uiComponents.js?v=1';

export const ROOM_SOURCES = [
  ['meja-memori', 'Meja Memori', '/api/rooms'],
  ['uno-klasik', 'UNO Klasik / No Mercy', '/api/uno/rooms'],
  ['urut-kilat', 'Urut Kilat', '/api/urut-kilat/rooms'],
  ['catur', 'Catur Kayu', '/api/catur/rooms'],
  ['ludo-kayu', 'Ludo Kayu', '/api/ludo/rooms'],
  ['ular-tangga', 'Ular Tangga', '/api/ular-tangga/rooms'],
  ['sambung-kata', 'Sambung Kata', '/api/sambung-kata/rooms'],
  ['meja-properti', 'Meja Properti', null]
];

export function filterRooms(rooms, game = '', query = '') {
  const needle = query.trim().toLocaleLowerCase('id');
  return rooms.filter(room => (!game || room.gameId === game) &&
    `${room.code} ${room.hostName || ''} ${room.gameName}`.toLocaleLowerCase('id').includes(needle));
}

export async function loadRooms({ sources, transport, socket, fetcher = fetch }) {
  const rooms = [], failed = [];
  // ListRooms shares a response type, so requests on this socket must be serial.
  for (const [gameId, gameName, endpoint] of sources) {
    try {
      let result;
      if (transport === 'ws') result = (await socket.request('ListRooms', { game: gameId }, 'RoomList')).payload;
      else {
        const response = await fetcher(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('Daftar belum tersedia');
        result = await response.json();
      }
      if (!Array.isArray(result?.rooms)) throw new Error('Daftar tidak valid');
      rooms.push(...result.rooms.map(room => ({ ...room, gameId, gameName })));
    } catch { failed.push(gameName); }
  }
  return { rooms, failed };
}

export function mountServerBrowser({ root, isPropertyReady, joinRoom, onBack, onError }) {
  root.innerHTML = `<div class="desk-subbar global-server-heading"><button type="button" class="btn btn-wood-outline" data-back>‹ Kembali</button><div><span class="global-server-eyebrow">MEJA ONLINE</span><h1>Cari Server</h1><p>Temukan teman bermain di semua game Meja Main.</p></div></div>
    <div class="pane pane-linen global-server-pane"><div class="global-server-intro"><h2>Pilih meja bermain</h2><p>Langsung bergabung ke lobi. Room privat memerlukan persetujuan host.</p></div>
    <div class="global-server-filters"><label class="field">Nama Anda<input data-name maxlength="24" autocomplete="nickname" placeholder="Nama pemain"></label>
    <label class="field">Game<select data-game aria-label="Game"><option value="">Semua game</option></select></label>
    <label class="field">Cari room<input data-search type="search" placeholder="Kode room, host, atau game"></label>
    <button type="button" class="btn btn-forest" data-refresh>Segarkan</button></div>
    <div id="global-server-wait" class="request-wait-banner" hidden><span role="status"></span><button type="button" id="global-server-cancel" class="btn btn-linen-outline">Batalkan</button></div>
    <p data-status role="status" aria-live="polite"></p><div data-list class="server-browser-list"></div></div>`;
  const get = name => root.querySelector(`[data-${name}]`);
  const socket = new MejaSocket();
  applySharedUi(root);
  let rooms = [], timer, generation = 0, busy = false, lastRefresh = 0, failures = [];
  function render() {
    const visible = filterRooms(rooms, get('game').value, get('search').value);
    get('status').textContent = `${visible.length} room aktif.${failures.length ? ` Gagal memuat: ${failures.join(', ')}. Coba segarkan kembali.` : ''}`;
    get('list').replaceChildren();
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'server-list-state';
      empty.textContent = rooms.length ? 'Tidak ada room yang cocok dengan pencarian.' : 'Belum ada room aktif. Buat meja dari Pilihan Game atau segarkan kembali.';
      get('list').append(empty);
    }
    for (const room of visible) {
      const card = document.createElement('article'); card.className = 'server-room-card';
      const info = document.createElement('div'); info.className = 'server-room-main';
      const title = document.createElement('h2'); title.textContent = room.gameName;
      const details = document.createElement('p');
      details.textContent = `${room.code} · Host: ${room.hostName || 'Host'} · ${room.playerCount}/${room.maxPlayers} pemain`;
      const status = document.createElement('span'); status.className = 'srv-badge';
      status.textContent = `${room.visibility === 'private' ? 'Privat' : 'Publik'} · ${room.status === 'lobby' ? 'Di lobi' : room.status === 'finished' ? 'Selesai' : 'Sedang main'}`;
      const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-forest btn-compact';
      const full = room.playerCount >= room.maxPlayers;
      button.textContent = full ? 'Penuh' : room.visibility === 'private' || room.status !== 'lobby' ? 'Minta Masuk' : 'Masuk Lobi';
      button.disabled = full;
      button.addEventListener('click', async () => {
        const name = get('name').value.trim();
        if (name.length < 2) { get('name').focus(); onError('Isi nama Anda, minimal 2 karakter.'); return; }
        button.disabled = true;
        try { await joinRoom(room, name); } catch (error) { onError(error.message); }
        finally { button.disabled = full; }
      });
      info.append(title, details, status); card.append(info, button); get('list').append(card);
    }
  }
  async function refresh() {
    if (busy || root.hidden || document.hidden || Date.now() - lastRefresh < 30000) return;
    busy = true; lastRefresh = Date.now(); const current = generation;
    get('refresh').disabled = true; get('status').textContent = 'Mencari server aktif…';
    try {
      const transport = await detectBackendTransport();
      const sources = ROOM_SOURCES.filter(([id]) => id !== 'meja-properti' || (transport === 'ws' && isPropertyReady()));
      const selected = get('game').value;
      get('game').replaceChildren(new Option('Semua game', ''), ...sources.map(([id, name]) => new Option(name, id)));
      get('game').value = selected;
      get('game').dispatchEvent(new Event('change'));
      const result = await loadRooms({ sources, transport, socket });
      if (current !== generation) return;
      rooms = result.rooms; failures = result.failed; render();
    } finally { busy = false; get('refresh').disabled = false; }
  }
  get('back').addEventListener('click', onBack);
  get('game').addEventListener('change', render); get('search').addEventListener('input', render);
  get('refresh').addEventListener('click', refresh);
  return {
    start() { clearInterval(timer); refresh().catch(error => onError(error.message)); timer = setInterval(() => refresh().catch(() => {}), 30000); },
    stop() { generation++; clearInterval(timer); socket.disconnect(); }
  };
}

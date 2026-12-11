import { PropertyOnlineClient } from './online.js?v=3';
import { renderOnlineLobbyBanner } from '../shared/onlineLobbyBanner.js?v=1';
import { BOARD, SEAT_COLORS, money, PropertyBoard, drawMiniDicePair, cardDescription, tradeTitleDescription } from './board.js?v=4';

const text = (tag, content, className = '') => {
  const e = document.createElement(tag);
  e.textContent = content;
  if (className) e.className = className;
  return e;
};

const labelActions = {
  BUY: 'Beli Properti',
  DECLINE_BUY: 'Lepas ke Lelang',
  END_TURN: 'Akhiri Giliran',
  PASS_BID: 'Lewati Lelang',
  JAIL_ROLL: 'Dadu Kembar',
  JAIL_PAY: 'Bayar Keluar (50)',
  ACCEPT_TRADE: 'Terima Tawaran',
  REJECT_TRADE: 'Tolak Tawaran',
  CANCEL_TRADE: 'Batalkan Tawaran'
};

const decisionNames = {
  BUY_DECISION: 'Kesempatan Membeli',
  AUCTION: 'Lelang Terbuka',
  BUILD_REQUEST_WINDOW: 'Permintaan Bangunan',
  DEBT_RESOLUTION: 'Selesaikan Utang',
  MORTGAGE_TRANSFER_CHOICE: 'Properti Gadai Diterima',
  WAITING_DECISION: 'Menunggu Perdagangan'
};

const BOT_LABELS = { EASY: 'Mudah', MEDIUM: 'Sedang', HARD: 'Sulit' };
const fieldKey = (d, key) => d?.[key] ?? d?.[key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())];

function button(label, fn, className = '') {
  const e = text('button', label, className);
  e.type = 'button';
  e.addEventListener('click', fn);
  return e;
}

function input(labelText, type = 'text', value = '', attrs = {}) {
  const wrap = text('label', labelText);
  const e = document.createElement('input');
  e.type = type;
  if (type === 'checkbox') e.checked = Boolean(value);
  else e.value = String(value);
  Object.assign(e, attrs);
  wrap.append(e);
  return { wrap, input: e };
}

function select(labelText, options, value) {
  const wrap = text('label', labelText);
  const e = document.createElement('select');
  for (const [v, label] of options) {
    const o = text('option', label);
    o.value = String(v);
    e.append(o);
  }
  e.value = String(value ?? options[0]?.[0]);
  wrap.append(e);
  return { wrap, input: e };
}

export function mountPropertyModule({ root, onExit = () => {}, onPlayStateChange = () => {}, boardCtx = null, socket, storage, initialTab = 'create', initialCode = '', boardFactory = null, avatarRenderer = null, presentation = 'classic' } = {}) {
  if (!root) throw new Error('Wadah Meja Properti tidak ditemukan.');
  root.classList.add('property-module');
  root.replaceChildren();

  let destroyed = false;
  let selectedTile = null;
  let board = null;
  let stage = '';
  let directory = [];
  let listing = false;
  let lastPrivateKey = '';
  let selectedTarget = null;
  let openModal = null;
  let lastDiceBySeat = new Map();
  let lastAnimatedTurnId = null;
  let podDiceRaf = null;
  let statusMsg = '';
  let statusIsError = false;
  let statusBannerEl = null;

  const setupDraft = {
    tab: initialCode ? 'join' : (initialTab || 'create'),
    playerName: '',
    joinCode: initialCode || '',
    maxPlayers: 2,
    visibility: 'public',
    botDifficulty: 'MEDIUM',
    fillWithBots: false,
    botTakeoverEnabled: true,
    jackpotEnabled: false,
    bonusStartEnabled: false
  };

  function showNotice(msg, isError = false) {
    statusMsg = msg || '';
    statusIsError = isError;
    if (statusBannerEl) {
      statusBannerEl.textContent = statusMsg;
      statusBannerEl.hidden = !statusMsg;
      statusBannerEl.classList.toggle('property-error', isError);
    }
    if (toastEl && stage === 'play' && statusMsg) {
      toastEl.textContent = statusMsg;
      toastEl.hidden = false;
      clearTimeout(toastEl._t);
      toastEl._t = setTimeout(() => {
        if (toastEl) toastEl.hidden = true;
      }, 3200);
    }
  }

  const client = new PropertyOnlineClient({
    socket,
    storage,
    onChange: () => {
      render();
      boardCtx?.syncRoomChatUI?.();
    },
    onRoomState: () => boardCtx?.syncRoomChatUI?.(),
    onChat: (msg) => boardCtx?.onIncomingRoomChat?.('Meja Properti', client.code, msg),
    onEmote: (payload) => boardCtx?.onIncomingRoomEmote?.(payload, 'meja-properti'),
    onVoice: (payload) => boardCtx?.onIncomingRoomVoice?.(payload),
    onError: (e) => showNotice(e?.message || String(e), true)
  });

  const safe = (fn) => async () => {
    try {
      showNotice('', false);
      await fn();
    } catch (e) {
      showNotice(e?.message || String(e), true);
    }
  };
  const action = (type, payload = {}) => safe(() => client.action(type, payload));

  function exit() {
    if (client.publicState && !client.publicState.result) {
      if (!window.confirm('Tinggalkan meja? Kursi Anda mengikuti masa tenggang lalu pengambilalihan bot sesuai aturan meja.')) return;
    }
    client.leave();
    onPlayStateChange(false);
    boardCtx?.syncRoomChatUI?.();
    onExit();
  }

  function render() {
    if (destroyed) return;
    if (client.publicState) {
      if (stage !== 'play') buildPlay();
      renderPlay();
    } else if (client.room) {
      if (stage !== 'lobby') buildLobby();
      renderLobby();
    } else {
      if (stage !== 'setup') buildSetup();
      renderSetupState();
    }
  }

  function clear(next) {
    cancelAnimationFrame(podDiceRaf);
    board?.destroy();
    board = null;
    stage = next;
    openModal = null;
    selectedTile = null;
    statusBannerEl = null;
    toastEl = null;
    const isPlaying = next === 'play';
    root.classList.toggle('is-play-mode', isPlaying);
    root.classList.toggle('is-property-lobby', next === 'lobby');
    onPlayStateChange(isPlaying);
    root.replaceChildren();
  }

  // =====================================================
  // SETUP VIEW (Identical UI grammar to Ular Tangga / Ludo)
  // =====================================================
  let setupTabBtns = {}, createGridEl, joinStageEl, browseStageEl, browseWaitCardEl, browseWaitDetailEl, dirListEl, jCodeInputEl;

  function setSetupTab(nextTab) {
    setupDraft.tab = nextTab;
    for (const [key, btn] of Object.entries(setupTabBtns)) {
      const active = key === nextTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    if (createGridEl) createGridEl.hidden = nextTab !== 'create';
    if (joinStageEl) joinStageEl.hidden = nextTab !== 'join';
    if (browseStageEl) browseStageEl.hidden = nextTab !== 'browse';
    if (nextTab === 'browse' && !directory.length && !listing) {
      refreshDirectory();
    }
  }

  async function refreshDirectory() {
    listing = true;
    renderDirectory();
    try {
      directory = await client.list();
    } catch (e) {
      showNotice(e?.message || String(e), true);
    } finally {
      listing = false;
      renderDirectory();
    }
  }

  function buildSetup() {
    clear('setup');

    const subbar = text('div', '', 'desk-subbar');
    subbar.append(
      button('‹ Pilih Game Lain', () => exit(), 'btn btn-linen-outline btn-compact')
    );
    const crumb = text('span', '', 'desk-crumb');
    crumb.innerHTML = 'Arena Pilih Game / <strong>Meja Properti</strong>';
    subbar.append(crumb);

    statusBannerEl = text('p', statusMsg, `property-status${statusIsError ? ' property-error' : ''}`);
    statusBannerEl.hidden = !statusMsg;
    statusBannerEl.setAttribute('role', 'status');

    // Header banner + 3 mode tabs
    const header = text('div', '', 'game-lobby-header');
    const titleBox = text('div', '', 'game-lobby-title');
    titleBox.append(
      text('span', '2–6 Pemain Online', 'game-badge-pill'),
      text('h2', 'Meja Properti'),
      text('p', 'Beli tanah strategis, bangun rumah & hotel merata, ikut lelang terbuka, dan berunding perdagangan secara real-time.')
    );

    const tabs = text('div', '', 'mode-tabs is-three');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Pilih mode Meja Properti');
    const makeTab = (id, strongTxt, subTxt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mode-tab';
      btn.setAttribute('role', 'tab');
      btn.append(text('strong', strongTxt), text('span', subTxt));
      btn.addEventListener('click', () => setSetupTab(id));
      return btn;
    };
    setupTabBtns = {
      create: makeTab('create', 'Buat Room', 'Host Online'),
      join: makeTab('join', 'Masuk Room', 'Kode Teman'),
      browse: makeTab('browse', 'Cari Server', 'Lobi Publik')
    };
    tabs.append(setupTabBtns.create, setupTabBtns.join, setupTabBtns.browse);
    header.append(titleBox, tabs);

    // 1. CREATE ROOM WORKSPACE (.pane-wood + .pane-linen)
    createGridEl = text('div', '', 'workspace-grid');

    const woodPane = text('div', '', 'pane pane-wood');
    const createForm = document.createElement('form');
    createForm.className = 'setup-form';
    const headLeft = text('div', '', 'pane-card-head');
    headLeft.append(
      text('h3', 'Buat Room Meja Properti'),
      text('p', 'Atur jumlah kursi, privasi meja, dan tingkat kecerdasan bot.')
    );

    const hostField = text('div', '', 'field');
    const hostLbl = text('label', 'Nama Anda (Host)');
    hostLbl.htmlFor = 'prop-host-name';
    const hostInput = document.createElement('input');
    hostInput.id = 'prop-host-name';
    hostInput.name = 'propertyName';
    hostInput.type = 'text';
    hostInput.maxLength = 24;
    hostInput.required = true;
    hostInput.placeholder = 'Contoh: Raka';
    hostInput.value = setupDraft.playerName || 'Pemain 1';
    hostInput.addEventListener('input', () => {
      setupDraft.playerName = hostInput.value;
    });
    hostField.append(hostLbl, hostInput);

    // Seats pill group (2-6) in single compact horizontal row matching Ular Tangga / Sambung Kata
    const seatsRow = text('div', '', 'player-count-row');
    seatsRow.append(text('span', 'Jumlah Kursi', 'field-inline-label'));
    const seatsGrid = text('div', '', 'mini-pill-group is-five');
    const seatBtns = [2, 3, 4, 5, 6].map((cnt) => {
      const b = button(String(cnt), () => {
        setupDraft.maxPlayers = cnt;
        seatBtns.forEach((x) => x.classList.toggle('is-selected', Number(x.dataset.val) === cnt));
      }, `count-pill${setupDraft.maxPlayers === cnt ? ' is-selected' : ''}`);
      b.dataset.val = String(cnt);
      return b;
    });
    seatsGrid.append(...seatBtns);
    seatsRow.append(seatsGrid);

    // Visibility pill group
    const visCard = text('div', '', 'config-subcard is-dark-inset');
    visCard.append(text('span', 'Privasi Room', 'block-label'));
    const visGrid = text('div', '', 'mini-pill-group is-two');
    const visBtns = [
      ['public', 'Publik'],
      ['private', 'Privat']
    ].map(([val, lbl]) => {
      const b = button(lbl, () => {
        setupDraft.visibility = val;
        visBtns.forEach((x) => x.classList.toggle('is-selected', x.dataset.val === val));
      }, `count-pill${setupDraft.visibility === val ? ' is-selected' : ''}`);
      b.dataset.val = val;
      return b;
    });
    visGrid.append(...visBtns);
    visCard.append(visGrid);

    // Custom switch toggle
    const makeSwitchToggle = (labelStr, key, isDark = false) => {
      const lbl = text('label', '', `boardgame-toggle property-switch-toggle${isDark ? ' is-dark' : ''}`);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'property-switch-input';
      cb.checked = Boolean(setupDraft[key]);
      cb.addEventListener('change', () => {
        setupDraft[key] = cb.checked;
      });
      lbl.append(cb, text('span', '', 'property-switch-track'), text('span', labelStr, 'property-switch-label'));
      return lbl;
    };

    const formActions = text('div', '', 'form-actions-col');
    const submitBtn = text('button', 'Buat Room Meja Properti →', 'btn btn-brass btn-lg');
    submitBtn.type = 'submit';
    const switchJoinBtn = button('Masuk Pakai Kode Room', () => setSetupTab('join'), 'btn btn-wood-outline btn-compact');
    formActions.append(submitBtn, switchJoinBtn);

    createForm.append(
      headLeft,
      hostField,
      seatsRow,
      visCard,
      makeSwitchToggle('Isi kursi kosong dengan Bot', 'fillWithBots', true),
      formActions
    );
    createForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!hostInput.reportValidity()) return;
      setupDraft.playerName = hostInput.value.trim();
      safe(() =>
        client.create({
          name: setupDraft.playerName,
          maxPlayers: setupDraft.maxPlayers,
          visibility: setupDraft.visibility,
          config: {
            fillWithBots: setupDraft.fillWithBots,
            botDifficulty: setupDraft.botDifficulty,
            jackpotEnabled: setupDraft.jackpotEnabled,
            bonusStartEnabled: setupDraft.bonusStartEnabled,
            botTakeoverEnabled: setupDraft.botTakeoverEnabled
          }
        })
      )();
    });
    woodPane.append(createForm);

    const linenPane = text('div', '', 'pane pane-linen');
    const headRight = text('div', '', 'pane-card-head');
    headRight.append(
      text('h3', 'Aturan Meja & Bot AI'),
      text('p', 'Papan klasik 40 petak dengan stok 32 rumah & 12 hotel serta lelang real-time.')
    );

    const botBlock = text('div', '', 'config-block');
    botBlock.append(text('span', 'Tingkat Kecerdasan Bot', 'block-label'));
    const botGrid = text('div', '', 'preset-grid cols-3');
    const botBtns = [
      ['EASY', 'Mudah'],
      ['MEDIUM', 'Sedang'],
      ['HARD', 'Sulit']
    ].map(([val, lbl]) => {
      const b = button(lbl, () => {
        setupDraft.botDifficulty = val;
        botBtns.forEach((x) => x.classList.toggle('is-selected', x.dataset.val === val));
      }, `count-pill${setupDraft.botDifficulty === val ? ' is-selected' : ''}`);
      b.dataset.val = val;
      return b;
    });
    botGrid.append(...botBtns);
    botBlock.append(botGrid);

    const togglesGrid = text('div', '', 'boardgame-toggles-grid property-toggles-stack');
    togglesGrid.append(
      makeSwitchToggle('Bot ambil alih setelah masa tenggang 60 dtk', 'botTakeoverEnabled', false),
      makeSwitchToggle('Dana Parkir Bebas (mengumpulkan pajak)', 'jackpotEnabled', false),
      makeSwitchToggle('Bonus tepat mendarat di START', 'bonusStartEnabled', false)
    );

    const infoCard = text('div', '', 'config-subcard');
    infoCard.append(
      text('strong', 'Room Khusus Meja Properti'),
      text('p', '• Room & kode undangan Meja Properti terisolasi dari permainan lain dengan masa tenggang 60 detik.', 'property-muted'),
      text('p', '• Putaran dadu, beli/lelang otomatis, bangun merata, gadai & tebus sertifikat, serta perdagangan rahasia.', 'property-muted'),
      text('p', '• Terintegrasi Chat, Emote & Voice Mic online di dalam meja.', 'property-muted')
    );

    linenPane.append(headRight, botBlock, togglesGrid, infoCard);
    createGridEl.append(woodPane, linenPane);

    // 2. JOIN ROOM STAGE (.join-room-stage)
    joinStageEl = text('div', '', 'join-room-stage');
    const joinCard = text('div', '', 'join-room-card');
    const joinBanner = text('div', '', 'join-room-banner');
    joinBanner.append(
      text('span', 'Khusus Kode Room: Meja Properti', 'room-lock-chip'),
      text('h3', 'Masuk ke Meja Properti Teman'),
      text('p', 'Masukkan kode 6 karakter yang dibagikan Host. Status properti dan giliran tersinkron real-time dari server Rust.')
    );
    const joinForm = document.createElement('form');
    joinForm.className = 'join-room-form-body';
    const jNameField = text('div', '', 'field');
    const jNameLbl = text('label', 'Nama Tampilan Anda');
    const jNameInput = document.createElement('input');
    jNameInput.type = 'text';
    jNameInput.maxLength = 24;
    jNameInput.required = true;
    jNameInput.placeholder = 'Contoh: Raka';
    jNameInput.value = setupDraft.playerName || 'Pemain 2';
    jNameInput.addEventListener('input', () => {
      setupDraft.playerName = jNameInput.value;
    });
    jNameField.append(jNameLbl, jNameInput);

    const jCodeField = text('div', '', 'field');
    const jCodeLbl = text('label', 'Kode Room Meja Properti (6 Karakter)');
    const jCodeInput = document.createElement('input');
    jCodeInputEl = jCodeInput;
    jCodeInput.type = 'text';
    jCodeInput.maxLength = 6;
    jCodeInput.required = true;
    jCodeInput.className = 'input-code is-hero-code';
    jCodeInput.placeholder = 'ABC123';
    jCodeInput.value = setupDraft.joinCode;
    jCodeInput.addEventListener('input', () => {
      jCodeInput.value = jCodeInput.value.toUpperCase();
      setupDraft.joinCode = jCodeInput.value;
    });
    jCodeField.append(jCodeLbl, jCodeInput);

    const joinSubmit = text('button', 'Masuk ke Meja Properti', 'btn btn-forest btn-wide btn-lg');
    joinSubmit.type = 'submit';
    joinForm.append(jNameField, jCodeField, joinSubmit);
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!jNameInput.reportValidity() || !jCodeInput.reportValidity()) return;
      safe(() => client.join(jCodeInput.value, jNameInput.value.trim()))();
    });

    const joinFoot = text('div', '', 'join-room-foot');
    joinFoot.append(
      text('span', 'Belum punya kode room?'),
      button('Buat Room Meja Properti Baru', () => setSetupTab('create'), 'btn-link')
    );
    joinCard.append(joinBanner, joinForm, joinFoot);
    joinStageEl.append(joinCard);

    // 3. BROWSE SERVER STAGE (.join-room-stage.browse-stage)
    browseStageEl = text('div', '', 'join-room-stage browse-stage');
    const browseCard = text('div', '', 'join-room-card browse-server-card');
    const browseBanner = text('div', '', 'join-room-banner');
    const browseHead = text('div', '', 'browse-head-row');
    browseHead.append(
      text('span', 'Daftar Server Live: Meja Properti', 'room-lock-chip'),
      button('Segarkan', safe(() => refreshDirectory()), 'btn btn-wood-quiet btn-compact')
    );
    browseBanner.append(
      browseHead,
      text('h3', 'Server Aktif Meja Properti'),
      text('p', 'Room Publik langsung masuk otomatis. Room Privat memerlukan persetujuan (ACC) Host sebelum masuk lobi.')
    );

    const bNameField = text('div', '', 'field browse-name-field');
    const bNameLbl = text('label', 'Nama Tampilan Anda');
    const bNameInput = document.createElement('input');
    bNameInput.type = 'text';
    bNameInput.maxLength = 24;
    bNameInput.placeholder = 'Penantang';
    bNameInput.value = setupDraft.playerName || 'Penantang';
    bNameInput.addEventListener('input', () => {
      setupDraft.playerName = bNameInput.value;
    });
    bNameField.append(bNameLbl, bNameInput);

    browseWaitCardEl = text('div', '', 'request-wait-banner');
    browseWaitCardEl.hidden = true;
    const waitInfo = text('div');
    browseWaitDetailEl = text('p', '');
    waitInfo.append(text('strong', 'Menunggu ACC dari Host'), browseWaitDetailEl);
    browseWaitCardEl.append(waitInfo, button('Batalkan', () => client.cancelJoin(), 'btn btn-wood-quiet btn-compact'));

    dirListEl = text('div', '', 'server-browser-list');
    dirListEl.setAttribute('aria-live', 'polite');

    browseCard.append(browseBanner, bNameField, browseWaitCardEl, dirListEl);
    browseStageEl.append(browseCard);

    root.append(subbar, statusBannerEl, header, createGridEl, joinStageEl, browseStageEl);
    setSetupTab(setupDraft.tab);
    renderDirectory();
  }

  function renderSetupState() {
    if (browseWaitCardEl && browseWaitDetailEl) {
      if (client.joinRequest) {
        if (setupDraft.tab !== 'browse') setSetupTab('browse');
        browseWaitCardEl.hidden = false;
        browseWaitDetailEl.textContent = `Permintaan masuk ke meja ${client.joinRequest.code} sedang menunggu konfirmasi Host.`;
      } else {
        browseWaitCardEl.hidden = true;
      }
    }
  }

  function renderDirectory() {
    if (!dirListEl) return;
    dirListEl.replaceChildren();
    if (listing) {
      dirListEl.append(text('p', 'Mencari server aktif…', 'property-muted'));
      return;
    }
    if (!directory.length) {
      dirListEl.append(text('p', 'Belum ada room Meja Properti yang tersedia. Buat room baru untuk memulai!', 'property-muted'));
      return;
    }
    for (const room of directory) {
      const item = text('div', '', 'server-room-card');
      const left = text('div', '', 'server-room-main');
      const titleRow = text('div', '', 'server-room-title');
      titleRow.append(
        text('strong', room.hostName ? `Meja ${room.hostName}` : `Meja ${room.code}`),
        text('span', room.code, 'property-code-badge'),
        text('span', room.visibility === 'private' ? 'Privat' : 'Publik', 'srv-badge')
      );
      left.append(titleRow, text('small', `${room.playerCount}/${room.maxPlayers} pemain · ${room.status}`));
      const act = button(room.visibility === 'private' ? 'Minta Masuk' : 'Gabung', safe(() => client.join(room.code, (setupDraft.playerName || 'Penantang').trim(), true)), 'btn btn-brass btn-compact');
      item.append(left, act);
      dirListEl.append(item);
    }
  }

  // =====================================================
  // LOBBY VIEW (Identical to Ular Tangga / Ludo / Sambung Kata)
  // =====================================================
  let lobbyCodeEl, lobbyPlayersEl, lobbyRequestsWrapEl, lobbyRequestsListEl, lobbyReqCountEl,
    lobbySummaryEl, lobbyConfigWrapEl, lobbyWaitNoteEl, lobbyFooterEl;

  function buildLobby() {
    clear('lobby');

    const subbar = text('div', '', 'desk-subbar');
    subbar.append(button('‹ Keluar Room', () => exit(), 'btn btn-linen-outline btn-compact'));
    const crumb = text('span', '', 'desk-crumb');
    crumb.innerHTML = 'Ruang Tunggu / <strong>Meja Properti</strong>';
    subbar.append(crumb);

    statusBannerEl = text('p', statusMsg, `property-status${statusIsError ? ' property-error' : ''}`);
    statusBannerEl.hidden = !statusMsg;

    const wsGrid = text('div', '', 'workspace-grid');

    const woodPane = text('div', '', 'pane pane-wood');
    const lobbyTop = text('div', '', 'lobby-top');
    const topMeta = text('div');
    topMeta.append(
      text('h3', 'Daftar Pemain & Kode', 'uno-lobby-subhead'),
      text('span', 'Bagikan kode atau link undangan ke teman Anda.', 'online-card-note')
    );

    const codeBox = text('div', '', 'lobby-code-box');
    codeBox.append(text('span', 'Kode Room Meja Properti', 'code-label'));
    lobbyCodeEl = text('strong', '------', 'code-value');
    const codeBtns = text('div', '', 'code-buttons');
    codeBtns.append(
      button('Salin Kode', safe(async () => {
        const code = client.code;
        if (!code) return;
        await navigator.clipboard.writeText(code);
        showNotice(`Kode room ${code} disalin.`);
      }), 'btn btn-wood-quiet btn-compact'),
      button('Salin Link', safe(async () => {
        const code = client.code;
        if (!code) return;
        const url = new URL(location.href);
        url.searchParams.set('game', 'meja-properti');
        url.searchParams.set('room', code);
        await navigator.clipboard.writeText(url.href);
        showNotice('Tautan undangan disalin.');
      }), 'btn btn-brass btn-compact')
    );
    codeBox.append(lobbyCodeEl, codeBtns);
    lobbyTop.append(topMeta, codeBox);

    lobbyPlayersEl = text('div', '', 'lobby-players');
    lobbyRequestsWrapEl = text('div', '', 'lobby-requests-box');
    lobbyRequestsWrapEl.hidden = true;
    const reqHead = text('div', '', 'lobby-requests-head');
    const reqTitle = document.createElement('strong');
    lobbyReqCountEl = text('span', '0');
    reqTitle.append('Permintaan Masuk (', lobbyReqCountEl, ')');
    reqHead.append(reqTitle, text('span', 'Setujui agar pemain masuk ke lobi'));
    lobbyRequestsListEl = text('div', '', 'lobby-requests-list');
    lobbyRequestsWrapEl.append(reqHead, lobbyRequestsListEl);

    woodPane.append(lobbyTop, lobbyPlayersEl, lobbyRequestsWrapEl);

    const linenPane = text('div', '', 'pane pane-linen');
    linenPane.append(text('h2', 'Ruang Tunggu Meja Properti'));
    lobbySummaryEl = text('p', '', 'lobby-rules-pill');
    lobbyConfigWrapEl = text('div', '', 'property-lobby-config');
    lobbyWaitNoteEl = text('p', '', 'modal-subtitle');
    lobbyFooterEl = text('div', '', 'lobby-footer-actions');

    linenPane.append(lobbySummaryEl, lobbyConfigWrapEl, lobbyWaitNoteEl, lobbyFooterEl);
    wsGrid.append(woodPane, linenPane);

    root.append(subbar, statusBannerEl, wsGrid);
  }

  function renderLobby() {
    const room = client.room;
    renderOnlineLobbyBanner(root, room, { gameId: 'meja-properti' });
    const code = client.code || '------';
    if (lobbyCodeEl) lobbyCodeEl.textContent = code;

    const players = room.players || [];
    const maxSeats = room.maxPlayers || Math.max(players.length, 2);

    lobbyPlayersEl.replaceChildren();
    for (let i = 0; i < maxSeats; i += 1) {
      const pl = players[i];
      const seatCard = text('div', '', `lobby-seat ${pl ? `is-filled is-p${(i % 6) + 1}` : 'is-empty'}`);
      seatCard.append(text('span', `P${i + 1}`, 'seat-badge'));
      const meta = text('div', '', 'seat-meta');
      if (pl) {
        const isMe = pl.id === client.playerId;
        meta.append(text('strong', `${pl.name}${isMe ? ' (Anda)' : ''}`));
        const sub = text('span');
        const dot = text('span', '', `seat-dot${pl.ready ? ' is-ready' : ''}`);
        sub.append(dot, text('span', `${pl.ready ? 'Siap' : 'Belum siap'}${pl.isBot ? ' · Bot AI' : ''}${pl.id === room.hostPlayerId ? ' · Host' : ''}`));
        meta.append(sub);
      } else {
        meta.append(text('strong', `Kursi ${i + 1} Kosong`), text('span', room.config?.fillWithBots ? 'Akan diisi Bot AI' : 'Menunggu pemain…'));
      }
      seatCard.append(meta);
      lobbyPlayersEl.append(seatCard);
    }

    const reqs = room.joinRequests || [];
    lobbyRequestsWrapEl.hidden = !reqs.length;
    lobbyReqCountEl.textContent = String(reqs.length);
    lobbyRequestsListEl.replaceChildren();
    for (const request of reqs) {
      const row = text('div', '', 'lobby-request-item');
      const info = text('div', '', 'lobby-request-info');
      info.append(
        text('strong', request.guestName || request.name || 'Pemain'),
        text('span', 'Meminta izin bergabung ke room privat')
      );
      const btns = text('div', '', 'lobby-request-actions');
      btns.append(
        button('Terima', safe(() => client.command('RespondJoinRequest', { requestId: request.id || request.requestId, accept: true })), 'btn btn-brass btn-compact'),
        button('Tolak', safe(() => client.command('RespondJoinRequest', { requestId: request.id || request.requestId, accept: false })), 'btn btn-wood-quiet btn-compact')
      );
      row.append(info, btns);
      lobbyRequestsListEl.append(row);
    }

    const config = room.config || {};
    lobbySummaryEl.textContent = `${room.visibility === 'private' ? 'Meja Privat' : 'Meja Publik'} · ${players.length}/${maxSeats} Kursi · ${config.fillWithBots ? `Isi Bot (${BOT_LABELS[config.botDifficulty] || 'Sedang'})` : 'Khusus Manusia'}${config.jackpotEnabled ? ' · Dana Parkir' : ''}`;

    lobbyConfigWrapEl.replaceChildren();
    if (room.isHost) {
      const maxBlock = text('div', '', 'config-block');
      maxBlock.append(text('span', 'Maksimum Pemain', 'block-label'));
      const maxGrid = text('div', '', 'mini-pill-group is-five');
      for (const cnt of [2, 3, 4, 5, 6]) {
        const b = button(String(cnt), safe(() => client.command('UpdateConfig', { maxPlayers: cnt, config })), `count-pill${maxSeats === cnt ? ' is-selected' : ''}`);
        b.disabled = cnt < players.length;
        maxGrid.append(b);
      }
      maxBlock.append(maxGrid);

      const visBlock = text('div', '', 'config-block');
      visBlock.append(text('span', 'Privasi Room', 'block-label'));
      const visGrid = text('div', '', 'mini-pill-group is-two');
      for (const [val, lbl] of [['public', 'Publik'], ['private', 'Privat']]) {
        const b = button(lbl, safe(() => client.command('UpdateConfig', { visibility: val, config })), `count-pill${(room.visibility || 'public') === val ? ' is-selected' : ''}`);
        visGrid.append(b);
      }
      visBlock.append(visGrid);

      const botBlock = text('div', '', 'config-block');
      botBlock.append(text('span', 'Tingkat Kecerdasan Bot', 'block-label'));
      const botGrid = text('div', '', 'preset-grid cols-3');
      for (const [val, lbl] of [['EASY', 'Mudah'], ['MEDIUM', 'Sedang'], ['HARD', 'Sulit']]) {
        const b = button(lbl, safe(() => client.command('UpdateConfig', { config: { ...config, botDifficulty: val } })), `count-pill${(config.botDifficulty || 'MEDIUM') === val ? ' is-selected' : ''}`);
        botGrid.append(b);
      }
      botBlock.append(botGrid);

      const togglesGrid = text('div', '', 'boardgame-toggles-grid');
      const addLobbyToggle = (labelStr, propName) => {
        const lbl = text('label', '', 'boardgame-toggle');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(config[propName]);
        cb.addEventListener('change', safe(() => client.command('UpdateConfig', { config: { ...config, [propName]: cb.checked } })));
        lbl.append(cb, text('span', labelStr));
        togglesGrid.append(lbl);
      };
      addLobbyToggle('Isi kursi kosong dengan Bot', 'fillWithBots');
      addLobbyToggle('Bot ambil alih setelah masa tenggang 60 dtk', 'botTakeoverEnabled');
      addLobbyToggle('Dana Parkir Bebas (mengumpulkan pajak)', 'jackpotEnabled');
      addLobbyToggle('Bonus tepat mendarat di START', 'bonusStartEnabled');

      lobbyConfigWrapEl.append(maxBlock, visBlock, botBlock, togglesGrid);
    }

    const myPlayer = players.find((pl) => pl.id === client.playerId);
    const allReady = players.every((pl) => pl.ready || pl.isBot);
    lobbyWaitNoteEl.textContent = room.isHost
      ? (allReady ? `Siap mulai (${players.length} pemain${config.fillWithBots && players.length < maxSeats ? ` + ${maxSeats - players.length} Bot` : ''}).` : 'Menunggu seluruh pemain menekan Saya Siap…')
      : 'Menunggu Host memulai permainan…';

    lobbyFooterEl.replaceChildren();
    lobbyFooterEl.append(button('Keluar Room', () => exit(), 'btn btn-linen-outline'));
    if (boardCtx?.toggleRoomChat) {
      lobbyFooterEl.append(button('Chat & Mic', () => boardCtx.toggleRoomChat(), 'btn btn-linen-outline'));
    }
    if (!room.isHost) {
      lobbyFooterEl.append(
        button(myPlayer?.ready ? 'Batalkan Siap' : 'Saya Siap', safe(() => client.command('SetReady', { ready: !myPlayer?.ready })), myPlayer?.ready ? 'btn btn-linen-outline' : 'btn btn-forest')
      );
    }
    if (room.isHost) {
      lobbyFooterEl.append(
        button('Mulai Meja Properti', safe(() => client.command('StartGame', { config })), 'btn btn-brass')
      );
    }
  }

  // =====================================================
  // IN-GAME VIEW (Full-Screen Ular Tangga Layout + Chat/Mic)
  // =====================================================
  let turnBadgeEl, connBadgeEl, roomChipBtn, btnAssets, btnTrade, btnCards, btnChat, btnSound, btnSurrender,
    podsLeftEl, podsRightEl, canvas, deedPopoverEl, toastEl, modalBackdropEl, modalCardEl, modalBodyEl, modalTitleEl, studioHudEl, btnLobby;
  let rosterExpanded = false;

  function openSideModal(which) {
    openModal = openModal === which ? null : which;
    const menu = root.querySelector('#property-play-menu-list');
    const toggle = root.querySelector('#property-play-menu-toggle');
    if (menu) menu.classList.remove('is-open');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    renderModalState();
  }

  function buildPlay() {
    clear('play');

    const topbar = text('div', '', 'play-topbar');
    const brand = text('div', '', 'play-brand');
    brand.append(text('strong', 'Meja Properti', 'play-title'));
    turnBadgeEl = text('span', '', 'play-subtitle');
    connBadgeEl = text('span', '', 'conn-pill');
    connBadgeEl.hidden = true;
    brand.append(turnBadgeEl, connBadgeEl);

    const topActions = text('div', '', 'play-actions');
    const menuToggle = document.createElement('button');
    menuToggle.type = 'button';
    menuToggle.id = 'property-play-menu-toggle';
    menuToggle.className = 'btn btn-wood-quiet btn-compact play-hamburger-btn';
    menuToggle.setAttribute('aria-expanded', 'false');
    menuToggle.setAttribute('aria-controls', 'property-play-menu-list');
    menuToggle.setAttribute('aria-label', 'Menu Meja Properti');
    menuToggle.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 7H20M4 12H20M4 17H20" /></svg><span class="play-hamburger-label">Menu</span>';

    const actionsList = text('div', '', 'play-actions-list property-topbar-btns');
    actionsList.id = 'property-play-menu-list';
    menuToggle.addEventListener('click', () => {
      const next = !actionsList.classList.contains('is-open');
      actionsList.classList.toggle('is-open', next);
      menuToggle.setAttribute('aria-expanded', String(next));
    });

    btnAssets = button('Aset', () => openSideModal('assets'), 'btn btn-wood-quiet btn-compact');
    btnTrade = button('Tukar', () => openSideModal('trade'), 'btn btn-wood-quiet btn-compact');
    btnCards = button('Kartu', () => openSideModal('cards'), 'btn btn-wood-quiet btn-compact');
    roomChipBtn = button('Salin Kode', safe(async () => {
      const code = client.publicState?.roomCode || client.session?.code || '';
      if (!code) return;
      const url = new URL(location.href);
      url.searchParams.set('game', 'meja-properti');
      url.searchParams.set('room', code);
      await navigator.clipboard.writeText(url.href);
      showNotice(`Tautan meja ${code} disalin.`, false);
    }), 'btn btn-wood-quiet btn-compact property-room-chip');

    btnChat = document.createElement('button');
    btnChat.type = 'button';
    btnChat.className = 'btn btn-wood-quiet btn-compact';
    btnChat.innerHTML = 'Chat <span class="chat-unread-badge" data-room-chat-badge hidden>0</span>';
    btnChat.addEventListener('click', () => boardCtx?.toggleRoomChat?.());
    btnChat.hidden = !boardCtx?.toggleRoomChat;

    btnSound = button('Suara / Mic', () => boardCtx?.toggleSound?.(), 'btn btn-wood-quiet btn-compact');
    btnSound.hidden = !boardCtx?.toggleSound;
    const btnRules = button('Aturan', () => boardCtx?.openRulesModal?.('meja-properti'), 'btn btn-wood-quiet btn-compact');
    btnRules.hidden = !boardCtx?.openRulesModal;

    btnSurrender = button('Menyerah', () => {
      if (!confirm('Menyerah akan mengakhiri kepemilikan Anda sesuai aturan bangkrut. Lanjutkan?')) return;
      action('SURRENDER')();
    }, 'btn btn-danger-quiet btn-compact');
    const btnLeave = button('Keluar', () => exit(), 'btn btn-wood-quiet btn-compact');

    if (presentation === 'studio') {
      btnLobby = button('Kembali ke lobi', safe(() => client.command('ReturnToLobby')), 'btn btn-wood-quiet btn-compact');
      btnLobby.hidden = true;
      actionsList.append(btnLobby);
    }
    if (presentation === 'studio' && boardCtx?.backToStudio) actionsList.append(button('Kembali ke studio', () => boardCtx.backToStudio(), 'btn btn-wood-quiet btn-compact'));
    if (presentation === 'studio' && boardCtx?.toggleFullscreen) actionsList.append(button('Layar penuh', safe(() => boardCtx.toggleFullscreen()), 'btn btn-wood-quiet btn-compact'));
    actionsList.append(btnAssets, btnTrade, btnCards, roomChipBtn, btnChat, btnSound, btnRules, btnSurrender, btnLeave);
    topActions.append(menuToggle, actionsList);
    topbar.append(brand, topActions);

    const arena = text('div', '', 'dice-arena-stage property-arena-stage');
    podsLeftEl = text('div', '', 'dice-pods-col is-left property-pods-col');
    const boardWrap = text('div', '', 'dice-board-wrap property-board-wrap');
    const canvasFrame = text('div', '', 'boardgame-canvas-frame property-canvas-frame');

    canvas = document.createElement('canvas');
    canvas.className = 'property-board';
    canvas.width = 880;
    canvas.height = 880;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Papan Meja Properti, 40 petak. Klik petak untuk melihat detail.');

    deedPopoverEl = text('div', '', 'property-tile-popover');
    deedPopoverEl.hidden = true;

    toastEl = text('div', '', 'table-callout property-toast');
    toastEl.hidden = true;

    const selectBoardTile = (id) => {
      selectedTile = id;
      renderTilePopover();
    };
    board = boardFactory ? boardFactory(canvas, selectBoardTile) : new PropertyBoard(canvas, selectBoardTile);

    canvasFrame.append(canvas, deedPopoverEl, toastEl);
    boardWrap.append(canvasFrame);

    podsRightEl = text('div', '', 'dice-pods-col is-right property-pods-col');
    arena.append(podsLeftEl, boardWrap, podsRightEl);
    if (presentation === 'studio') {
      arena.classList.add('property-studio-arena');
      studioHudEl = text('div', '', 'property-studio-hud');
      arena.append(studioHudEl);
    }

    modalBackdropEl = text('div', '', 'property-modal-backdrop');
    modalBackdropEl.hidden = true;
    modalBackdropEl.addEventListener('click', (e) => {
      if (e.target === modalBackdropEl && !client.publicState?.result) {
        openModal = null;
        renderModalState();
      }
    });
    modalCardEl = text('section', '', 'property-modal-card property-paper');
    const modalHead = text('div', '', 'property-modal-head');
    modalTitleEl = text('h3', '');
    const modalClose = button('Tutup', () => {
      openModal = null;
      renderModalState();
    }, 'property-modal-close');
    modalHead.append(modalTitleEl, modalClose);
    modalBodyEl = text('div', '', 'property-modal-body');
    modalCardEl.append(modalHead, modalBodyEl);
    modalBackdropEl.append(modalCardEl);

    root.append(topbar, arena, modalBackdropEl);
  }

  function createPropertyPodNode(player, s, p, canRollNow, { mirrored = false, alignBottom = false, compact = false, isSelf = false } = {}) {
    const isActive = player.seat === s.activeSeat && !s.result && !s.pause;
    const rollable = isActive && canRollNow && isSelf;

    const groupWrap = text('div', '', `property-pod-group ${alignBottom ? 'is-bottom' : 'is-top'}${compact ? ' is-compact' : ''}`);

    const wallet = text('div', '', 'property-pod-wallet');
    wallet.style.setProperty('--pod-color', SEAT_COLORS[player.seat]);
    const cashRow = text('div', '', 'property-wallet-top');
    cashRow.append(text('span', money(player.cash), 'property-wallet-cash'));
    if (player.heldCardCount) {
      cashRow.append(text('span', `🎫 ×${player.heldCardCount}`, 'property-mini-tag'));
    }
    wallet.append(cashRow);

    const playerTitles = (s.titles || []).filter((v) => v.ownerSeat === player.seat);
    if (playerTitles.length) {
      const dots = text('div', '', 'property-seat-dots');
      for (const t of playerTitles) {
        const dot = text('span', '', `property-prop-dot${t.mortgaged ? ' is-mortgaged' : ''}`);
        dot.style.backgroundColor = BOARD[t.tileId]?.color || '#6b624f';
        dot.title = `${BOARD[t.tileId]?.name || t.tileId}${t.mortgaged ? ' (Gadai)' : ''}`;
        dots.append(dot);
      }
      wallet.append(dots);
    }

    if (player.graceDeadlineAt) {
      const grace = text('small', '', 'property-grace');
      grace.dataset.deadline = player.graceDeadlineAt;
      grace.dataset.prefix = 'Tenggang: ';
      wallet.append(grace);
    }

    const pod = text('div', '', 'player-dice-pod property-dice-pod');
    if (mirrored) pod.classList.add('is-mirrored');
    if (isActive) pod.classList.add('is-active');
    if (player.status === 'BANKRUPT') pod.classList.add('is-finished');
    if (compact) pod.classList.add('is-compact');
    pod.style.setProperty('--pod-color', SEAT_COLORS[player.seat]);

    const avatar = text('button', player.controller === 'BOT' ? '🤖' : `P${player.seat + 1}`, 'pod-avatar');
    avatar.type = 'button';
    avatar.setAttribute('aria-label', `Lihat uang dan properti ${player.name}`);
    avatar.addEventListener('click', () => openSideModal(`player:${player.seat}`));
    const portrait = avatarRenderer?.(player, player.seat === p?.seat);
    if (portrait) avatar.replaceChildren(portrait);
    if (player.jailed || !player.connected) {
      avatar.append(text('span', !player.connected ? '!' : '🔒', 'pod-badge-mini'));
    }

    const info = text('div', '', 'pod-info');
    const nameEl = text('strong', `${player.name}${isSelf ? ' (Anda)' : ''}`);
    const locTxt = player.status === 'BANKRUPT'
      ? 'Bangkrut'
      : player.jailed
        ? `Penjara (${player.jailAttempts}x)`
        : BOARD[player.position]?.name || '';
    info.append(nameEl, text('span', locTxt));

    const diceBtn = document.createElement('button');
    diceBtn.type = 'button';
    diceBtn.className = `pod-dice-btn property-pod-dice-btn${rollable ? ' is-rollable' : ''}`;
    diceBtn.disabled = !rollable;
    diceBtn.title = rollable ? 'Klik untuk melempar dadu!' : `Dadu ${player.name}`;
    diceBtn.setAttribute('aria-label', rollable ? 'Lempar dadu' : `Dadu ${player.name}`);

    const dCanvas = document.createElement('canvas');
    dCanvas.width = compact ? 60 : 74;
    dCanvas.height = compact ? 34 : 40;
    dCanvas.dataset.podDiceSeat = String(player.seat);
    const pair = lastDiceBySeat.get(player.seat) || [1, 6];
    drawMiniDicePair(dCanvas, pair[0], pair[1]);
    diceBtn.append(dCanvas);

    if (rollable) {
      const rollType = (p?.legalActions || []).includes('JAIL_ROLL') ? 'JAIL_ROLL' : 'ROLL';
      diceBtn.addEventListener('click', action(rollType));
    }

    pod.append(avatar, info, diceBtn);

    if (alignBottom) {
      groupWrap.append(wallet, pod);
    } else {
      groupWrap.append(pod, wallet);
    }
    return groupWrap;
  }

  function renderActionDock(s, p) {
    const decision = s.decision;
    const legal = p?.legalActions || [];
    const showDock =
      Boolean(s.pause) ||
      Boolean(decision && decision.kind !== 'WAITING_DECISION') ||
      legal.some((t) => t !== 'ROLL' && t !== 'SURRENDER' && t !== 'OFFER_TRADE') ||
      Boolean(p?.pendingTrade) ||
      client.pending.size > 0;

    if (!showDock || s.result) return null;

    const dock = text('div', '', 'property-action-dock');
    const header = text('div', '', 'property-dock-head');
    const heading = s.pause
      ? 'Meja Dijeda'
      : decisionNames[decision?.kind] || (legal.includes('END_TURN') ? 'Selesai Bergerak' : 'Giliran Berjalan');
    header.append(text('strong', heading));

    const clock = text('span', '', 'property-dock-clock');
    clock.dataset.deadline = s.pause?.pauseDeadlineAt || fieldKey(decision, 'deadlineAt') || s.deadlineAt;
    clock.hidden = Boolean(s.result);
    header.append(clock);
    dock.append(header);

    if (s.pause) {
      dock.append(text('p', 'Semua aksi dibekukan menunggu koneksi pemain.', 'property-muted'));
    }

    if (decision) {
      const tileId = fieldKey(decision, 'tileId');
      if (tileId != null) {
        const tileInfo = BOARD[tileId];
        const tileRow = text('div', '', 'property-decision-tile');
        const sw = text('span', '', 'property-color-swatch');
        sw.style.backgroundColor = tileInfo?.color || '#6b624f';
        tileRow.append(sw, text('span', `${tileInfo?.name} · ${money(tileInfo?.price)}`));
        dock.append(tileRow);
      }
      if (decision.kind === 'AUCTION') {
        const highest = fieldKey(decision, 'highestBid');
        const curSeat = fieldKey(decision, 'currentSeat');
        dock.append(
          text('p', highest ? `Tertinggi: P${highest[0] + 1} (${money(highest[1])})` : 'Belum ada tawaran', 'property-dock-info'),
          text('p', `Penawar: ${curSeat == null ? 'Menunggu' : `P${curSeat + 1}`}`, 'property-dock-info')
        );
      }
      if (decision.kind === 'DEBT_RESOLUTION') {
        dock.append(
          text('p', `Kekurangan kas: ${money(p?.debtDetail?.shortfall)}. Jual aset atau ajukan pertukaran.`, 'property-dock-warn')
        );
      }
      if (decision.kind === 'BUILD_REQUEST_WINDOW') {
        dock.append(text('p', `Stok: ${fieldKey(decision, 'stockAtOpen')} · Peminta: ${fieldKey(decision, 'requestCount')}`, 'property-dock-info'));
      }
    }

    const btns = text('div', '', 'property-dock-actions');
    for (const [type, label] of Object.entries(labelActions)) {
      if (!legal.includes(type)) continue;
      const cls = ['BUY', 'END_TURN', 'ACCEPT_TRADE'].includes(type) ? 'property-primary' : '';
      const btn = button(label, action(type), cls);
      btn.disabled = !!s.pause || client.pending.size > 0 || client.status !== 'connected';
      btns.append(btn);
    }

    if (legal.includes('BID')) {
      const highest = fieldKey(decision, 'highestBid');
      const amount = input('Tawaran', 'number', (highest?.[1] || 0) + 1, {
        min: (highest?.[1] || 0) + 1,
        max: s.players.find((v) => v.seat === p?.seat)?.cash,
        step: 1
      });
      const btn = button('Bid', () => {
        if (amount.input.reportValidity()) action('BID', { amount: Number(amount.input.value) })();
      }, 'property-primary');
      btn.disabled = !!s.pause || client.pending.size > 0;
      btns.append(amount.wrap, btn);
    }

    if (legal.includes('JAIL_CARD')) {
      for (const cardId of p?.heldCardIds || []) {
        btns.append(button(`Pakai Kartu ${cardId}`, action('JAIL_CARD', { cardId })));
      }
    }

    if (legal.includes('MORTGAGE_TRANSFER_CHOICE')) {
      btns.append(
        button('Pertahankan (+Bunga)', action('MORTGAGE_TRANSFER_CHOICE', { choice: 'KEEP' })),
        button('Tebus Sekarang', action('MORTGAGE_TRANSFER_CHOICE', { choice: 'REDEEM' }), 'property-primary')
      );
    }

    if (legal.includes('BUILD_REQUEST_RESPONSE')) {
      const ownedBuild = owned().filter((t) => t.group >= 0);
      if (ownedBuild.length) {
        const target = select('Petak', ownedBuild.map((t) => [t.id, t.name]));
        btns.append(
          target.wrap,
          button('Minta Stok', () => action('BUILD_REQUEST_RESPONSE', { decision: 'REQUEST', tileId: Number(target.input.value) })(), 'property-primary')
        );
      }
      btns.append(button('Lewati', action('BUILD_REQUEST_RESPONSE', { decision: 'PASS' })));
    }

    if (decision?.kind === 'DEBT_RESOLUTION') {
      btns.append(
        button('Kelola Aset', () => openSideModal('assets'), 'property-primary'),
        button('Tukar Aset', () => openSideModal('trade'))
      );
    } else if (p?.pendingTrade && !legal.includes('ACCEPT_TRADE')) {
      btns.append(button('Lihat Tawaran', () => openSideModal('trade')));
    }

    if (client.pending.size) {
      btns.append(text('small', 'Mengirim ke server…', 'property-muted'));
    }

    dock.append(btns);
    return dock;
  }

  // Optional studio presentation. Every action still goes through the existing
  // legal-action/idempotency path; fixed seats never determine gameplay order.
  function renderStudioHud(s, p, canRollNow) {
    const me = s.players.find((player) => player.seat === p?.seat);
    const order = s.turnOrder || [];
    const turn = text('section', '', 'city-turn-panel');
    turn.setAttribute('aria-label', 'Urutan giliran');
    const active = s.players.find((player) => player.seat === s.activeSeat);
    turn.append(text('small', s.result ? 'PERTANDINGAN SELESAI' : s.pause ? 'MEJA DIJEDA' : 'GILIRAN BERMAIN', 'city-kicker'));
    turn.append(text('h2', s.pause ? 'Menunggu koneksi' : active?.name || 'Menunggu pemain'));
    const lineup = text('div', '', 'city-turn-order');
    for (const seat of order) {
      const player = s.players.find((v) => v.seat === seat);
      if (!player) continue;
      const item = button(`P${seat + 1}`, () => openSideModal(`player:${seat}`), `city-seat${seat === s.activeSeat ? ' is-current' : ''}${player.status === 'BANKRUPT' ? ' is-out' : ''}`);
      item.style.setProperty('--seat-color', SEAT_COLORS[seat]);
      item.title = `${player.name} · M ${money(player.cash)}`;
      item.setAttribute('aria-label', `Lihat ${player.name}, uang M ${money(player.cash)}${seat === s.activeSeat ? ', giliran aktif' : ''}`);
      if (seat === s.activeSeat) item.setAttribute('aria-current', 'true');
      lineup.append(item);
    }
    turn.append(lineup);

    const roster = text('section', '', 'city-player-roster');
    roster.setAttribute('aria-label', 'Pemain dan saldo');
    const opponents = text('details', '', 'city-opponents');
    opponents.open = rosterExpanded;
    opponents.addEventListener('toggle', () => { if (opponents.isConnected) rosterExpanded = opponents.open; });
    opponents.append(text('summary', `Pemain (${s.players.length})`));
    // Visual seat identity is stable; the separate lineup above uses turnOrder.
    for (const player of [...s.players].sort((a, b) => a.seat - b.seat)) {
      const self = player.seat === p?.seat;
      const card = button('', () => openSideModal(`player:${player.seat}`), `city-player-card${self ? ' is-self' : ''}${player.seat === s.activeSeat ? ' is-active' : ''}`);
      card.style.setProperty('--seat-color', SEAT_COLORS[player.seat]);
      card.setAttribute('aria-label', `Lihat uang dan properti ${player.name}`);
      const avatar = text('span', `P${player.seat + 1}`, 'city-avatar');
      const portrait = avatarRenderer?.(player, self);
      if (portrait) avatar.replaceChildren(portrait);
      const info = text('span', '', 'city-player-info');
      info.append(text('strong', `${player.name}${self ? ' · Anda' : ''}`), text('b', `M ${money(player.cash)}`, 'city-cash'));
      info.append(text('small', player.status === 'BANKRUPT' ? 'Bangkrut' : `${player.controller === 'BOT' ? 'Bot · ' : ''}${player.jailed ? 'Penjara' : BOARD[player.position]?.name || ''}${player.graceDeadlineAt ? ' · Tenggang' : ''}`));
      const count = s.titles.filter((title) => title.ownerSeat === player.seat).length;
      info.append(text('small', `${count} properti · ${player.heldCardCount || 0} kartu penjara`));
      card.append(avatar, info);
      if (self) roster.append(card);
      else opponents.append(card);
    }
    roster.append(opponents);

    const assets = button('', () => openSideModal('assets'), 'city-assets-panel');
    assets.hidden = owned().length === 0;
    assets.append(text('small', 'SERTIFIKAT SAYA', 'city-kicker'), text('strong', `${owned().length} properti`));
    const swatches = text('span', '', 'city-asset-swatches');
    for (const title of owned()) {
      const chip = text('span', '', 'city-asset-swatch');
      chip.style.backgroundColor = title.color || '#a5ecff'; chip.title = title.name;
      swatches.append(chip);
    }
    assets.append(swatches, text('small', 'Bangun · jual · gadai →'));

    const dock = text('section', '', 'city-bottom-dock');
    const dice = text('div', '', 'city-dice-result');
    dice.setAttribute('aria-label', s.dice ? `Hasil dadu ${s.dice.join(' dan ')}` : 'Belum ada hasil dadu');
    if (s.dice?.length >= 2) {
      for (const value of s.dice.slice(0, 2)) {
        const die = text('span', '', 'city-die');
        die.setAttribute('aria-hidden', 'true');
        const face = text('span', '', `city-die-face die-${value}`);
        const cells = {1:[5],2:[1,9],3:[1,5,9],4:[1,3,7,9],5:[1,3,5,7,9],6:[1,3,4,6,7,9]}[value] || [];
        for (let i = 1; i <= 9; i++) face.append(text('i', '', cells.includes(i) ? 'pip' : ''));
        die.append(face); dice.append(die);
      }
    } else dice.append(text('span', 'Dadu siap', 'city-dice-empty'));
    const roll = button('', () => {
      document.dispatchEvent(new CustomEvent('property.roll'));
      action((p?.legalActions || []).includes('JAIL_ROLL') ? 'JAIL_ROLL' : 'ROLL')();
    }, 'city-roll-button');
    roll.disabled = !canRollNow || !me || s.activeSeat !== me.seat;
    roll.append(text('strong', 'LEMPAR'), text('small', client.pending.size ? 'Mengirim…' : canRollNow ? 'DADU' : s.result ? 'SELESAI' : s.pause ? 'DIJEDA' : 'TUNGGU GILIRAN'));
    roll.setAttribute('aria-label', 'Lempar dadu');
    const decisions = text('div', '', 'city-decision-area');
    const contextual = renderActionDock(s, p);
    if (contextual) decisions.append(contextual);
    else decisions.append(text('strong', s.result ? 'Pertandingan selesai' : canRollNow ? 'Giliranmu. Jelajahi kota!' : `${active?.name || 'Pemain'} sedang bermain`), text('small', canRollNow ? 'Lempar dadu, lalu tentukan langkahmu.' : 'Klik panel pemain untuk melihat asetnya.'));
    roll.hidden = !canRollNow;
    dock.append(dice, decisions, roll);
    studioHudEl.replaceChildren(turn, roster, assets, dock);
  }

  function renderTilePopover() {
    if (!deedPopoverEl) return;
    if (selectedTile == null || !client.publicState) {
      deedPopoverEl.hidden = true;
      return;
    }
    const s = client.publicState;
    const p = client.privateState;
    const t = BOARD[selectedTile];
    const v = s.titles?.find((item) => item.tileId === selectedTile);
    deedPopoverEl.hidden = false;
    deedPopoverEl.replaceChildren();

    const band = text('div', '', 'property-popover-band');
    band.style.backgroundColor = t.color;
    band.append(
      text('strong', `${t.id}. ${t.name}`),
      button('×', () => {
        selectedTile = null;
        board?.setSelected(null);
        renderTilePopover();
      }, 'property-popover-close')
    );
    deedPopoverEl.append(band);

    const body = text('div', '', 'property-popover-body');
    body.append(
      text(
        'p',
        t.price
          ? `Harga ${money(t.price)} · Gadai ${money(t.price / 2)}${t.group >= 0 ? ` · Bangun ${money(t.buildCost)}` : ''}`
          : 'Petak khusus (tidak dapat dibeli)'
      ),
      text(
        'p',
        v?.ownerSeat != null
          ? `Pemilik: P${v.ownerSeat + 1} · ${v.mortgaged ? 'Digadaikan' : v.level === 5 ? 'Hotel' : `${v.level} rumah`}`
          : 'Belum dimiliki siapa pun'
      )
    );

    if (p && v?.ownerSeat === p.seat) {
      const quick = text('div', '', 'property-popover-actions');
      const acts = [
        ['REQUEST_BUILD', '+ Rumah', 'HOUSE'],
        ['REQUEST_BUILD', '+ Hotel', 'HOTEL'],
        ['SELL_BUILDING', 'Jual'],
        ['MORTGAGE', 'Gadai'],
        ['UNMORTGAGE', 'Tebus']
      ];
      for (const [type, lbl, kind] of acts) {
        if (!p.legalActions?.includes(type)) continue;
        quick.append(button(lbl, () => action(type, { tileId: t.id, ...(kind ? { kind } : {}) })()));
      }
      if (quick.childElementCount) body.append(quick);
    }
    deedPopoverEl.append(body);
  }

  function renderPlay() {
    const s = client.publicState;
    const p = client.privateState;

    if (s.dice && s.dice.length >= 2 && s.activeSeat != null) {
      lastDiceBySeat.set(s.activeSeat, [s.dice[0], s.dice[1]]);
    }

    const active = s.players.find((v) => v.seat === s.activeSeat);
    if (roomChipBtn) {
      const code = s.roomCode || client.session?.code || '';
      roomChipBtn.textContent = code ? `Kode: ${code}` : 'Salin Kode';
    }
    if (turnBadgeEl) {
      turnBadgeEl.textContent = s.result
        ? 'Pertandingan Selesai'
        : s.pause
          ? 'Meja Dijeda'
          : `Giliran P${s.activeSeat + 1} · ${active?.name || ''}`;
      turnBadgeEl.style.borderColor = SEAT_COLORS[s.activeSeat] || '';
    }
    if (connBadgeEl) {
      connBadgeEl.hidden = client.status === 'connected';
      connBadgeEl.textContent = client.status === 'reconnecting' ? 'Menyambung ulang…' : 'Terputus';
    }

    const legal = p?.legalActions || [];
    const canRollNow = !s.pause && !s.result && client.pending.size === 0 && client.status === 'connected' && (legal.includes('ROLL') || legal.includes('JAIL_ROLL'));
    const myOwnedCount = owned().length;
    if (btnAssets) btnAssets.textContent = `Aset (${myOwnedCount})`;
    if (btnTrade) {
      btnTrade.textContent = p?.pendingTrade ? 'Tukar • 1' : 'Tukar';
      btnTrade.hidden = !p;
    }
    if (btnLobby) btnLobby.hidden = !s.result || !client.room?.isHost;
    if (btnSurrender) {
      btnSurrender.disabled = !legal.includes('SURRENDER') || Boolean(s.result);
    }

    if (studioHudEl && presentation === 'studio') renderStudioHud(s, p, canRollNow);
    if (presentation !== 'studio' && podsLeftEl && podsRightEl) {
      podsLeftEl.replaceChildren();
      podsRightEl.replaceChildren();

      const players = s.players || [];
      const selfIdx = players.findIndex((pl) => pl.seat === p?.seat);
      const anchor = selfIdx >= 0 ? selfIdx : 0;
      const ordered = [];
      for (let i = 0; i < players.length; i += 1) {
        ordered.push(players[(anchor + i) % players.length]);
      }
      const me = ordered[0];
      const others = ordered.slice(1);
      const compact = players.length >= 5;

      if (players.length === 2) {
        if (others[0]) podsLeftEl.append(createPropertyPodNode(others[0], s, p, canRollNow, { mirrored: false, alignBottom: false, compact }));
      } else if (players.length === 3) {
        if (others[0]) podsLeftEl.append(createPropertyPodNode(others[0], s, p, canRollNow, { mirrored: false, alignBottom: false, compact }));
        if (others[1]) podsRightEl.append(createPropertyPodNode(others[1], s, p, canRollNow, { mirrored: true, alignBottom: false, compact }));
      } else if (players.length === 4) {
        if (others[1]) podsLeftEl.append(createPropertyPodNode(others[1], s, p, canRollNow, { mirrored: false, alignBottom: false, compact }));
        if (others[0]) podsLeftEl.append(createPropertyPodNode(others[0], s, p, canRollNow, { mirrored: false, alignBottom: true, compact }));
        if (others[2]) podsRightEl.append(createPropertyPodNode(others[2], s, p, canRollNow, { mirrored: true, alignBottom: false, compact }));
      } else {
        const leftCount = Math.ceil(others.length / 2);
        others.slice(0, leftCount).forEach((pl, idx) => {
          podsLeftEl.append(createPropertyPodNode(pl, s, p, canRollNow, { mirrored: false, alignBottom: idx === leftCount - 1 && leftCount > 1, compact }));
        });
        others.slice(leftCount).forEach((pl) => {
          podsRightEl.append(createPropertyPodNode(pl, s, p, canRollNow, { mirrored: true, alignBottom: false, compact }));
        });
      }

      const rightBottomStack = text('div', '', 'property-right-bottom');
      const dock = renderActionDock(s, p);
      if (dock) rightBottomStack.append(dock);
      if (me) {
        rightBottomStack.append(
          createPropertyPodNode(me, s, p, canRollNow, { mirrored: true, alignBottom: true, compact, isSelf: me.seat === p?.seat })
        );
      }
      podsRightEl.append(rightBottomStack);
    }

    if (s.dice && s.dice.length >= 2 && s.turnId !== lastAnimatedTurnId) {
      const prevTurn = lastAnimatedTurnId;
      lastAnimatedTurnId = s.turnId;
      if (prevTurn !== null && s.activeSeat != null) {
        animatePodDice(s.activeSeat, s.dice[0], s.dice[1]);
      }
    }

    board.update(s);
    renderTilePopover();
    renderModalState();
    tick();
  }

  function animatePodDice(seat, d1, d2) {
    cancelAnimationFrame(podDiceRaf);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const start = performance.now();
    const step = (now) => {
      const target = root.querySelector(`canvas[data-pod-dice-seat="${seat}"]`);
      if (!target) return;
      const elapsed = now - start;
      if (elapsed >= 640) {
        drawMiniDicePair(target, d1, d2);
        return;
      }
      const tickIdx = Math.floor(elapsed / 70);
      drawMiniDicePair(target, ((d1 + tickIdx) % 6) + 1, ((d2 + tickIdx * 2) % 6) + 1);
      podDiceRaf = requestAnimationFrame(step);
    };
    podDiceRaf = requestAnimationFrame(step);
  }

  function renderModalState() {
    if (!modalBackdropEl || !client.publicState) return;
    const s = client.publicState;

    if (s.result) {
      modalBackdropEl.hidden = false;
      modalTitleEl.textContent = 'Hasil Pertandingan';
      modalBodyEl.replaceChildren();
      const list = text('ol', '', 'property-result-list');
      for (const [idx, seat] of s.result.entries()) {
        const pl = s.players.find((v) => v.seat === seat);
        list.append(text('li', `${idx === 0 ? '🏆 ' : `#${idx + 1} `}${pl?.name || `P${seat + 1}`} · ${money(pl?.cash)}`));
      }
      const rBtns = text('div', '', 'property-inline-btns');
      if (client.room?.isHost) rBtns.append(button('Kembali ke lobi', safe(() => client.command('ReturnToLobby')), 'property-primary'));
      rBtns.append(button('Tinggalkan meja', () => {
        client.leave();
        onPlayStateChange(false);
        boardCtx?.syncRoomChatUI?.();
        onExit();
      }));
      modalBodyEl.append(list, rBtns);
      return;
    }

    if (!openModal) {
      modalBackdropEl.hidden = true;
      return;
    }

    modalBackdropEl.hidden = false;
    if (openModal.startsWith('player:')) {
      const seat = Number(openModal.split(':')[1]);
      const player = s.players.find((item) => item.seat === seat);
      modalTitleEl.textContent = player?.name || 'Pemain';
      modalBodyEl.replaceChildren();
      if (player) {
        modalBodyEl.append(text('p', `Uang: M ${money(player.cash)} · Kartu bebas penjara: ${player.heldCardCount || 0}`));
        modalBodyEl.append(text('p', `${player.status === 'BANKRUPT' ? 'Bangkrut' : player.jailed ? 'Di penjara' : BOARD[player.position]?.name || ''} · ${player.controller === 'BOT' ? 'Bot' : player.connected ? 'Terhubung' : 'Terputus'}`));
        const titles = (s.titles || []).filter((title) => title.ownerSeat === seat);
        if (!titles.length) modalBodyEl.append(text('p', 'Belum memiliki properti.', 'property-muted'));
        for (const title of titles) {
          const tile = BOARD[title.tileId];
          const row = button(`${tile.name} · ${title.mortgaged ? 'Digadaikan' : title.level === 5 ? 'Hotel' : tile.kind === 'property' ? `${title.level || 0} rumah` : tile.kind === 'station' ? 'Stasiun' : 'Utilitas'} · M ${money(tile.price)}`, () => {
            selectedTile = title.tileId; board?.setSelected(title.tileId); openModal = null; renderModalState(); renderTilePopover();
          }, 'property-asset-chip');
          row.style.borderLeftColor = tile.color;
          modalBodyEl.append(row);
        }
      }
    } else if (openModal === 'assets') {
      modalTitleEl.textContent = 'Kelola Aset Anda';
      renderAssetsInto(modalBodyEl);
    } else if (openModal === 'trade') {
      modalTitleEl.textContent = 'Perdagangan Privat';
      renderTradeInto(modalBodyEl);
    } else if (openModal === 'cards') {
      modalTitleEl.textContent = 'Kartu Terbuka';
      renderCardsInto(modalBodyEl);
    }
  }

  function owned(seat = client.privateState?.seat) {
    return BOARD.filter((t) => client.publicState?.titles?.find((v) => v.tileId === t.id)?.ownerSeat === seat);
  }

  function renderAssetsInto(container) {
    const p = client.privateState;
    const s = client.publicState;
    container.replaceChildren();
    const assets = owned();
    if (!assets.length) {
      container.append(text('p', 'Anda belum memiliki sertifikat properti.', 'property-muted'));
      return;
    }

    const chips = text('div', '', 'property-owned-chips');
    for (const t of assets) {
      const v = s?.titles?.find((item) => item.tileId === t.id);
      const chip = button(
        `${t.name}${v?.mortgaged ? ' (Gadai)' : v?.level === 5 ? ' ★' : v?.level ? ` (${v.level})` : ''}`,
        () => {
          selectedTarget = t.id;
          selectedTile = t.id;
          board?.setSelected(t.id);
          renderTilePopover();
          renderAssetsInto(container);
        },
        `property-asset-chip${(selectedTarget ?? assets[0].id) === t.id ? ' is-selected' : ''}`
      );
      chip.style.borderLeftColor = t.color;
      chips.append(chip);
    }
    container.append(chips);

    const activeId = assets.some((t) => t.id === selectedTarget) ? selectedTarget : assets[0].id;
    selectedTarget = activeId;

    const actions = [
      ['REQUEST_BUILD', '+ Rumah', 'HOUSE'],
      ['REQUEST_BUILD', '+ Hotel', 'HOTEL'],
      ['SELL_BUILDING', 'Jual bangunan'],
      ['LIQUIDATE_GROUP', 'Likuidasi kawasan'],
      ['MORTGAGE', 'Gadaikan'],
      ['UNMORTGAGE', 'Tebus gadai']
    ];
    const btnRow = text('div', '', 'property-asset-actions');
    for (const [type, label, kind] of actions) {
      if (!p?.legalActions?.includes(type)) continue;
      const btn = button(label, () => action(type, { tileId: activeId, ...(kind ? { kind } : {}) })());
      btn.disabled = !!s.pause || client.pending.size > 0 || client.status !== 'connected';
      btnRow.append(btn);
    }
    container.append(
      btnRow,
      text('small', 'Bangun merata dalam satu kawasan. Kawasan dengan bangunan tidak dapat digadaikan atau diperdagangkan.', 'property-muted')
    );
  }

  function renderTradeInto(container) {
    const p = client.privateState;
    const s = client.publicState;
    if (!p) {
      container.replaceChildren(text('p', 'Sinkronisasi kursi…', 'property-muted'));
      return;
    }
    const key = JSON.stringify([p.revision, p.pendingTrade, p.legalActions]);
    if (key === lastPrivateKey && container.childElementCount > 0) return;
    lastPrivateKey = key;
    container.replaceChildren();

    const pending = p.pendingTrade;
    if (pending) {
      const other = s.players.find((v) => v.seat === (pending.fromSeat === p.seat ? pending.toSeat : pending.fromSeat));
      const card = text('div', '', 'property-pending-trade');
      card.append(text('strong', `Tawaran #${pending.proposalId} · ${other?.name || 'Lawan'}${pending.isRescue ? ' · Penyelamatan utang' : ''}`));
      for (const [labelName, side] of [
        ['Ditawarkan pengirim', pending.terms.offer],
        ['Diminta dari penerima', pending.terms.request]
      ]) {
        card.append(
          text(
            'p',
            `${labelName}: kas ${money(side.cash)}; ${(side.titles || []).map((id) => tradeTitleDescription(id, side.mortgages)).join(', ') || 'tanpa tanah'}; ${(side.cards || []).join(', ') || 'tanpa kartu'}`
          )
        );
      }
      container.append(card);
    }

    const legal = p.legalActions || [];
    if (!legal.includes('OFFER_TRADE') && !legal.includes('COUNTER_TRADE')) {
      container.append(
        text(
          'small',
          pending ? 'Isi tawaran hanya terlihat oleh kedua peserta.' : 'Perdagangan tersedia saat giliran Anda atau ketika menyelesaikan utang.',
          'property-muted'
        )
      );
      return;
    }

    const targets = s.players.filter((v) => v.seat !== p.seat && v.status !== 'BANKRUPT');
    if (!targets.length) return;
    const target = select(
      'Lawan perdagangan',
      targets.map((v) => [v.seat, `P${v.seat + 1} · ${v.name}`]),
      pending ? (pending.fromSeat === p.seat ? pending.toSeat : pending.fromSeat) : targets[0].seat
    );
    target.input.disabled = Boolean(pending);
    container.append(target.wrap);

    const form = text('div', '', 'property-trade-form');
    container.append(form);

    const buildTerms = () => {
      form.replaceChildren();
      const other = Number(target.input.value);
      const ownSide = tradeSide('Anda memberikan', p.seat, p.heldCardIds || []);
      const otherSide = tradeSide('Anda menerima', other, []);
      form.append(ownSide.el, otherSide.el);
      const submit = button(
        pending ? 'Kirim tawaran balik' : 'Kirim tawaran',
        () => {
          if (!ownSide.valid() || !otherSide.valid()) return;
          const terms = { offer: ownSide.read(), request: otherSide.read() };
          action(pending ? 'COUNTER_TRADE' : 'OFFER_TRADE', { targetSeat: other, ...terms })();
        },
        'property-primary'
      );
      submit.disabled = !!s.pause || client.pending.size > 0 || client.status !== 'connected';
      form.append(
        submit,
        text('small', 'Gadai yang berpindah dikenai bunga. Pilih pertahankan atau tebus untuk setiap sertifikat gadai.', 'property-muted')
      );
    };
    target.input.addEventListener('change', buildTerms);
    buildTerms();
  }

  function renderCardsInto(container) {
    const s = client.publicState;
    container.replaceChildren();
    const cards = (s.revealedCards || []).filter(Boolean);
    if (!cards.length) {
      container.append(text('p', 'Kartu Kesempatan dan Dana Warga yang dibuka akan tampil di sini.', 'property-muted'));
      return;
    }
    const list = text('ul', '', 'property-card-list');
    for (const id of cards) {
      list.append(text('li', cardDescription(id)));
    }
    container.append(list);
  }

  function tradeSide(titleText, seat, cards) {
    const el = document.createElement('fieldset');
    el.append(text('legend', titleText));
    const cash = input('Kas', 'number', 0, { min: 0, step: 1 });
    el.append(cash.wrap);
    const titleChecks = [];
    for (const t of owned(seat)) {
      const v = client.publicState.titles.find((item) => item.tileId === t.id);
      const check = input(`${t.name}${v.mortgaged ? ' (gadai)' : ''}${v.level ? ' (ada bangunan)' : ''}`, 'checkbox', false);
      check.input.disabled = v.level > 0;
      el.append(check.wrap);
      let choice = null;
      if (v.mortgaged) {
        choice = select(`Gadai ${t.name}`, [['KEEP', 'Pertahankan + bunga'], ['REDEEM', 'Tebus saat diterima']], 'KEEP');
        el.append(choice.wrap);
      }
      titleChecks.push({ id: t.id, input: check.input, choice: choice?.input });
    }
    const cardChecks = [];
    for (const card of cards) {
      const c = input(`Kartu ${card}`, 'checkbox', false);
      el.append(c.wrap);
      cardChecks.push({ id: card, input: c.input });
    }
    let requestedCards = null;
    if (!cards.length && seat !== client.privateState.seat) {
      const c = input('ID kartu lawan (opsional, pisahkan koma)', 'text', '', { maxLength: 33, placeholder: 'K09, D05' });
      el.append(c.wrap);
      requestedCards = c.input;
    }
    return {
      el,
      valid: () => cash.input.reportValidity(),
      read: () => {
        const selectedTitles = titleChecks.filter((v) => v.input.checked);
        return {
          cash: Number(cash.input.value),
          titleIds: selectedTitles.map((v) => v.id),
          heldCardIds: requestedCards
            ? requestedCards.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 2)
            : cardChecks.filter((c) => c.input.checked).map((c) => c.id),
          mortgages: Object.fromEntries(selectedTitles.filter((v) => v.choice).map((v) => [v.id, v.choice.value]))
        };
      }
    };
  }

  function tick() {
    for (const e of root.querySelectorAll('[data-deadline]')) {
      const remaining = Math.max(0, Math.ceil((Number(e.dataset.deadline) - Date.now() - (client.timeOffset || 0)) / 1000));
      e.textContent = `${e.dataset.prefix || ''}${remaining} dtk`;
    }
  }

  const timer = setInterval(tick, 500);
  render();
  const resume = () => {
    render();
    if (client.session) {
      client.sync();
      return Promise.resolve(true);
    }
    return client.resume().catch((e) => showNotice(e?.message || String(e), true));
  };
  resume();

  return {
    client,
    resume,
    openSetup({ tab = 'create', initialCode: nextCode = '' } = {}) {
      if (typeof nextCode === 'string' && nextCode) {
        setupDraft.joinCode = nextCode.toUpperCase();
        if (jCodeInputEl) jCodeInputEl.value = setupDraft.joinCode;
      }
      if (stage !== 'setup') buildSetup();
      setSetupTab(nextCode ? 'join' : tab);
    },
    isGamePlaying: () => Boolean(client.publicState && !client.publicState.result),
    cleanup() {
      destroyed = true;
      cancelAnimationFrame(podDiceRaf);
      clearInterval(timer);
      board?.destroy();
      client.destroy();
      root.replaceChildren();
      root.classList.remove('property-module', 'is-play-mode');
      onPlayStateChange(false);
      boardCtx?.syncRoomChatUI?.();
    }
  };
}

import { mountServerBrowser } from './serverBrowser.js?v=3';
import { initializeSharedUi, refreshSharedSelects } from './uiComponents.js?v=2';
import { renderOnlineLobbyBanner } from '../../games/shared/onlineLobbyBanner.js?v=1';
import { CanvasBoard } from '../../games/meja-memori/canvasBoard.js?v=40';
import { LocalGameEngine } from '../../games/meja-memori/gameEngine.js?v=38';
import { MEJA_MEMORI_GAME_ID, OnlineClient } from '../../games/meja-memori/onlineClient.js?v=42';
import { SequenceCanvasGame } from '../../games/urut-kilat/sequenceGame.js?v=48';
import { SequenceOnlineClient, URUT_KILAT_GAME_ID } from '../../games/urut-kilat/onlineClient.js?v=5';
import { GAME_CATALOG } from '../../games/registry.js?v=2';
import { renderBoardJoinRequests, renderBoardLobbySeats } from '../../games/shared/boardLobbyUi.js?v=8';
import { UNO_COLOR_LABELS, UNO_GAME_ID, isPlayerPlaying } from '../../games/uno-klasik/engine.js?v=40';
import { UnoTableCanvas } from '../../games/uno-klasik/tableCanvas.js?v=40';
import { UnoLocalRunner } from '../../games/uno-klasik/localRunner.js?v=40';
import { UnoOnlineClient } from '../../games/uno-klasik/onlineClient.js?v=44';
import {
  DEFAULT_CARD_COUNT,
  DEFAULT_MULTI_PLAYERS,
  DEFAULT_PEEK_SECONDS,
  DEFAULT_TURN_SECONDS,
  PLAYER_PALETTES,
  normalizeCardCount,
  normalizeMaxPlayers,
  normalizePeekSeconds,
  normalizeTurnSeconds
} from '../shared/rules.js?v=39';
import { getSkillDef } from '../../games/meja-memori/skills.js?v=37';
import { sound } from './sound.js?v=46';
import { initMicroMotion, refreshMicroMotion, triggerCopyMorph } from './microMotion.js?v=2';
import { renderAllRuleVisuals, renderLandingCardVisuals } from './ruleCardsRenderer.js?v=44';
import { VoiceChatManager } from './voiceChat.js?v=5';
import { detectBackendTransport } from './wsClient.js';
import { isPropertyAvailable } from './propertyAvailability.js?v=1';

const CATUR_GAME_ID = 'catur';
const LUDO_GAME_ID = 'ludo-kayu';
const SNAKES_GAME_ID = 'ular-tangga';
const SAMBUNG_KATA_GAME_ID = 'sambung-kata';

let tournamentModule = null;
let caturModule = null;
let ludoModule = null;
let snakesModule = null;
let sambungKataModule = null;
let boardCtxRef = null;
let tournamentBridgeRef = null;
let tournamentLoadPromise = null;
let caturLoadPromise = null;
let ludoLoadPromise = null;
let snakesLoadPromise = null;
let sambungKataLoadPromise = null;
let globalServerBrowser = null;
let cancelGlobalJoin = null;
let propertyReady = false;
let propertyModule = null;
let propertyRoot = null;

async function openPropertyTable(optionsOrCode = '') {
  if (!propertyReady) return;
  const opts = typeof optionsOrCode === 'string'
    ? { tab: optionsOrCode ? 'join' : 'create', initialCode: optionsOrCode }
    : (optionsOrCode && typeof optionsOrCode === 'object' && !('target' in optionsOrCode)
      ? { tab: optionsOrCode.tab || 'create', initialCode: optionsOrCode.initialCode || '' }
      : { tab: 'create', initialCode: '' });
  try {
    await cleanupActiveSessions({ preserveProperty: true });
    if (!propertyRoot) {
      propertyRoot = document.createElement('section');
      propertyRoot.id = 'view-property';
      propertyRoot.className = 'desk-shell';
      propertyRoot.hidden = true;
      el.viewHub.parentElement.append(propertyRoot);
    }
    setView('property');
    if (!propertyModule) {
      propertyRoot.textContent = 'Menyiapkan Meja Properti…';
      const { mountPropertyModule } = await import('../../games/meja-properti/controller.js?v=11');
      propertyModule = await mountPropertyModule({
        root: propertyRoot,
        initialTab: opts.tab,
        initialCode: typeof opts.initialCode === 'string' ? opts.initialCode : '',
        boardCtx: boardCtxRef,
        onPlayStateChange: (playing) => {
          if (appState.view === 'property' || appState.view === 'property_play') {
            setView(playing ? 'property_play' : 'property');
          }
        },
        onExit: () => returnToHub()
      });
    } else if (propertyModule.openSetup && !propertyModule.client?.room && !propertyModule.client?.publicState) {
      propertyModule.openSetup(opts);
    } else propertyModule.resume?.();
  } catch (error) {
    returnToHub();
    showAlert(error.message || 'Meja Properti belum dapat dibuka. Silakan coba lagi.');
  }
}

async function initializePropertyCatalog() {
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const health = response.ok ? await response.json() : null;
    propertyReady = isPropertyAvailable(health);
    if (!propertyReady) return;
    const hubCard = document.createElement('article');
    hubCard.className = 'hub-game-card';
    hubCard.dataset.gameId = 'meja-properti';
    hubCard.innerHTML = `<div class="hub-card-inner"><span class="hub-card-badge is-live">Siap Main</span><div class="hub-card-art" aria-hidden="true"><canvas class="landing-card-canvas is-hub-canvas" data-landing-visual="property-board" width="132" height="108"></canvas></div><div class="hub-card-info"><h3>Meja Properti</h3><p>Jual beli kawasan &middot; 2-6 Orang</p></div><div class="hub-card-actions"><button type="button" id="hub-play-property-btn" class="hub-play-pill" aria-label="Buka Lobi Meja Properti"><svg width="16" height="16" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3 2L12 7L3 12V2Z" fill="currentColor" /></svg></button><div class="hub-room-links"><button type="button" id="hub-create-property-btn" class="hub-mini-link">Buat Room</button><span aria-hidden="true">&middot;</span><button type="button" id="hub-join-property-btn" class="hub-mini-link">Masuk Kode</button></div></div></div>`;
    hubCard.querySelector('#hub-play-property-btn')?.addEventListener('click', () => openPropertyTable({ tab: 'create' }));
    hubCard.querySelector('#hub-create-property-btn')?.addEventListener('click', () => openPropertyTable({ tab: 'create' }));
    hubCard.querySelector('#hub-join-property-btn')?.addEventListener('click', () => openPropertyTable({ tab: 'join' }));
    el.hubGamesGrid.append(hubCard);
    const popularGrid = document.querySelector('.pop-game-card')?.parentElement;
    if (popularGrid) {
      const card = document.createElement('article');
      card.className = 'pop-game-card';
      card.innerHTML = `<div class="pop-thumb is-property" aria-hidden="true"><span class="pop-seat-pill">2-6 Orang</span><canvas class="landing-card-canvas is-pop-thumb" data-landing-visual="property-board" width="176" height="96"></canvas></div><div class="pop-card-body"><div class="pop-card-meta"><strong>Meja Properti</strong><span>Beli kawasan &middot; Lelang &middot; Perdagangan</span><button type="button" id="catalog-join-property-btn" class="pop-sub-link">Gabung Kode Room</button></div><button type="button" id="catalog-play-property-btn" class="pop-go-btn" aria-label="Buka Meja Properti">&rarr;</button></div>`;
      card.querySelector('#catalog-join-property-btn')?.addEventListener('click', () => openPropertyTable({ tab: 'join' }));
      card.querySelector('#catalog-play-property-btn')?.addEventListener('click', () => openPropertyTable({ tab: 'create' }));
      popularGrid.append(card);
    }
    const navPropJoinBtn = document.getElementById('join-menu-property-btn');
    if (navPropJoinBtn) {
      navPropJoinBtn.hidden = false;
      navPropJoinBtn.addEventListener('click', () => {
        document.getElementById('join-room-menu')?.setAttribute('hidden', '');
        document.getElementById('join-room-menu-btn')?.setAttribute('aria-expanded', 'false');
        openPropertyTable({ tab: 'join' });
      });
    }
    const tabs = document.querySelector('[data-rules-tab="sambung-kata"]')?.parentElement;
    const panels = document.querySelector('[data-rules-panel="sambung-kata"]')?.parentElement;
    if (tabs && panels) {
      const tab = document.createElement('button');
      tab.type = 'button'; tab.className = 'rules-tab'; tab.dataset.rulesTab = 'meja-properti';
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', 'false'); tab.textContent = 'Meja Properti';
      tab.addEventListener('click', () => setRulesTab('meja-properti'));
      tabs.append(tab);
      const panel = document.createElement('div');
      panel.className = 'rules-panel'; panel.dataset.rulesPanel = 'meja-properti'; panel.hidden = true;
      panel.innerHTML = `<h3>Meja Properti</h3><p>Untuk 2 sampai 6 pemain online. Tuan rumah dapat mengisi kursi kosong dengan bot Mudah, Sedang, atau Sulit.</p><h4>Giliran dan kawasan</h4><p>Lempar dua dadu, lalu ikuti petak. Beli kawasan kosong atau tolak agar dilelang. Bayar sewa kawasan lawan. Urutan giliran ditampilkan di meja; nomor kursi tetap menjadi identitas pemain.</p><h4>Bangunan dan uang</h4><p>Lengkapi kelompok warna untuk membangun merata. Persediaan rumah dan hotel terbatas. Jual bangunan atau gadaikan properti saat perlu uang; tebus gadai beserta biayanya sebelum kembali menerima sewa.</p><h4>Lelang dan perdagangan</h4><p>Tawar atau lewat sesuai giliran lelang sebelum waktu habis. Ajukan pertukaran uang, properti, dan kartu keluar penjara kepada satu pemain. Syarat tawaran hanya terlihat oleh kedua pihak. Penerima dapat menerima, menolak, atau menawar balik.</p><h4>Penjara dan akhir permainan</h4><p>Pilih bayar, gunakan kartu yang dimiliki, atau coba dadu kembar. Selesaikan utang dengan aset atau perdagangan penyelamatan. Jika tidak mampu membayar, nyatakan bangkrut. Pemain terakhir yang bertahan menang.</p><p>Putus koneksi memberi masa sambung ulang. Waktu keputusan dan jeda ditampilkan berdasarkan jam server.</p>`;
      panels.append(panel);
    }
    renderLandingCardVisuals(document);
    applyHubFilter(appState.hubFilter);
    const params = new URLSearchParams(location.search);
    if (params.get('game') === 'meja-properti') {
      await openPropertyTable(sanitizeRoomCode(params.get('room') || ''));
    } else if (sessionStorage.getItem('meja-properti-session-v1')) {
      await openPropertyTable();
    }
  } catch { /* Katalog tetap berisi permainan yang tersedia jika pemeriksaan gagal. */ }
}

async function ensureTournamentModule() {
  if (tournamentModule) return tournamentModule;
  if (!tournamentLoadPromise) {
    tournamentLoadPromise = import('./tournament.js?v=14')
      .then((mod) => {
        if (!tournamentModule && tournamentBridgeRef) {
          tournamentModule = mod.initTournamentModule(tournamentBridgeRef);
        }
        return tournamentModule;
      })
      .finally(() => {
        tournamentLoadPromise = null;
      });
  }
  return tournamentLoadPromise;
}

async function ensureCaturModule() {
  if (caturModule) return caturModule;
  if (!caturLoadPromise) {
    caturLoadPromise = import('../../games/catur/controller.js?v=67')
      .then((mod) => {
        if (!caturModule && boardCtxRef) {
          caturModule = mod.initCaturModule(boardCtxRef);
        }
        return caturModule;
      })
      .finally(() => {
        caturLoadPromise = null;
      });
  }
  return caturLoadPromise;
}

async function ensureLudoModule() {
  if (ludoModule) return ludoModule;
  if (!ludoLoadPromise) {
    ludoLoadPromise = import('../../games/ludo-kayu/controller.js?v=65')
      .then((mod) => {
        if (!ludoModule && boardCtxRef) {
          ludoModule = mod.initLudoModule(boardCtxRef);
        }
        return ludoModule;
      })
      .finally(() => {
        ludoLoadPromise = null;
      });
  }
  return ludoLoadPromise;
}

async function ensureSnakesModule() {
  if (snakesModule) return snakesModule;
  if (!snakesLoadPromise) {
    snakesLoadPromise = import('../../games/ular-tangga/controller.js?v=62')
      .then((mod) => {
        if (!snakesModule && boardCtxRef) {
          snakesModule = mod.initUlarTanggaModule(boardCtxRef);
        }
        return snakesModule;
      })
      .finally(() => {
        snakesLoadPromise = null;
      });
  }
  return snakesLoadPromise;
}

async function ensureSambungKataModule() {
  if (sambungKataModule) return sambungKataModule;
  if (!sambungKataLoadPromise) {
    sambungKataLoadPromise = import('../../games/sambung-kata/controller.js?v=26')
      .then((mod) => {
        if (!sambungKataModule && boardCtxRef) {
          sambungKataModule = mod.initSambungKataModule(boardCtxRef);
        }
        return sambungKataModule;
      })
      .finally(() => {
        sambungKataLoadPromise = null;
      });
  }
  return sambungKataLoadPromise;
}

function readJsonStorage(key) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const BAR_COLORS = {
  peek: '#D99B26',
  low: '#9A332B'
};

const SEQ_PREVIEW_SWATCHES = [
  { fill: '#F5B83D', ink: '#1E140A' },
  { fill: '#1F6844', ink: '#FFFDF8' },
  { fill: '#275D85', ink: '#FFFDF8' },
  { fill: '#C6422C', ink: '#FFFDF8' },
  { fill: '#6B427B', ink: '#FFFDF8' },
  { fill: '#B66324', ink: '#FFFDF8' },
  { fill: '#2A7269', ink: '#FFFDF8' },
  { fill: '#8C3848', ink: '#FFFDF8' },
  { fill: '#475E2A', ink: '#FFFDF8' }
];

const el = {
  appShell: document.getElementById('app-shell'),
  mainTopbar: document.getElementById('main-topbar'),
  brandHomeBtn: document.getElementById('brand-home-btn'),
  siteNav: document.getElementById('site-nav'),
  headerJoinRoomBtn: document.getElementById('header-join-room-btn'),
  navQuickMemoryBtn: document.getElementById('nav-quick-memory-btn'),

  // Loading Overlay
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingTitle: document.getElementById('loading-title'),

  // Views
  viewLanding: document.getElementById('view-landing'),
  viewHub: document.getElementById('view-hub'),
  viewTournament: document.getElementById('view-tournament'),
  viewSetup: document.getElementById('view-setup'),
  viewLobby: document.getElementById('view-lobby'),
  viewPlay: document.getElementById('view-play'),
  viewSeqSetup: document.getElementById('view-seq-setup'),
  viewSeqLobby: document.getElementById('view-seq-lobby'),
  viewSeqPlay: document.getElementById('view-seq-play'),
  viewUnoSetup: document.getElementById('view-uno-setup'),
  viewUnoLobby: document.getElementById('view-uno-lobby'),
  viewUnoPlay: document.getElementById('view-uno-play'),
  viewCaturSetup: document.getElementById('view-catur-setup'),
  viewCaturLobby: document.getElementById('view-catur-lobby'),
  viewCaturPlay: document.getElementById('view-catur-play'),
  viewLudoSetup: document.getElementById('view-ludo-setup'),
  viewLudoLobby: document.getElementById('view-ludo-lobby'),
  viewLudoPlay: document.getElementById('view-ludo-play'),
  viewSnakesSetup: document.getElementById('view-snakes-setup'),
  viewSnakesLobby: document.getElementById('view-snakes-lobby'),
  viewSnakesPlay: document.getElementById('view-snakes-play'),
  viewSambungSetup: document.getElementById('view-sambung-setup'),
  viewSambungLobby: document.getElementById('view-sambung-lobby'),
  viewSambungPlay: document.getElementById('view-sambung-play'),

  // Landing elements
  heroOpenMemoryBtn: document.getElementById('hero-open-memory-btn'),
  catalogPlayMemoryBtn: document.getElementById('catalog-play-memory-btn'),
  catalogJoinRoomBtn: document.getElementById('catalog-join-room-btn'),
  catalogPlayUnoBtn: document.getElementById('catalog-play-uno-btn'),
  catalogPlayNoMercyBtn: document.getElementById('catalog-play-nomercy-btn'),
  catalogJoinNoMercyBtn: document.getElementById('catalog-join-nomercy-btn'),
  catalogJoinUnoBtn: document.getElementById('catalog-join-uno-btn'),
  catalogPlaySequenceBtn: document.getElementById('catalog-play-sequence-btn'),
  catalogPlayCaturBtn: document.getElementById('catalog-play-catur-btn'),
  catalogJoinCaturBtn: document.getElementById('catalog-join-catur-btn'),
  catalogPlayLudoBtn: document.getElementById('catalog-play-ludo-btn'),
  catalogJoinLudoBtn: document.getElementById('catalog-join-ludo-btn'),
  catalogPlaySnakesBtn: document.getElementById('catalog-play-snakes-btn'),
  catalogJoinSnakesBtn: document.getElementById('catalog-join-snakes-btn'),
  catalogPlaySambungBtn: document.getElementById('catalog-play-sambung-btn'),
  catalogJoinSambungBtn: document.getElementById('catalog-join-sambung-btn'),
  catalogOpenHubBtn: document.getElementById('catalog-open-hub-btn'),
  popularCarouselTrack: document.getElementById('popular-carousel-track'),
  popularCarouselDots: document.getElementById('popular-carousel-dots'),
  flowLocalBtn: document.getElementById('flow-local-btn'),
  flowOnlineBtn: document.getElementById('flow-online-btn'),
  // Arena Pilih Game (Hub) elements
  hubBackHomeBtn: document.getElementById('hub-back-home-btn'),
  hubFilterBar: document.getElementById('hub-filter-bar'),
  hubGamesGrid: document.getElementById('hub-games-grid'),
  hubCarouselPrevBtn: document.getElementById('hub-carousel-prev'),
  hubCarouselNextBtn: document.getElementById('hub-carousel-next'),
  hubPlayMemoryBtn: document.getElementById('hub-play-memory-btn'),
  hubCreateMemoryBtn: document.getElementById('hub-create-memory-btn'),
  hubJoinMemoryBtn: document.getElementById('hub-join-memory-btn'),
  hubPlayUnoBtn: document.getElementById('hub-play-uno-btn'),
  hubCreateUnoBtn: document.getElementById('hub-create-uno-btn'),
  hubJoinUnoBtn: document.getElementById('hub-join-uno-btn'),
  hubPlaySequenceBtn: document.getElementById('hub-play-sequence-btn'),
  hubPlayCaturBtn: document.getElementById('hub-play-catur-btn'),
  hubCreateCaturBtn: document.getElementById('hub-create-catur-btn'),
  hubJoinCaturBtn: document.getElementById('hub-join-catur-btn'),
  hubPlayLudoBtn: document.getElementById('hub-play-ludo-btn'),
  hubCreateLudoBtn: document.getElementById('hub-create-ludo-btn'),
  hubJoinLudoBtn: document.getElementById('hub-join-ludo-btn'),
  hubPlaySnakesBtn: document.getElementById('hub-play-snakes-btn'),
  hubCreateSnakesBtn: document.getElementById('hub-create-snakes-btn'),
  hubJoinSnakesBtn: document.getElementById('hub-join-snakes-btn'),
  hubPlaySambungBtn: document.getElementById('hub-play-sambung-btn'),
  hubCreateSambungBtn: document.getElementById('hub-create-sambung-btn'),
  hubJoinSambungBtn: document.getElementById('hub-join-sambung-btn'),

  // Global controls & modals
  mobileMenuToggleBtn: document.getElementById('mobile-menu-toggle-btn'),
  mobileNavBackdrop: document.getElementById('mobile-nav-backdrop'),
  mobileNavDrawer: document.getElementById('mobile-nav-drawer'),
  mobileNavCloseBtn: document.getElementById('mobile-nav-close-btn'),
  mobileNavLinks: Array.from(document.querySelectorAll('.mobile-nav-link')),
  mobileNavHubBtn: document.getElementById('mobile-nav-hub-btn'),
  mobileNavTournamentBtn: document.getElementById('mobile-nav-tournament-btn'),
  mobileNavSoundBtn: document.getElementById('mobile-nav-sound-btn'),
  globalSfxVolume: document.getElementById('global-sfx-volume'),
  globalReducedMotion: document.getElementById('global-reduced-motion'),

  soundToggleBtn: document.getElementById('sound-toggle-btn'),
  playSoundBtn: document.getElementById('play-sound-btn'),
  footerRulesBtn: document.getElementById('footer-rules-btn'),
  playRulesBtn: document.getElementById('play-rules-btn'),
  rulesModal: document.getElementById('rules-modal'),
  rulesCloseBtn: document.getElementById('rules-close-btn'),

  globalAlert: document.getElementById('global-alert'),
  globalAlertText: document.getElementById('global-alert-text'),
  globalAlertClose: document.getElementById('global-alert-close'),

  // Meja Memori Setup
  setupBackLandingBtn: document.getElementById('setup-back-landing-btn'),
  modeTabs: Array.from(document.querySelectorAll('#view-setup .mode-tab')),
  memorySetupGrid: document.getElementById('memory-setup-grid'),
  memoryLeftPane: document.getElementById('memory-left-pane'),
  memoryConfigPane: document.getElementById('memory-config-pane'),
  localModeTitle: document.getElementById('local-mode-title'),
  localModeDesc: document.getElementById('local-mode-desc'),

  setupCardGrid: document.getElementById('setup-card-grid'),
  setupCardSlider: document.getElementById('setup-card-slider'),
  setupCardNumber: document.getElementById('setup-card-number'),
  setupGridSummary: document.getElementById('setup-grid-summary'),
  setupSummaryCards: document.getElementById('setup-summary-cards'),

  setupPeekGrid: document.getElementById('setup-peek-grid'),
  setupPeekSlider: document.getElementById('setup-peek-slider'),
  setupPeekNumber: document.getElementById('setup-peek-number'),
  setupPeekSummary: document.getElementById('setup-peek-summary'),

  setupTurnGrid: document.getElementById('setup-turn-grid'),
  setupTurnSlider: document.getElementById('setup-turn-slider'),
  setupTurnNumber: document.getElementById('setup-turn-number'),
  setupTurnSummary: document.getElementById('setup-turn-summary'),

  setupSkillsToggle: document.getElementById('setup-skills-toggle'),
  setupSummaryTimers: document.getElementById('setup-summary-timers'),
  setupSummarySkills: document.getElementById('setup-summary-skills'),

  localSetupForm: document.getElementById('local-setup-form'),
  localPlayerCountWrap: document.getElementById('local-player-count-wrap'),
  localPlayerCountGrid: document.getElementById('local-player-count-grid'),
  localNamesGrid: document.getElementById('local-names-grid'),
  labelP1Name: document.getElementById('label-p1-name'),
  inputP1Name: document.getElementById('input-p1-name'),
  fieldP2Wrap: document.getElementById('field-p2-wrap'),
  inputP2Name: document.getElementById('input-p2-name'),
  fieldP3Wrap: document.getElementById('field-p3-wrap'),
  inputP3Name: document.getElementById('input-p3-name'),
  fieldP4Wrap: document.getElementById('field-p4-wrap'),
  inputP4Name: document.getElementById('input-p4-name'),

  onlineSetupWrap: document.getElementById('online-setup-wrap'),
  onlineMaxPlayersGrid: document.getElementById('online-max-players-grid'),
  createRoomForm: document.getElementById('create-room-form'),
  inputHostName: document.getElementById('input-host-name'),
  createRoomSummary: document.getElementById('create-room-summary'),
  createRoomBtn: document.getElementById('create-room-btn'),
  switchToJoinRoomBtn: document.getElementById('switch-to-join-room-btn'),
  memVisibilityGrid: document.getElementById('mem-visibility-grid'),

  joinRoomStage: document.getElementById('join-room-stage'),
  joinRoomForm: document.getElementById('join-room-form'),
  inputGuestName: document.getElementById('input-guest-name'),
  inputRoomCode: document.getElementById('input-room-code'),
  joinRoomBtn: document.getElementById('join-room-btn'),
  switchToCreateRoomBtn: document.getElementById('switch-to-create-room-btn'),

  memBrowseStage: document.getElementById('mem-browse-stage'),
  memBrowseRefreshBtn: document.getElementById('mem-browse-refresh-btn'),
  memBrowseGuestName: document.getElementById('mem-browse-guest-name'),
  memRequestWaitCard: document.getElementById('mem-request-wait-card'),
  memRequestWaitDetail: document.getElementById('mem-request-wait-detail'),
  memRequestCancelBtn: document.getElementById('mem-request-cancel-btn'),
  memServerList: document.getElementById('mem-server-list'),

  // Online Lobby
  lobbyRoomCode: document.getElementById('lobby-room-code'),
  copyCodeBtn: document.getElementById('copy-code-btn'),
  copyLinkBtn: document.getElementById('copy-link-btn'),
  lobbyMaxPlayersGrid: document.getElementById('lobby-max-players-grid'),
  lobbyVisibilityGrid: document.getElementById('lobby-visibility-grid'),
  lobbyJoinRequestsWrap: document.getElementById('lobby-join-requests-wrap'),
  lobbyRequestsCount: document.getElementById('lobby-requests-count'),
  lobbyJoinRequestsList: document.getElementById('lobby-join-requests-list'),
  lobbyPlayersGrid: document.getElementById('lobby-players-grid'),
  lobbyCardGrid: document.getElementById('lobby-card-grid'),
  lobbyCardSlider: document.getElementById('lobby-card-slider'),
  lobbyCardNumber: document.getElementById('lobby-card-number'),
  lobbyConfigHint: document.getElementById('lobby-config-hint'),
  lobbyPeekGrid: document.getElementById('lobby-peek-grid'),
  lobbyPeekSlider: document.getElementById('lobby-peek-slider'),
  lobbyPeekNumber: document.getElementById('lobby-peek-number'),
  lobbyPeekHint: document.getElementById('lobby-peek-hint'),
  lobbyTurnGrid: document.getElementById('lobby-turn-grid'),
  lobbyTurnSlider: document.getElementById('lobby-turn-slider'),
  lobbyTurnNumber: document.getElementById('lobby-turn-number'),
  lobbyTurnHint: document.getElementById('lobby-turn-hint'),
  lobbySkillsToggle: document.getElementById('lobby-skills-toggle'),
  lobbySkillsHint: document.getElementById('lobby-skills-hint'),
  lobbyLeaveBtn: document.getElementById('lobby-leave-btn'),
  lobbyWaitNote: document.getElementById('lobby-wait-note'),
  lobbyStartBtn: document.getElementById('lobby-start-btn'),

  // Meja Memori Play HUD
  memPlayMenuToggle: document.getElementById('mem-play-menu-toggle'),
  memPlayMenuList: document.getElementById('mem-play-menu-list'),
  memFullscreenBtn: document.getElementById('mem-fullscreen-btn'),
  memPlayChatBtn: document.getElementById('mem-play-chat-btn'),
  hudSolo: document.getElementById('hud-solo'),
  soloScore: document.getElementById('solo-score'),
  soloPairs: document.getElementById('solo-pairs'),
  soloMoves: document.getElementById('solo-moves'),
  soloTime: document.getElementById('solo-time'),
  soloStreak: document.getElementById('solo-streak'),

  hudDuel: document.getElementById('hud-duel'),
  hudMultiPlayers: document.getElementById('hud-multi-players'),
  turnSpotlight: document.getElementById('turn-spotlight'),
  duelStatusText: document.getElementById('duel-status-text'),
  duelStreakText: document.getElementById('duel-streak-text'),
  activeBuffs: document.getElementById('active-buffs'),

  skillDockWrap: document.getElementById('skill-dock-wrap'),
  skillOwnerLabel: document.getElementById('skill-owner-label'),
  skillDock: document.getElementById('skill-dock'),

  peekPill: document.getElementById('peek-pill'),
  peekPillText: document.getElementById('peek-pill-text'),
  peekSkipBtn: document.getElementById('peek-skip-btn'),

  turnTimerPill: document.getElementById('turn-timer-pill'),
  turnTimerText: document.getElementById('turn-timer-text'),

  canvas: document.getElementById('memory-canvas'),
  tableCallout: document.getElementById('table-callout'),
  tableCalloutText: document.getElementById('table-callout-text'),
  memJoinWaitCard: document.getElementById('mem-join-wait-card'),
  memJoinWaitDetail: document.getElementById('mem-join-wait-detail'),
  memJoinCancelBtn: document.getElementById('mem-join-cancel-btn'),
  memPlayJoinReqBar: document.getElementById('mem-play-join-req-bar'),
  playModeInfo: document.getElementById('play-mode-info'),
  onlineConnInfo: document.getElementById('online-conn-info'),
  playSurrenderBtn: document.getElementById('play-surrender-btn'),
  playRestartBtn: document.getElementById('play-restart-btn'),
  playMenuBtn: document.getElementById('play-menu-btn'),

  // Surrender Modal
  surrenderModal: document.getElementById('surrender-modal'),
  surrenderTitle: document.getElementById('surrender-title'),
  surrenderDesc: document.getElementById('surrender-desc'),
  surrenderCancelBtn: document.getElementById('surrender-cancel-btn'),
  surrenderConfirmBtn: document.getElementById('surrender-confirm-btn'),

  // Meja Memori Result Modal
  resultModal: document.getElementById('result-modal'),
  resultTitle: document.getElementById('result-title'),
  resultSubtitle: document.getElementById('result-subtitle'),
  resultSummary: document.getElementById('result-summary'),
  resultCardConfig: document.getElementById('result-card-config'),
  resultCardGrid: document.getElementById('result-card-grid'),
  resultCardSlider: document.getElementById('result-card-slider'),
  resultCardNumber: document.getElementById('result-card-number'),
  resultGridHint: document.getElementById('result-grid-hint'),
  resultPeekGrid: document.getElementById('result-peek-grid'),
  resultPeekSlider: document.getElementById('result-peek-slider'),
  resultPeekNumber: document.getElementById('result-peek-number'),
  resultPeekHint: document.getElementById('result-peek-hint'),
  resultTurnGrid: document.getElementById('result-turn-grid'),
  resultTurnSlider: document.getElementById('result-turn-slider'),
  resultTurnNumber: document.getElementById('result-turn-number'),
  resultTurnHint: document.getElementById('result-turn-hint'),
  resultOnlineNote: document.getElementById('result-online-note'),
  resultMenuBtn: document.getElementById('result-menu-btn'),
  resultRematchBtn: document.getElementById('result-rematch-btn'),

  // Urut Kilat Setup & Play
  seqBackLandingBtn: document.getElementById('seq-back-landing-btn'),
  seqModeTabs: Array.from(document.querySelectorAll('#view-seq-setup .mode-tab')),
  seqSetupForm: document.getElementById('seq-setup-form'),
  seqPlayerCountWrap: document.getElementById('seq-player-count-wrap'),
  seqPlayerCountGrid: document.getElementById('seq-player-count-grid'),
  seqNamesGrid: document.getElementById('seq-names-grid'),
  seqLabelP1: document.getElementById('seq-label-p1'),
  seqP1Name: document.getElementById('seq-p1-name'),
  seqP2Wrap: document.getElementById('seq-p2-wrap'),
  seqP2Name: document.getElementById('seq-p2-name'),
  seqP3Wrap: document.getElementById('seq-p3-wrap'),
  seqP3Name: document.getElementById('seq-p3-name'),
  seqP4Wrap: document.getElementById('seq-p4-wrap'),
  seqP4Name: document.getElementById('seq-p4-name'),
  seqTileGrid: document.getElementById('seq-tile-grid'),
  seqSpeedGrid: document.getElementById('seq-speed-grid'),
  seqMiniBoardPreview: document.getElementById('seq-mini-board-preview'),
  seqSummaryTiles: document.getElementById('seq-summary-tiles'),
  seqSummarySpeed: document.getElementById('seq-summary-speed'),
  seqSummaryLives: document.getElementById('seq-summary-lives'),
  seqSetupFormTitle: document.getElementById('seq-setup-form-title'),
  seqVisibilityField: document.getElementById('seq-visibility-field'),
  seqVisibilityGrid: document.getElementById('seq-visibility-grid'),
  seqCreateBtn: document.getElementById('seq-create-btn'),
  seqOnlineEntry: document.getElementById('seq-online-entry'),
  seqJoinForm: document.getElementById('seq-join-form'),
  seqJoinCode: document.getElementById('seq-join-code'),
  seqJoinBtn: document.getElementById('seq-join-btn'),
  seqJoinWait: document.getElementById('seq-join-wait'),
  seqJoinWaitDetail: document.getElementById('seq-join-wait-detail'),
  seqJoinCancel: document.getElementById('seq-join-cancel'),
  seqRoomList: document.getElementById('seq-room-list'),
  seqRefreshRooms: document.getElementById('seq-refresh-rooms'),
  seqListWait: document.getElementById('seq-list-wait'),
  seqListWaitDetail: document.getElementById('seq-list-wait-detail'),
  seqListCancel: document.getElementById('seq-list-cancel'),
  seqRoomConnection: document.getElementById('seq-room-connection'),
  seqRoomRules: document.getElementById('seq-room-rules'),
  seqRoomSeats: document.getElementById('seq-room-seats'),
  seqRoomRequests: document.getElementById('seq-room-requests'),
  seqRoomRequestList: document.getElementById('seq-room-request-list'),
  seqRoomCode: document.getElementById('seq-room-code'),
  seqRoomNote: document.getElementById('seq-room-note'),
  seqRoomReadyBtn: document.getElementById('seq-room-ready-btn'),
  seqRoomStartBtn: document.getElementById('seq-room-start-btn'),
  seqCopyInviteBtn: document.getElementById('seq-copy-invite-btn'),
  seqLeaveRoomBtn: document.getElementById('seq-leave-room-btn'),

  seqCanvas: document.getElementById('sequence-canvas'),
  seqPlayMeta: document.getElementById('seq-play-meta'),
  seqHudSolo: document.getElementById('seq-hud-solo'),
  seqSoloScore: document.getElementById('seq-solo-score'),
  seqSoloLen: document.getElementById('seq-solo-len'),
  seqSoloRound: document.getElementById('seq-solo-round'),
  seqHudMulti: document.getElementById('seq-hud-multi'),
  seqTurnSpotlight: document.getElementById('seq-turn-spotlight'),
  seqStatusTitle: document.getElementById('seq-status-title'),
  seqStatusSub: document.getElementById('seq-status-sub'),
  seqSurrenderBtn: document.getElementById('seq-surrender-btn'),
  seqRestartBtn: document.getElementById('seq-restart-btn'),
  seqMenuBtn: document.getElementById('seq-menu-btn'),
  seqCatalogBtn: document.getElementById('seq-catalog-btn'),
  seqPlayMenuToggle: document.getElementById('seq-play-menu-toggle'),
  seqPlayMenuList: document.getElementById('seq-play-menu-list'),
  seqFullscreenBtn: document.getElementById('seq-fullscreen-btn'),

  seqResultModal: document.getElementById('seq-result-modal'),
  seqResultTitle: document.getElementById('seq-result-title'),
  seqResultSubtitle: document.getElementById('seq-result-subtitle'),
  seqResultSummary: document.getElementById('seq-result-summary'),
  seqResultCatalogBtn: document.getElementById('seq-result-catalog-btn'),
  seqResultRematchBtn: document.getElementById('seq-result-rematch-btn'),

  // UNO Klasik Setup, Lobby, Play & Modals
  unoBackHubBtn: document.getElementById('uno-back-hub-btn'),
  unoModeTabs: Array.from(document.querySelectorAll('#view-uno-setup .mode-tab')),
  unoSetupGrid: document.getElementById('uno-setup-grid'),
  unoLocalForm: document.getElementById('uno-local-form'),
  unoLocalModeGrid: document.getElementById('uno-local-mode-grid'),
  unoLocalPlayerFields: document.getElementById('uno-local-player-fields'),
  unoLocalP1Label: document.getElementById('uno-local-p1-label'),
  unoSetupModeTitle: document.getElementById('uno-setup-mode-title'),
  unoSetupModeDesc: document.getElementById('uno-setup-mode-desc'),
  unoStartLocalBtn: document.getElementById('uno-start-solo-btn'),
  unoJumpInCard: document.getElementById('uno-jump-in-card'),
  unoJumpInToggle: document.getElementById('uno-jump-in-toggle'),
  unoSevenSwapCard: document.getElementById('uno-seven-swap-card'),
  unoSevenSwapToggle: document.getElementById('uno-seven-swap-toggle'),
  unoLobbyJumpInToggle: document.getElementById('uno-lobby-jump-in-toggle'),
  unoLobbySevenSwapCard: document.getElementById('uno-lobby-seven-swap-card'),
  unoLobbySevenSwapToggle: document.getElementById('uno-lobby-seven-swap-toggle'),
  unoHandoffDialog: document.getElementById('uno-handoff-dialog'),
  unoHandoffMessage: document.getElementById('uno-handoff-message'),
  unoHandoffReveal: document.getElementById('uno-handoff-reveal'),
  unoHandoffExit: document.getElementById('uno-handoff-exit'),
  unoSevenSwapDialog: document.getElementById('uno-seven-swap-dialog'),
  unoSevenSwapTargets: document.getElementById('uno-seven-swap-targets'),
  unoSevenSwapCancel: document.getElementById('uno-seven-swap-cancel'),
  unoSeatCountGrid: document.getElementById('uno-seat-count-grid'),
  unoInputP1Name: document.getElementById('uno-input-p1-name'),
  unoSummaryVariant: document.getElementById('uno-summary-variant'),
  unoSummaryHand: document.getElementById('uno-summary-hand'),
  unoSummaryFinish: document.getElementById('uno-summary-finish'),
  unoSummaryMode: document.getElementById('uno-summary-mode'),
  unoSummaryWd4Row: document.getElementById('uno-summary-wd4-row'),
  unoSummaryWd4: document.getElementById('uno-summary-wd4'),
  unoSummaryStack: document.getElementById('uno-summary-stack'),

  unoCreateWrap: document.getElementById('uno-create-wrap'),
  unoCreateForm: document.getElementById('uno-create-form'),
  unoOnlineSeatsGrid: document.getElementById('uno-online-seats-grid'),
  unoInputHostName: document.getElementById('uno-input-host-name'),
  unoVisibilityGrid: document.getElementById('uno-visibility-grid'),
  unoBotsToggle: document.getElementById('uno-bots-toggle'),
  unoCreateSummary: document.getElementById('uno-create-summary'),
  unoCreateRoomBtn: document.getElementById('uno-create-room-btn'),
  unoSwitchToJoinBtn: document.getElementById('uno-switch-to-join-btn'),

  unoVariantHint: document.getElementById('uno-variant-hint'),
  unoVariantGrid: document.getElementById('uno-variant-grid'),
  unoModeGuide: document.getElementById('uno-mode-guide'),
  unoGuideRulesBtn: document.getElementById('uno-guide-rules-btn'),
  unoGuideTitle: document.getElementById('uno-guide-title'),
  unoGuideBadge: document.getElementById('uno-guide-badge'),
  unoGuideChips: document.getElementById('uno-guide-chips'),
  unoGuideList: document.getElementById('uno-guide-list'),
  unoHandGrid: document.getElementById('uno-hand-grid'),
  unoHandSlider: document.getElementById('uno-hand-slider'),
  unoHandNumber: document.getElementById('uno-hand-number'),
  unoHandSummary: document.getElementById('uno-hand-summary'),
  unoDeckCard: document.getElementById('uno-deck-card'),
  unoDeckGrid: document.getElementById('uno-deck-grid'),
  unoMercyCard: document.getElementById('uno-mercy-card'),
  unoMercyGrid: document.getElementById('uno-mercy-grid'),
  unoMercySlider: document.getElementById('uno-mercy-slider'),
  unoMercyNumber: document.getElementById('uno-mercy-number'),
  unoMercySummary: document.getElementById('uno-mercy-summary'),
  unoPlusScaleCard: document.getElementById('uno-plus-scale-card'),
  unoPlusScaleSummary: document.getElementById('uno-plus-scale-summary'),
  unoPlusScaleGrid: document.getElementById('uno-plus-scale-grid'),
  unoFinishGrid: document.getElementById('uno-finish-grid'),
  unoModeGrid: document.getElementById('uno-mode-grid'),
  unoModePointsLabel: document.getElementById('uno-mode-points-label'),
  unoPointTargetCard: document.getElementById('uno-point-target-card'),
  unoPointTargetGrid: document.getElementById('uno-point-target-grid'),
  unoTurnGrid: document.getElementById('uno-turn-grid'),
  unoWd4Card: document.getElementById('uno-wd4-card'),
  unoWd4Grid: document.getElementById('uno-wd4-grid'),
  unoDrawModeCard: document.getElementById('uno-draw-mode-card'),
  unoDrawModeGrid: document.getElementById('uno-draw-mode-grid'),
  unoOpeningCard: document.getElementById('uno-opening-card'),
  unoOpeningGrid: document.getElementById('uno-opening-grid'),
  unoPenaltyCard: document.getElementById('uno-penalty-card'),
  unoPenaltyGrid: document.getElementById('uno-penalty-grid'),
  unoStackCard: document.getElementById('uno-stack-card'),
  unoStackToggle: document.getElementById('uno-stack-toggle'),
  uno07Card: document.getElementById('uno-07-card'),
  uno07Toggle: document.getElementById('uno-07-toggle'),
  unoStackRuleCard: document.getElementById('uno-stack-rule-card'),
  unoStackRuleGrid: document.getElementById('uno-stack-rule-grid'),
  unoStackCapCard: document.getElementById('uno-stack-cap-card'),
  unoStackCapGrid: document.getElementById('uno-stack-cap-grid'),

  unoJoinStage: document.getElementById('uno-join-stage'),
  unoJoinForm: document.getElementById('uno-join-form'),
  unoInputGuestName: document.getElementById('uno-input-guest-name'),
  unoInputRoomCode: document.getElementById('uno-input-room-code'),
  unoJoinRoomBtn: document.getElementById('uno-join-room-btn'),
  unoSwitchToCreateBtn: document.getElementById('uno-switch-to-create-btn'),
  unoJoinWaitCard: document.getElementById('uno-join-wait-card'),
  unoJoinWaitDetail: document.getElementById('uno-join-wait-detail'),
  unoJoinCancelBtn: document.getElementById('uno-join-cancel-btn'),

  unoBrowseStage: document.getElementById('uno-browse-stage'),
  unoBrowseRefreshBtn: document.getElementById('uno-browse-refresh-btn'),
  unoBrowseGuestName: document.getElementById('uno-browse-guest-name'),
  unoRequestWaitCard: document.getElementById('uno-request-wait-card'),
  unoRequestWaitDetail: document.getElementById('uno-request-wait-detail'),
  unoRequestCancelBtn: document.getElementById('uno-request-cancel-btn'),
  unoServerList: document.getElementById('uno-server-list'),

  unoLobbyCode: document.getElementById('uno-lobby-code'),
  unoLobbySeatPill: document.getElementById('uno-lobby-seat-pill'),
  unoLobbyRulePill: document.getElementById('uno-lobby-rule-pill'),
  unoCopyCodeBtn: document.getElementById('uno-copy-code-btn'),
  unoCopyLinkBtn: document.getElementById('uno-copy-link-btn'),
  unoLobbyMaxPlayers: document.getElementById('uno-lobby-max-players'),
  unoLobbyVisibilityGrid: document.getElementById('uno-lobby-visibility-grid'),
  unoLobbyJoinRequestsWrap: document.getElementById('uno-lobby-join-requests-wrap'),
  unoLobbyRequestsCount: document.getElementById('uno-lobby-requests-count'),
  unoLobbyJoinRequestsList: document.getElementById('uno-lobby-join-requests-list'),
  unoLobbyPlayers: document.getElementById('uno-lobby-players'),
  unoLobbyLeaveBtn: document.getElementById('uno-lobby-leave-btn'),
  unoLobbyWaitNote: document.getElementById('uno-lobby-wait-note'),
  unoLobbyReadyBtn: document.getElementById('uno-lobby-ready-btn'),
  unoLobbyStartBtn: document.getElementById('uno-lobby-start-btn'),
  unoLobbyVariantHint: document.getElementById('uno-lobby-variant-hint'),
  unoLobbyVariantGrid: document.getElementById('uno-lobby-variant-grid'),
  unoLobbyModeGuide: document.getElementById('uno-lobby-mode-guide'),
  unoLobbyGuideRulesBtn: document.getElementById('uno-lobby-guide-rules-btn'),
  unoLobbyGuideTitle: document.getElementById('uno-lobby-guide-title'),
  unoLobbyGuideBadge: document.getElementById('uno-lobby-guide-badge'),
  unoLobbyGuideChips: document.getElementById('uno-lobby-guide-chips'),
  unoLobbyGuideList: document.getElementById('uno-lobby-guide-list'),
  unoLobbyHandGrid: document.getElementById('uno-lobby-hand-grid'),
  unoLobbyHandSlider: document.getElementById('uno-lobby-hand-slider'),
  unoLobbyHandNumber: document.getElementById('uno-lobby-hand-number'),
  unoLobbyHandSummary: document.getElementById('uno-lobby-hand-summary'),
  unoLobbyDeckCard: document.getElementById('uno-lobby-deck-card'),
  unoLobbyDeckGrid: document.getElementById('uno-lobby-deck-grid'),
  unoLobbyMercyCard: document.getElementById('uno-lobby-mercy-card'),
  unoLobbyMercyGrid: document.getElementById('uno-lobby-mercy-grid'),
  unoLobbyMercySlider: document.getElementById('uno-lobby-mercy-slider'),
  unoLobbyMercyNumber: document.getElementById('uno-lobby-mercy-number'),
  unoLobbyMercySummary: document.getElementById('uno-lobby-mercy-summary'),
  unoLobbyPlusScaleCard: document.getElementById('uno-lobby-plus-scale-card'),
  unoLobbyPlusScaleSummary: document.getElementById('uno-lobby-plus-scale-summary'),
  unoLobbyPlusScaleGrid: document.getElementById('uno-lobby-plus-scale-grid'),
  unoLobbyFinishGrid: document.getElementById('uno-lobby-finish-grid'),
  unoLobbyModeGrid: document.getElementById('uno-lobby-mode-grid'),
  unoLobbyPointsBtn: document.getElementById('uno-lobby-points-btn'),
  unoLobbyPointTargetCard: document.getElementById('uno-lobby-point-target-card'),
  unoLobbyPointTargetGrid: document.getElementById('uno-lobby-point-target-grid'),
  unoLobbyTurnGrid: document.getElementById('uno-lobby-turn-grid'),
  unoLobbyWd4Card: document.getElementById('uno-lobby-wd4-card'),
  unoLobbyWd4Grid: document.getElementById('uno-lobby-wd4-grid'),
  unoLobbyDrawModeCard: document.getElementById('uno-lobby-draw-mode-card'),
  unoLobbyDrawModeGrid: document.getElementById('uno-lobby-draw-mode-grid'),
  unoLobbyOpeningCard: document.getElementById('uno-lobby-opening-card'),
  unoLobbyOpeningGrid: document.getElementById('uno-lobby-opening-grid'),
  unoLobbyPenaltyCard: document.getElementById('uno-lobby-penalty-card'),
  unoLobbyPenaltyGrid: document.getElementById('uno-lobby-penalty-grid'),
  unoLobbyStackCard: document.getElementById('uno-lobby-stack-card'),
  unoLobbyStackToggle: document.getElementById('uno-lobby-stack-toggle'),
  unoLobby07Card: document.getElementById('uno-lobby-07-card'),
  unoLobby07Toggle: document.getElementById('uno-lobby-07-toggle'),
  unoLobbyStackRuleCard: document.getElementById('uno-lobby-stack-rule-card'),
  unoLobbyStackRuleGrid: document.getElementById('uno-lobby-stack-rule-grid'),
  unoLobbyStackCapCard: document.getElementById('uno-lobby-stack-cap-card'),
  unoLobbyStackCapGrid: document.getElementById('uno-lobby-stack-cap-grid'),
  unoLobbyBotsToggle: document.getElementById('uno-lobby-bots-toggle'),
  unoLobbySpectateBanner: document.getElementById('uno-lobby-spectate-banner'),
  unoLobbySpectateBtn: document.getElementById('uno-lobby-spectate-btn'),
  unoLobbyMobileSettingsBtn: document.getElementById('uno-lobby-mobile-settings-btn'),
  unoLobbyConfigPane: document.getElementById('uno-lobby-config-pane'),
  unoLobbyConfigBackdrop: document.getElementById('uno-lobby-config-backdrop'),
  unoLobbyConfigCloseBtn: document.getElementById('uno-lobby-config-close-btn'),
  unoLobbyLockNotice: document.getElementById('uno-lobby-lock-notice'),
  unoLockNotice: document.getElementById('uno-lock-notice'),
  lobbySpectateBanner: document.getElementById('lobby-spectate-banner'),
  lobbySpectateBtn: document.getElementById('lobby-spectate-btn'),

  unoPlayTitle: document.querySelector('#view-uno-play .play-title'),
  unoPlayMeta: document.getElementById('uno-play-meta'),
  unoHudPlayers: document.getElementById('uno-hud-players'),
  unoConnInfo: document.getElementById('uno-conn-info'),
  unoPlayMenuToggle: document.getElementById('uno-play-menu-toggle'),
  unoPlayMenuList: document.getElementById('uno-play-menu-list'),
  unoFullscreenBtn: document.getElementById('uno-fullscreen-btn'),
  unoPlayChatBtn: document.getElementById('uno-play-chat-btn'),
  unoSurrenderBtn: document.getElementById('uno-surrender-btn'),
  unoRestartBtn: document.getElementById('uno-restart-btn'),
  unoMenuBtn: document.getElementById('uno-menu-btn'),
  unoSoundBtn: document.getElementById('uno-sound-btn'),
  unoRulesBtn: document.getElementById('uno-rules-btn'),
  unoCanvas: document.getElementById('uno-canvas'),
  unoCallout: document.getElementById('uno-callout'),
  unoCalloutText: document.getElementById('uno-callout-text'),
  unoPlayJoinReqBar: document.getElementById('uno-play-join-req-bar'),
  unoEmoteToggleBtn: document.getElementById('uno-emote-toggle-btn'),
  unoEmotePicker: document.getElementById('uno-emote-picker'),
  unoInlineChatWrap: document.getElementById('uno-inline-chat-wrap'),
  unoInlineChatForm: document.getElementById('uno-inline-chat-form'),
  unoInlineChatInput: document.getElementById('uno-inline-chat-input'),
  unoInlineChatSend: document.getElementById('uno-inline-chat-send'),
  unoInlineChatLogBtn: document.getElementById('uno-inline-chat-log-btn'),
  unoLiveRegion: document.getElementById('uno-live-region'),
  unoViewerProfile: document.getElementById('uno-viewer-profile'),
  unoViewerTimerRing: document.getElementById('uno-viewer-timer-ring'),
  unoViewerAvatarBadge: document.getElementById('uno-viewer-avatar-badge'),
  unoViewerTimerBadge: document.getElementById('uno-viewer-timer-badge'),
  unoViewerName: document.getElementById('uno-viewer-name'),
  unoViewerMercyChip: document.getElementById('uno-viewer-mercy-chip'),
  unoViewerWinChip: document.getElementById('uno-viewer-win-chip'),
  unoDrawBtn: document.getElementById('uno-draw-btn'),
  unoPlayDrawnBtn: document.getElementById('uno-play-drawn-btn'),
  unoKeepDrawnBtn: document.getElementById('uno-keep-drawn-btn'),
  unoCallBtn: document.getElementById('uno-call-btn'),
  unoCatchBtn: document.getElementById('uno-catch-btn'),

  unoColorModal: document.getElementById('uno-color-modal'),
  unoColorPrompt: document.getElementById('uno-color-prompt'),
  unoChallengeModal: document.getElementById('uno-challenge-modal'),
  unoChallengeDesc: document.getElementById('uno-challenge-desc'),
  unoChallengeAcceptBtn: document.getElementById('uno-challenge-accept-btn'),
  unoChallengeBluffBtn: document.getElementById('uno-challenge-bluff-btn'),
  unoChallengeStackBtn: document.getElementById('uno-challenge-stack-btn'),

  unoResultModal: document.getElementById('uno-result-modal'),
  unoResultModeBadge: document.getElementById('uno-result-mode-badge'),
  unoResultTitle: document.getElementById('uno-result-title'),
  unoResultSubtitle: document.getElementById('uno-result-subtitle'),
  unoResultSummary: document.getElementById('uno-result-summary'),
  unoResultNote: document.getElementById('uno-result-note'),
  unoResultMenuBtn: document.getElementById('uno-result-menu-btn'),
  unoResultRematchBtn: document.getElementById('uno-result-rematch-btn'),

  roomChatFab: document.getElementById('room-chat-fab'),
  roomChatToast: document.getElementById('room-chat-toast'),
  roomChatToastBadge: document.getElementById('room-chat-toast-badge'),
  roomChatToastName: document.getElementById('room-chat-toast-name'),
  roomChatToastText: document.getElementById('room-chat-toast-text'),
  roomChatDrawer: document.getElementById('room-chat-drawer'),
  roomChatTitle: document.getElementById('room-chat-title'),
  roomChatSubtitle: document.getElementById('room-chat-subtitle'),
  roomChatCloseBtn: document.getElementById('room-chat-close-btn'),
  roomChatMessages: document.getElementById('room-chat-messages'),
  roomChatEmpty: document.getElementById('room-chat-empty'),
  roomChatQuick: document.getElementById('room-chat-quick'),
  roomChatForm: document.getElementById('room-chat-form'),
  roomChatInput: document.getElementById('room-chat-input'),
  roomChatSendBtn: document.getElementById('room-chat-send-btn'),
  soundSettings: document.getElementById('sound-settings'),
  roomAudioSettings: document.getElementById('room-audio-settings'),
  soundMic: document.getElementById('sound-mic'),
  soundMicError: document.getElementById('sound-mic-error'),
  soundPeers: document.getElementById('sound-peers'),
  soundMusic: document.getElementById('sound-music'),
  soundEffects: document.getElementById('sound-effects'),
  roomChatVoiceBtn: document.getElementById('room-chat-voice-btn'),
  roomChatSpeakerBtn: document.getElementById('room-chat-speaker-btn'),

  navTournamentBtn: document.getElementById('nav-tournament-btn'),
  footerFeedbackBtn: document.getElementById('footer-feedback-btn'),
  feedbackModal: document.getElementById('feedback-modal'),
  feedbackCloseBtn: document.getElementById('feedback-close-btn'),
  feedbackForm: document.getElementById('feedback-form'),
  feedbackCategory: document.getElementById('feedback-category'),
  feedbackName: document.getElementById('feedback-name'),
  feedbackMessage: document.getElementById('feedback-message'),
  feedbackStatusMsg: document.getElementById('feedback-status-msg'),
  feedbackSubmitBtn: document.getElementById('feedback-submit-btn'),
  feedbackSendPanel: document.getElementById('feedback-send-panel'),
  feedbackOwnerPanel: document.getElementById('feedback-owner-panel'),
  feedbackAdminForm: document.getElementById('feedback-admin-form'),
  feedbackAdminKeyInput: document.getElementById('feedback-admin-key-input'),
  feedbackAdminLoadBtn: document.getElementById('feedback-admin-load-btn'),
  feedbackOwnerSummary: document.getElementById('feedback-owner-summary'),
  feedbackOwnerFilters: document.getElementById('feedback-owner-filters'),
  fbFilterCategory: document.getElementById('fb-filter-category'),
  fbFilterSource: document.getElementById('fb-filter-source'),
  fbFilterCode: document.getElementById('fb-filter-code'),
  fbFilterRating: document.getElementById('fb-filter-rating'),
  fbFilterBug: document.getElementById('fb-filter-bug'),
  fbFilterUnread: document.getElementById('fb-filter-unread'),
  fbFilterLowq: document.getElementById('fb-filter-lowq'),
  fbExportFrom: document.getElementById('fb-export-from'),
  fbExportTo: document.getElementById('fb-export-to'),
  fbRetentionNote: document.getElementById('fb-retention-note'),
  feedbackExportCsvBtn: document.getElementById('feedback-export-csv-btn'),
  feedbackOwnerStatus: document.getElementById('feedback-owner-status'),
  feedbackOwnerList: document.getElementById('feedback-owner-list'),

  caturPlayMenuToggle: document.getElementById('catur-play-menu-toggle'),
  caturPlayMenuList: document.getElementById('catur-play-menu-list'),
  ludoPlayMenuToggle: document.getElementById('ludo-play-menu-toggle'),
  ludoPlayMenuList: document.getElementById('ludo-play-menu-list'),
  snakesPlayMenuToggle: document.getElementById('snakes-play-menu-toggle'),
  snakesPlayMenuList: document.getElementById('snakes-play-menu-list'),
  sambungPlayMenuToggle: document.getElementById('sambung-play-menu-toggle'),
  sambungPlayMenuList: document.getElementById('sambung-play-menu-list')
};

const appState = {
  view: 'landing', // 'landing' | 'hub' | 'setup' | 'lobby' | 'play' | 'seq_setup' | 'seq_play'
  setupMode: 'solo', // 'solo' | 'local_multi' | 'online_create' | 'online_join' | 'online_browse'
  memVisibility: 'public', // 'public' | 'private'
  hubFilter: 'all',
  localPlayerCount: DEFAULT_MULTI_PLAYERS,
  onlineMaxPlayers: DEFAULT_MULTI_PLAYERS,
  selectedCardCount: DEFAULT_CARD_COUNT,
  selectedPeekSeconds: DEFAULT_PEEK_SECONDS,
  selectedTurnSeconds: DEFAULT_TURN_SECONDS,
  skillsEnabled: true,
  rematchCardCount: DEFAULT_CARD_COUNT,
  rematchPeekSeconds: DEFAULT_PEEK_SECONDS,
  rematchTurnSeconds: DEFAULT_TURN_SECONDS,
  activeMode: 'solo',
  room: null,
  playerIndex: null,
  lastOnlineEventId: null,
  lastLocalEventId: null,
  pendingFlip: false,
  pendingSkill: false,
  onlineCountdownTimer: null,
  onlineCountdownDeadline: 0,
  onlineCountdownTotalMs: 0,
  alertAutoHideTimer: null,
  alertHideTimer: null,
  loadingSwapTimer: null,
  loadingFadeTimer: null,
  loadingHideTimer: null,
  loadingRafA: null,
  loadingRafB: null,
  surrenderTarget: 'memory', // 'memory' | 'sequence'

  // Urut Kilat state
  seqMode: 'solo',
  seqVisibility: 'public',
  seqPlayerCount: 2,
  seqTileCount: 6,
  seqSpeedMode: 'normal',
  seqRoom: null,
  seqConnection: 'idle',
  seqTilePending: false,

  // UNO Klasik & No Mercy state
  unoSetupMode: 'solo', // 'solo' | 'online_create' | 'online_join' | 'online_browse'
  unoPassAndPlay: false,
  unoVisibility: 'public', // 'public' | 'private'
  unoVariant: 'classic', // 'classic' | 'no_mercy' | 'custom'
  unoDeckType: 'classic', // 'classic' | 'extreme' | 'no_mercy'
  unoSeatCount: 4, // 2..6
  unoOnlineSeats: 4, // 2..6
  unoInitialHandSize: 7, // 5..20
  unoMercyLimit: 25, // 0 (off) or 15..100
  unoEnable07Rules: false,
  unoPlusCardScale: 100,
  unoFinishMode: 'first_win', // 'first_win' | 'last_loser'
  unoTurnSeconds: 20, // 0 (bebas) | 10..60
  unoGameMode: 'quick', // 'quick' | 'points500' | 'points1000'
  unoWildDraw4Rule: 'challenge', // 'challenge' | 'strict' | 'none'
  unoAllowStacking: false,
  unoDrawMode: 'single', // 'single' | 'until_playable'
  unoStackingRule: 'hierarchy', // 'hierarchy' | 'any'
  unoOpeningCardRule: 'classic', // 'classic' | 'number_only'
  unoUnoPenalty: 'strict', // 'strict' | 'off'
  unoMaxStackPenalty: 100, // 0 | 25 | 50 | 100
  unoPointTarget: 500, // 250 | 500 | 1000
  unoSetupGuideDeck: 'classic',
  unoLobbyGuideDeck: 'classic',
  unoLobbyGuideSyncedKey: '',
  unoFillWithBots: false,
  unoActiveMode: 'solo', // 'solo' | 'online'
  unoState: null,
  unoLastEventId: 0,
  unoLobbyOverride: false,
  memLobbyOverride: false,
  unoPendingAction: false,
  unoCountdownTimer: null,
  unoCountdownDeadline: 0
};

let lastMultiHudKey = '';
let lastBuffsKey = '';
let lastSkillDockKey = '';
let lastObservedTurn = -1;
let lastObservedSoloScore = 0;
let calloutHideTimer = null;

function hideTableCallout() {
  if (calloutHideTimer) {
    clearTimeout(calloutHideTimer);
    calloutHideTimer = null;
  }
  el.tableCallout.hidden = true;
}

function showTableCallout(text, { tone = 'brass', durationMs = 1350 } = {}) {
  if (!text) return;
  if (calloutHideTimer) {
    clearTimeout(calloutHideTimer);
    calloutHideTimer = null;
  }
  el.tableCallout.classList.remove('is-p1', 'is-p2', 'is-p3', 'is-p4', 'is-warn');
  if (tone && tone !== 'brass') {
    el.tableCallout.classList.add(`is-${tone}`);
  }
  el.tableCalloutText.textContent = text;
  el.tableCallout.hidden = false;
  el.tableCallout.style.animation = 'none';
  void el.tableCallout.offsetWidth;
  el.tableCallout.style.animation = '';

  calloutHideTimer = setTimeout(() => {
    el.tableCallout.hidden = true;
    calloutHideTimer = null;
  }, durationMs);
}

function triggerScoreBump(node) {
  if (!node) return;
  node.classList.remove('is-bumped');
  void node.offsetWidth;
  node.classList.add('is-bumped');
}

function formatTime(totalSec) {
  const sec = Math.max(0, Number(totalSec) || 0);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatPeekLabel(seconds) {
  const sec = normalizePeekSeconds(seconds);
  if (sec === 0) return 'Tanpa intip';
  const formatted = Number.isInteger(sec) ? String(sec) : String(sec).replace('.', ',');
  return `${formatted} detik`;
}

function formatTurnLabel(seconds) {
  const sec = normalizeTurnSeconds(seconds);
  if (sec === 0) return 'Tanpa batas';
  return `${sec} detik`;
}

function formatCountdown(ms) {
  const sec = Math.max(0, ms / 1000);
  return `${sec.toFixed(1).replace('.', ',')} dtk`;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeInputText(text, maxLen = 24) {
  return String(text || '')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

const PLAYER_NAME_MIN = 4;
const PLAYER_NAME_MAX = 8;
const UNO_LIVE_STATUSES = ['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'];
const UNO_SOLO_SNAPSHOT_KEY = 'uno-klasik-solo-snapshot';

function readPlayerName(inputEl, label = 'Nama Anda') {
  const name = sanitizeInputText(inputEl?.value || '', PLAYER_NAME_MAX);
  if (name.length < PLAYER_NAME_MIN) {
    showAlert(`${label} wajib diisi (minimal ${PLAYER_NAME_MIN}, maksimal ${PLAYER_NAME_MAX} karakter).`);
    inputEl?.focus();
    return null;
  }
  return name;
}

function applyUnoRuleLock(paneEl, locked, { restore = true } = {}) {
  if (!paneEl) return;
  paneEl.querySelectorAll('.config-subcard:not(.is-featured):not(.is-info-guide):not(.uno-optional-rule)').forEach((card) => {
    card.classList.toggle('is-rule-locked', locked);
    card.querySelectorAll('button, input').forEach((ctrl) => {
      if (locked) {
        if (!ctrl.disabled) {
          ctrl.dataset.ruleLocked = '1';
          ctrl.disabled = true;
        }
      } else if (ctrl.dataset.ruleLocked === '1') {
        delete ctrl.dataset.ruleLocked;
        if (restore) ctrl.disabled = false;
      }
    });
  });
}

function closeUnoLobbyConfigPopup() {
  el.unoLobbyConfigPane?.classList.remove('is-mobile-popup-open');
  el.unoLobbyConfigBackdrop?.classList.remove('is-open');
}

function persistUnoSoloSnapshot() {
  try {
    const s = unoLocalRunner.state;
    if (!s || s.status === 'GAME_OVER') {
      sessionStorage.removeItem(UNO_SOLO_SNAPSHOT_KEY);
      return;
    }
    sessionStorage.setItem(UNO_SOLO_SNAPSHOT_KEY, JSON.stringify({ v: 1, state: s }));
  } catch {
    // Ignore storage errors
  }
}

const MEM_SOLO_SNAPSHOT_KEY = 'meja-memori-local-snapshot';
const SEQ_SOLO_SNAPSHOT_KEY = 'urut-kilat-local-snapshot';

function persistMemLocalSnapshot() {
  try {
    const s = localEngine.getState();
    if (!s || s.status === 'finished') {
      sessionStorage.removeItem(MEM_SOLO_SNAPSHOT_KEY);
      return;
    }
    sessionStorage.setItem(MEM_SOLO_SNAPSHOT_KEY, JSON.stringify({ v: 1, state: s }));
  } catch {
    // Ignore storage errors
  }
}

function clearMemLocalSnapshot() {
  try {
    sessionStorage.removeItem(MEM_SOLO_SNAPSHOT_KEY);
  } catch {
    // Ignore
  }
}

function restoreMemLocalSnapshot() {
  try {
    const raw = sessionStorage.getItem(MEM_SOLO_SNAPSHOT_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed?.state || parsed.state.status === 'finished') {
      sessionStorage.removeItem(MEM_SOLO_SNAPSHOT_KEY);
      return false;
    }
    appState.activeMode = parsed.state.mode === 'solo' ? 'solo' : 'local_multi';
    appState.lastEventId = Number(parsed.state.lastEvent?.id) || 0;
    appState.playerIndex = 0;
    appState.room = null;
    setView('play');
    const ok = localEngine.restore(parsed.state);
    if (!ok) {
      sessionStorage.removeItem(MEM_SOLO_SNAPSHOT_KEY);
      return false;
    }
    return true;
  } catch {
    clearMemLocalSnapshot();
    return false;
  }
}

function persistSeqLocalSnapshot() {
  try {
    const snap = sequenceGame.getSnapshot();
    if (!snap) {
      sessionStorage.removeItem(SEQ_SOLO_SNAPSHOT_KEY);
      return;
    }
    sessionStorage.setItem(SEQ_SOLO_SNAPSHOT_KEY, JSON.stringify({ v: 1, state: snap }));
  } catch {
    // Ignore storage errors
  }
}

function clearSeqLocalSnapshot() {
  try {
    sessionStorage.removeItem(SEQ_SOLO_SNAPSHOT_KEY);
  } catch {
    // Ignore
  }
}

function restoreSeqLocalSnapshot() {
  try {
    const raw = sessionStorage.getItem(SEQ_SOLO_SNAPSHOT_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed?.state || parsed.state.phase === 'idle' || parsed.state.phase === 'finished') {
      sessionStorage.removeItem(SEQ_SOLO_SNAPSHOT_KEY);
      return false;
    }
    setView('seq_play');
    const ok = sequenceGame.restore(parsed.state);
    if (!ok) {
      sessionStorage.removeItem(SEQ_SOLO_SNAPSHOT_KEY);
      return false;
    }
    return true;
  } catch {
    clearSeqLocalSnapshot();
    return false;
  }
}

function clearUnoSoloSnapshot() {
  try {
    sessionStorage.removeItem(UNO_SOLO_SNAPSHOT_KEY);
  } catch {
    // Ignore
  }
}

function restoreUnoSoloSnapshot() {
  try {
    const raw = sessionStorage.getItem(UNO_SOLO_SNAPSHOT_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data?.state?.players?.length || data.state.status === 'GAME_OVER') {
      clearUnoSoloSnapshot();
      return false;
    }
    appState.unoActiveMode = 'solo';
    appState.unoLastEventId = 0;
    unoLocalRunner.restore(data.state);
    return true;
  } catch {
    clearUnoSoloSnapshot();
    return false;
  }
}

function clearAllLocalSnapshots() {
  clearUnoSoloSnapshot();
  clearMemLocalSnapshot();
  clearSeqLocalSnapshot();
  caturModule?.clearLocalSnapshot?.();
  ludoModule?.clearLocalSnapshot?.();
  snakesModule?.clearLocalSnapshot?.();
  sambungKataModule?.clearLocalSnapshot?.();
  try {
    sessionStorage.removeItem('catur-kayu-local-snapshot');
    sessionStorage.removeItem('ludo-kayu-local-snapshot');
    sessionStorage.removeItem('ular-tangga-local-snapshot');
    sessionStorage.removeItem('sambung-kata-local-snapshot');
  } catch {
    // Ignore storage restriction
  }
}

function flushActiveGameSnapshots() {
  if (appState.view === 'play' && appState.activeMode !== 'online') {
    persistMemLocalSnapshot();
  } else if (appState.view === 'seq_play') {
    persistSeqLocalSnapshot();
  } else if (appState.view === 'uno_play' && appState.unoActiveMode === 'solo') {
    persistUnoSoloSnapshot();
  } else if (appState.view === 'catur_play') {
    caturModule?.persistLocalSnapshot?.();
  } else if (appState.view === 'ludo_play') {
    ludoModule?.persistLocalSnapshot?.();
  } else if (appState.view === 'snakes_play') {
    snakesModule?.persistLocalSnapshot?.();
  } else if (appState.view === 'sambung_play') {
    sambungKataModule?.persistLocalSnapshot?.();
  }
}

function hasActiveUnfinishedGame() {
  if (appState.view === 'play') {
    if (appState.activeMode === 'online') {
      return Boolean(appState.room && appState.room.status !== 'finished');
    }
    const st = localEngine.getState();
    return Boolean(st && st.status !== 'finished');
  }
  if (appState.view === 'seq_play') {
    return Boolean(sequenceGame.getSnapshot());
  }
  if (appState.view === 'uno_play') {
    return Boolean(appState.unoState && appState.unoState.status !== 'GAME_OVER');
  }
  if (appState.view === 'catur_play') {
    return Boolean(caturModule?.isGamePlaying?.());
  }
  if (appState.view === 'ludo_play') {
    return Boolean(ludoModule?.isGamePlaying?.());
  }
  if (appState.view === 'snakes_play') {
    return Boolean(snakesModule?.isGamePlaying?.());
  }
  if (appState.view === 'sambung_play') {
    return Boolean(sambungKataModule?.isGamePlaying?.());
  }
  return false;
}

function sanitizeRoomCode(code) {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

function getPlayerAccent(playerIndex) {
  const p = PLAYER_PALETTES[playerIndex % PLAYER_PALETTES.length] || PLAYER_PALETTES[0];
  return p.accent;
}

function showAlert(message, type = 'error', autoHideMs = 0) {
  if (type === 'info') {
    if (/\b(berhasil|sukses|diklaim|diumumkan|dimulai|tersalin)\b/i.test(String(message || ''))) {
      sound.playSuccess();
    } else {
      sound.playToastInfo();
    }
  } else {
    sound.playError();
  }
  if (appState.alertAutoHideTimer) {
    clearTimeout(appState.alertAutoHideTimer);
    appState.alertAutoHideTimer = null;
  }
  if (appState.alertHideTimer) {
    clearTimeout(appState.alertHideTimer);
    appState.alertHideTimer = null;
  }
  el.globalAlertText.textContent = message;
  el.globalAlert.classList.toggle('is-info', type === 'info');
  el.globalAlert.classList.toggle('has-toast-timer', autoHideMs > 0);
  el.globalAlert.style.setProperty('--toast-duration', autoHideMs > 0 ? `${autoHideMs}ms` : '0ms');
  el.globalAlert.classList.remove('is-visible');
  el.globalAlert.hidden = false;
  requestAnimationFrame(() => {
    if (!el.globalAlert.hidden) {
      el.globalAlert.classList.add('is-visible');
    }
  });
  if (autoHideMs > 0) {
    appState.alertAutoHideTimer = setTimeout(() => {
      appState.alertAutoHideTimer = null;
      hideAlert();
    }, autoHideMs);
  }
}

function hideAlert() {
  if (appState.alertAutoHideTimer) {
    clearTimeout(appState.alertAutoHideTimer);
    appState.alertAutoHideTimer = null;
  }
  if (appState.alertHideTimer) {
    clearTimeout(appState.alertHideTimer);
    appState.alertHideTimer = null;
  }
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.globalAlert.classList.remove('is-visible');
  if (reducedMotion || el.globalAlert.hidden) {
    el.globalAlert.hidden = true;
    return;
  }
  appState.alertHideTimer = setTimeout(() => {
    appState.alertHideTimer = null;
    el.globalAlert.hidden = true;
  }, 210);
}

function clearLoadingTimers() {
  if (appState.loadingSwapTimer) {
    clearTimeout(appState.loadingSwapTimer);
    appState.loadingSwapTimer = null;
  }
  if (appState.loadingFadeTimer) {
    clearTimeout(appState.loadingFadeTimer);
    appState.loadingFadeTimer = null;
  }
  if (appState.loadingHideTimer) {
    clearTimeout(appState.loadingHideTimer);
    appState.loadingHideTimer = null;
  }
  if (appState.loadingRafA) {
    cancelAnimationFrame(appState.loadingRafA);
    appState.loadingRafA = null;
  }
  if (appState.loadingRafB) {
    cancelAnimationFrame(appState.loadingRafB);
    appState.loadingRafB = null;
  }
}

function navigateWithTransition(titleText, actionFn, durationMs = 280) {
  clearLoadingTimers();
  hideAlert();

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || !el.loadingOverlay) {
    actionFn();
    return;
  }

  el.loadingTitle.textContent = titleText;
  el.loadingOverlay.classList.remove('is-visible');
  el.loadingOverlay.hidden = false;

  appState.loadingRafA = requestAnimationFrame(() => {
    appState.loadingRafA = null;
    if (!el.loadingOverlay.hidden) {
      el.loadingOverlay.classList.add('is-visible');
    }
  });

  const swapDelay = Math.max(110, Math.floor(durationMs * 0.45));
  const postHold = Math.max(40, durationMs - swapDelay);
  appState.loadingSwapTimer = setTimeout(() => {
    appState.loadingSwapTimer = null;
    try {
      actionFn();
    } finally {
      appState.loadingRafA = requestAnimationFrame(() => {
        appState.loadingRafA = null;
        appState.loadingRafB = requestAnimationFrame(() => {
          appState.loadingRafB = null;
          appState.loadingFadeTimer = setTimeout(() => {
            appState.loadingFadeTimer = null;
            el.loadingOverlay.classList.remove('is-visible');
            appState.loadingHideTimer = setTimeout(() => {
              appState.loadingHideTimer = null;
              el.loadingOverlay.hidden = true;
            }, 210);
          }, postHold);
        });
      });
    }
  }, swapDelay);
}

let closeMobileNavDrawer = null;
let closeAllPlayMenus = null;
let syncPlayOrientation = null;
let releaseAutoFullscreenLandscape = null;

let navHistoryIndex = 0;
const navTrail = [{ view: 'landing', subView: '', code: '' }];
let currentNavSub = { subView: '', code: '' };

function buildHistoryUrl(viewName, { subView = '', code = '', preserveSearch = false } = {}) {
  const pathname = window.location.pathname || '/';
  if (viewName === 'tournament') {
    if (subView === 'detail' && code) {
      return `${pathname}?tournament=${encodeURIComponent(code)}`;
    }
    if (window.location.search.includes('admin=turnamen')) {
      return `${pathname}?admin=turnamen`;
    }
  }
  if (['hub', 'servers', 'tournament'].includes(viewName)) {
    return `${pathname}?view=${viewName}`;
  }
  if (preserveSearch && window.location.search) {
    return `${pathname}${window.location.search}`;
  }
  return pathname;
}

function getPreviousTrailEntry() {
  return navHistoryIndex > 0 ? navTrail[navHistoryIndex - 1] || null : null;
}

function getPreviousViewLabel() {
  const prev = getPreviousTrailEntry();
  if (!prev) return 'Beranda';
  if (prev.view === 'hub') return 'Pilih Game';
  if (prev.view === 'tournament') {
    return prev.subView === 'detail' ? 'Turnamen' : 'Daftar Turnamen';
  }
  if (prev.view === 'landing') return 'Beranda';
  return 'Kembali';
}

function syncHubBackButtonLabel() {
  if (!el.hubBackHomeBtn) return;
  const prev = getPreviousTrailEntry();
  if (prev?.view === 'tournament') {
    el.hubBackHomeBtn.textContent = '‹ Kembali ke Turnamen';
  } else {
    el.hubBackHomeBtn.textContent = '‹ Kembali ke Beranda';
  }
}

function syncViewHistory(
  prevView,
  nextView,
  { fromPopState = false, replaceHistory = false, subView = '', code = '', preserveSearch = false } = {}
) {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const cleanSub = nextView === 'tournament' ? subView || (prevView === 'tournament' ? currentNavSub.subView : 'home') : '';
  const cleanCode = nextView === 'tournament' && cleanSub === 'detail' ? code || currentNavSub.code || '' : '';
  currentNavSub = { subView: cleanSub, code: cleanCode };

  if (fromPopState) return;

  const targetUrl = buildHistoryUrl(nextView, {
    subView: cleanSub,
    code: cleanCode,
    preserveSearch: Boolean(preserveSearch || (replaceHistory && nextView === 'landing'))
  });

  if (replaceHistory) {
    const payload = {
      mejaNavIdx: navHistoryIndex,
      mejaView: nextView,
      mejaSub: cleanSub,
      mejaCode: cleanCode
    };
    navTrail[navHistoryIndex] = { view: nextView, subView: cleanSub, code: cleanCode };
    window.history.replaceState(payload, '', targetUrl);
    return;
  }

  navHistoryIndex += 1;
  navTrail.length = navHistoryIndex;
  navTrail.push({ view: nextView, subView: cleanSub, code: cleanCode });
  const payload = {
    mejaNavIdx: navHistoryIndex,
    mejaView: nextView,
    mejaSub: cleanSub,
    mejaCode: cleanCode
  };
  if (typeof window.history.pushState === 'function') {
    window.history.pushState(payload, '', targetUrl);
  } else {
    window.history.replaceState(payload, '', targetUrl);
  }
}

function pushSubHistory({ view = appState.view, subView = '', code = '' } = {}) {
  if (typeof window === 'undefined' || !window.history?.pushState) return;
  const cur = navTrail[navHistoryIndex];
  if (cur && cur.view === view && cur.subView === subView && cur.code === code) return;
  currentNavSub = { subView, code };
  navHistoryIndex += 1;
  navTrail.length = navHistoryIndex;
  navTrail.push({ view, subView, code });
  const targetUrl = buildHistoryUrl(view, { subView, code });
  window.history.pushState(
    { mejaNavIdx: navHistoryIndex, mejaView: view, mejaSub: subView, mejaCode: code },
    '',
    targetUrl
  );
}

function replaceSubHistory({ view = appState.view, subView = '', code = '' } = {}) {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  currentNavSub = { subView, code };
  navTrail[navHistoryIndex] = { view, subView, code };
  const targetUrl = buildHistoryUrl(view, { subView, code });
  window.history.replaceState(
    { mejaNavIdx: navHistoryIndex, mejaView: view, mejaSub: subView, mejaCode: code },
    '',
    targetUrl
  );
}

function navigateBack({ fallbackView = 'landing', fallbackAction = null } = {}) {
  if (navHistoryIndex > 0 && typeof window.history?.back === 'function') {
    window.history.back();
    return;
  }
  if (typeof fallbackAction === 'function') {
    fallbackAction();
    return;
  }
  if (fallbackView === 'hub') {
    returnToHub({ replaceHistory: true });
  } else {
    returnToLanding('', { replaceHistory: true });
  }
}

function goBackOrTo(targetView, fallbackFn) {
  const prev = getPreviousTrailEntry();
  if (prev && prev.view === targetView && !prev.subView && typeof window.history?.back === 'function') {
    window.history.back();
    return;
  }
  fallbackFn();
}

function triggerViewEnter(targetEl) {
  if (!targetEl) return;
  if (sound.isReducedMotionPreferred()) return;
  if (targetEl._viewEnterTimer) {
    clearTimeout(targetEl._viewEnterTimer);
    targetEl._viewEnterTimer = null;
  }
  targetEl.classList.remove('is-view-entering');
  void targetEl.offsetWidth;
  targetEl.classList.add('is-view-entering');
  const clearEnter = () => {
    targetEl.classList.remove('is-view-entering');
    if (targetEl._viewEnterTimer) {
      clearTimeout(targetEl._viewEnterTimer);
      targetEl._viewEnterTimer = null;
    }
  };
  targetEl.addEventListener(
    'animationend',
    (e) => {
      if (e.target === targetEl) clearEnter();
    },
    { once: true }
  );
  targetEl._viewEnterTimer = setTimeout(clearEnter, 480);
}

function syncHeaderNavState(viewName) {
  const navLinks = Array.from(el.siteNav?.querySelectorAll('.nav-link') || []);
  const isTournament = viewName === 'tournament';
  const isServers = viewName === 'servers';
  const isLanding = viewName === 'landing';
  const isHub = viewName === 'hub';

  if (el.mobileNavTournamentBtn) {
    el.mobileNavTournamentBtn.classList.toggle('is-active', isTournament);
  }
  document.querySelectorAll('[data-open-servers]').forEach((btn) => {
    btn.classList.toggle('is-active', isServers);
  });

  if (isTournament) {
    navLinks.forEach((n) => n.classList.toggle('is-active', n === el.navTournamentBtn || n.dataset.nav === 'tournament'));
  } else if (isServers) {
    navLinks.forEach((n) => n.classList.remove('is-active'));
  } else if (isLanding) {
    if (el.navTournamentBtn) {
      el.navTournamentBtn.classList.remove('is-active');
    }
    const anyActive = navLinks.some((n) => n.classList.contains('is-active'));
    if (!anyActive) {
      const homeLink = navLinks.find((n) => n.dataset.nav === 'home');
      homeLink?.classList.add('is-active');
    }
  } else if (isHub) {
    navLinks.forEach((n) => n.classList.toggle('is-active', n.dataset.nav === 'catalog'));
  } else {
    navLinks.forEach((n) => n.classList.remove('is-active'));
  }
}

function initLiquidGlassHoverGroups() {
  if (sound.isReducedMotionPreferred()) return;

  const specs = [
    { groupSelector: '.site-nav', itemSelector: '.nav-link', variant: 'dark' },
    { groupSelector: '.desk-shell .mode-tabs', itemSelector: '.mode-tab', variant: 'dark' },
    { groupSelector: '.hub-filter-bar', itemSelector: '.filter-pill', variant: 'light' },
    { groupSelector: '.rules-tabs', itemSelector: '.rules-tab', variant: 'light' },
    { groupSelector: '.feedback-tabs', itemSelector: '.rules-tab, [data-feedback-tab]', variant: 'light' },
    { groupSelector: '.desk-shell .mini-pill-group', itemSelector: '.count-pill', variant: 'overlay' },
    { groupSelector: '.desk-shell .preset-grid', itemSelector: '.count-pill', variant: 'overlay' },
    { groupSelector: '.trn-status-filters', itemSelector: '.trn-status-filter-btn', variant: 'overlay' }
  ];

  specs.forEach(({ groupSelector, itemSelector, variant }) => {
    document.querySelectorAll(groupSelector).forEach((group) => {
      if (group.dataset.lgBound === '1' || group.closest('.play-stage')) return;
      group.dataset.lgBound = '1';
      group.classList.add('lg-group', 'has-lg-lens');

      const lens = document.createElement('span');
      lens.className = `lg-lens is-${variant}`;
      lens.setAttribute('aria-hidden', 'true');
      group.prepend(lens);

      let lastX = 0;
      let stretchTimer = null;
      let activeItem = null;

      const updateHighlightSpot = (item, evt) => {
        if (!evt || typeof evt.clientX !== 'number') return;
        const ir = item.getBoundingClientRect();
        if (ir.width <= 0 || ir.height <= 0) return;
        const mx = Math.max(8, Math.min(92, ((evt.clientX - ir.left) / ir.width) * 100));
        const my = Math.max(12, Math.min(88, ((evt.clientY - ir.top) / ir.height) * 100));
        lens.style.setProperty('--lg-mx', `${mx.toFixed(1)}%`);
        lens.style.setProperty('--lg-my', `${my.toFixed(1)}%`);
      };

      const hideLens = () => {
        activeItem = null;
        if (stretchTimer) {
          clearTimeout(stretchTimer);
          stretchTimer = null;
        }
        lens.style.setProperty('--lg-sx', '1');
        lens.style.setProperty('--lg-sy', '1');
        lens.classList.remove('is-visible');
      };

      const moveTo = (item, evt) => {
        if (!item || item.hidden || item.disabled || el.appShell?.classList.contains('is-playing')) {
          return;
        }
        const gr = group.getBoundingClientRect();
        const ir = item.getBoundingClientRect();
        if (ir.width <= 0 || ir.height <= 0) return;

        const x = ir.left - gr.left + group.scrollLeft;
        const y = ir.top - gr.top + group.scrollTop;
        const radius = getComputedStyle(item).borderRadius || '14px';

        lens.style.setProperty('--lg-x', `${x.toFixed(1)}px`);
        lens.style.setProperty('--lg-y', `${y.toFixed(1)}px`);
        lens.style.setProperty('--lg-w', `${ir.width.toFixed(1)}px`);
        lens.style.setProperty('--lg-h', `${ir.height.toFixed(1)}px`);
        lens.style.setProperty('--lg-r', radius);

        const wasVisible = lens.classList.contains('is-visible');
        if (wasVisible && Math.abs(x - lastX) > 12) {
          lens.style.setProperty('--lg-sx', '1.07');
          lens.style.setProperty('--lg-sy', '0.92');
          if (stretchTimer) clearTimeout(stretchTimer);
          stretchTimer = setTimeout(() => {
            lens.style.setProperty('--lg-sx', '1');
            lens.style.setProperty('--lg-sy', '1');
            stretchTimer = null;
          }, 115);
        } else {
          lens.style.setProperty('--lg-sx', '1');
          lens.style.setProperty('--lg-sy', '1');
        }

        if (evt) {
          updateHighlightSpot(item, evt);
        } else {
          lens.style.setProperty('--lg-mx', '50%');
          lens.style.setProperty('--lg-my', '26%');
        }

        if (item !== activeItem) {
          sound.playHoverTick();
        }
        lastX = x;
        activeItem = item;
        lens.classList.add('is-visible');
      };

      group.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        const item = e.target.closest(itemSelector);
        if (!item || !group.contains(item)) return;
        moveTo(item, e);
      });

      group.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch' || !activeItem) return;
        const item = e.target.closest(itemSelector);
        if (item && group.contains(item) && item !== activeItem) {
          moveTo(item, e);
        } else if (activeItem) {
          updateHighlightSpot(activeItem, e);
        }
      });

      group.addEventListener('pointerleave', hideLens);

      group.addEventListener('focusin', (e) => {
        const item = e.target.closest(itemSelector);
        if (!item || !group.contains(item) || !item.matches(':focus-visible')) return;
        moveTo(item, null);
      });

      group.addEventListener('focusout', (e) => {
        if (!e.relatedTarget || !group.contains(e.relatedTarget)) {
          hideLens();
        }
      });
    });
  });
}

function replaySetupPanesBoing(sectionEl) {
  if (!sectionEl) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  if (sectionEl.hidden || el.appShell?.classList.contains('is-playing')) return;

  if (sectionEl._viewEnterTimer) {
    clearTimeout(sectionEl._viewEnterTimer);
    sectionEl._viewEnterTimer = null;
  }
  sectionEl.classList.remove('is-view-entering');

  const panels = Array.from(
    sectionEl.querySelectorAll('.pane-wood, .pane-config, .pane-linen, .join-room-card')
  ).filter((panel) => !panel.hidden && !panel.closest('[hidden]') && panel.offsetParent !== null);

  panels.forEach((panel, idx) => {
    if (panel._panelBoingTimer) {
      clearTimeout(panel._panelBoingTimer);
      panel._panelBoingTimer = null;
    }
    panel.classList.remove('is-panel-entering');
    panel.style.setProperty('--panel-boing-delay', `${idx * 65}ms`);
    void panel.offsetWidth;
    panel.classList.add('is-panel-entering');
    const clearPanel = () => {
      panel.classList.remove('is-panel-entering');
      panel.style.removeProperty('--panel-boing-delay');
      if (panel._panelBoingTimer) {
        clearTimeout(panel._panelBoingTimer);
        panel._panelBoingTimer = null;
      }
    };
    panel.addEventListener('animationend', clearPanel, { once: true });
    panel._panelBoingTimer = setTimeout(clearPanel, 760 + idx * 65);
  });
}

function initSetupModeTabBoing() {
  let pendingTab = null;
  const setupSectionSel =
    '.desk-shell:not(#view-property):not(.property-module):not(.tournament-shell):not(#view-servers)';

  document.addEventListener(
    'click',
    (e) => {
      const tab = e.target.closest?.('.mode-tab');
      if (!tab) return;
      const section = tab.closest(setupSectionSel);
      if (!section || section.classList.contains('is-playing')) return;
      pendingTab = tab.classList.contains('is-active') ? null : tab;
    },
    true
  );

  document.addEventListener('click', (e) => {
    if (!pendingTab) return;
    const tab = e.target.closest?.('.mode-tab');
    if (tab !== pendingTab) {
      pendingTab = null;
      return;
    }
    pendingTab = null;
    const section = tab.closest(setupSectionSel);
    if (!section) return;
    requestAnimationFrame(() => replaySetupPanesBoing(section));
  });
}

function staggerHubCards() {
  if (!el.hubGamesGrid) return;
  const reducedMotion = sound.isReducedMotionPreferred();
  const cards = Array.from(el.hubGamesGrid.querySelectorAll('.hub-game-card'));
  const visibleCards = [];
  for (const card of cards) {
    if (card._staggerTimer) {
      clearTimeout(card._staggerTimer);
      card._staggerTimer = null;
    }
    card.classList.remove('is-stagger-in');
    if (!card.hidden && !reducedMotion) {
      visibleCards.push(card);
    }
  }
  if (!visibleCards.length) return;
  // Single batched layout read instead of per-card forced reflows
  void el.hubGamesGrid.offsetWidth;
  visibleCards.forEach((card, idx) => {
    const slot = Math.min(idx, 5);
    card.style.setProperty('--stagger-i', String(slot));
    card.classList.add('is-stagger-in');
    const clearStagger = () => {
      card.classList.remove('is-stagger-in');
      if (card._staggerTimer) {
        clearTimeout(card._staggerTimer);
        card._staggerTimer = null;
      }
    };
    card.addEventListener('animationend', clearStagger, { once: true });
    card._staggerTimer = setTimeout(clearStagger, 360 + slot * 28);
  });
}

function setView(viewName, options = {}) {
  if (propertyRoot) {
    const isPropPlay = viewName === 'property_play';
    propertyRoot.hidden = viewName !== 'property' && !isPropPlay;
    propertyRoot.classList.toggle('desk-shell', !isPropPlay);
    propertyRoot.classList.toggle('play-stage', isPropPlay);
    propertyRoot.classList.toggle('boardgame-play-stage', isPropPlay);
    propertyRoot.classList.toggle('property-play-stage', isPropPlay);
    propertyRoot.classList.toggle('is-play-mode', isPropPlay);
  }
  document.getElementById('view-servers').hidden = viewName !== 'servers';
  if (viewName === 'servers') globalServerBrowser?.start();
  else { globalServerBrowser?.stop(); cancelGlobalJoin?.(); }
  const prevView = appState.view;
  const changed = prevView !== viewName;
  appState.view = viewName;

  if (prevView === 'uno_play' && viewName !== 'uno_play') {
    el.unoHandoffDialog.close();
    el.unoSevenSwapDialog.close();
  }

  if (changed) {
    syncViewHistory(prevView, viewName, options);
  }

  const isLanding = viewName === 'landing';
  const isDesk =
    viewName === 'servers' || viewName === 'hub' || viewName === 'property' ||
    viewName === 'tournament' ||
    viewName === 'setup' ||
    viewName === 'lobby' ||
    viewName === 'seq_setup' ||
    viewName === 'seq_lobby' ||
    viewName === 'uno_setup' ||
    viewName === 'uno_lobby' ||
    viewName === 'catur_setup' ||
    viewName === 'catur_lobby' ||
    viewName === 'ludo_setup' ||
    viewName === 'ludo_lobby' ||
    viewName === 'snakes_setup' ||
    viewName === 'snakes_lobby' ||
    viewName === 'sambung_setup' ||
    viewName === 'sambung_lobby';
  const isPlaying =
    viewName === 'play' ||
    viewName === 'property_play' ||
    viewName === 'seq_play' ||
    viewName === 'uno_play' ||
    viewName === 'catur_play' ||
    viewName === 'ludo_play' ||
    viewName === 'snakes_play' ||
    viewName === 'sambung_play';

  if (
    (prevView === 'lobby' && viewName === 'play') ||
    (prevView === 'uno_lobby' && viewName === 'uno_play') ||
    (prevView === 'catur_lobby' && viewName === 'catur_play') ||
    (prevView === 'ludo_lobby' && viewName === 'ludo_play') ||
    (prevView === 'snakes_lobby' && viewName === 'snakes_play') ||
    (prevView === 'sambung_lobby' && viewName === 'sambung_play')
  ) {
    roomChatState.open = false;
  }
  if (changed && isPlaying && prevView !== 'landing') {
    sound.playMatchStart();
  }
  syncRoomChatUI();

  el.appShell.classList.toggle('is-landing', isLanding);
  el.appShell.classList.toggle('is-desk', isDesk);
  el.appShell.classList.toggle('is-playing', isPlaying);
  el.appShell.classList.toggle('is-uno-play', viewName === 'uno_play');
  document.body.classList.toggle('is-viewport-locked', isPlaying);

  el.mainTopbar.hidden = isPlaying;
  if (changed) {
    if (isPlaying && typeof closeMobileNavDrawer === 'function') {
      closeMobileNavDrawer({ restoreFocus: false });
    }
    if (typeof closeAllPlayMenus === 'function') {
      closeAllPlayMenus();
    }
    if (!isPlaying && typeof releaseAutoFullscreenLandscape === 'function') {
      releaseAutoFullscreenLandscape();
    }
    if (typeof syncPlayOrientation === 'function') {
      syncPlayOrientation();
    }
    if (isPlaying && typeof window.__syncSettledPlayCanvas === 'function') {
      window.__syncSettledPlayCanvas();
    }
  }

  el.viewLanding.hidden = !isLanding;
  el.viewHub.hidden = viewName !== 'hub';
  if (el.viewTournament) el.viewTournament.hidden = viewName !== 'tournament';
  el.viewSetup.hidden = viewName !== 'setup';
  el.viewLobby.hidden = viewName !== 'lobby';
  el.viewPlay.hidden = viewName !== 'play';
  el.viewSeqSetup.hidden = viewName !== 'seq_setup';
  el.viewSeqLobby.hidden = viewName !== 'seq_lobby';
  el.viewSeqPlay.hidden = viewName !== 'seq_play';
  el.viewUnoSetup.hidden = viewName !== 'uno_setup';
  el.viewUnoLobby.hidden = viewName !== 'uno_lobby';
  el.viewUnoPlay.hidden = viewName !== 'uno_play';
  if (el.viewCaturSetup) el.viewCaturSetup.hidden = viewName !== 'catur_setup';
  if (el.viewCaturLobby) el.viewCaturLobby.hidden = viewName !== 'catur_lobby';
  if (el.viewCaturPlay) el.viewCaturPlay.hidden = viewName !== 'catur_play';
  if (el.viewLudoSetup) el.viewLudoSetup.hidden = viewName !== 'ludo_setup';
  if (el.viewLudoLobby) el.viewLudoLobby.hidden = viewName !== 'ludo_lobby';
  if (el.viewLudoPlay) el.viewLudoPlay.hidden = viewName !== 'ludo_play';
  if (el.viewSnakesSetup) el.viewSnakesSetup.hidden = viewName !== 'snakes_setup';
  if (el.viewSnakesLobby) el.viewSnakesLobby.hidden = viewName !== 'snakes_lobby';
  if (el.viewSnakesPlay) el.viewSnakesPlay.hidden = viewName !== 'snakes_play';
  if (el.viewSambungSetup) el.viewSambungSetup.hidden = viewName !== 'sambung_setup';
  if (el.viewSambungLobby) el.viewSambungLobby.hidden = viewName !== 'sambung_lobby';
  if (el.viewSambungPlay) el.viewSambungPlay.hidden = viewName !== 'sambung_play';
  if (viewName !== 'uno_lobby') closeUnoLobbyConfigPopup();
  syncHeaderNavState(viewName);

  if (changed) {
    refreshSharedSelects();
    const enterViewMap = {
      landing: el.viewLanding,
      hub: el.viewHub,
      tournament: el.viewTournament,
      setup: el.viewSetup,
      lobby: el.viewLobby,
      seq_setup: el.viewSeqSetup,
      seq_lobby: el.viewSeqLobby,
      uno_setup: el.viewUnoSetup,
      uno_lobby: el.viewUnoLobby,
      catur_setup: el.viewCaturSetup,
      catur_lobby: el.viewCaturLobby,
      ludo_setup: el.viewLudoSetup,
      ludo_lobby: el.viewLudoLobby,
      snakes_setup: el.viewSnakesSetup,
      snakes_lobby: el.viewSnakesLobby,
      sambung_setup: el.viewSambungSetup,
      sambung_lobby: el.viewSambungLobby
    };
    if (viewName !== 'hub') triggerViewEnter(enterViewMap[viewName]);
  }

  if (viewName === 'hub') {
    syncHubBackButtonLabel();
    if (el.hubGamesGrid) el.hubGamesGrid.scrollLeft = 0;
    if (el.viewHub && !el.viewHub.dataset.visualsRendered) {
      renderLandingCardVisuals(el.viewHub);
      el.viewHub.dataset.visualsRendered = '1';
    }
    staggerHubCards();
    requestAnimationFrame(() => syncHubCarouselControls());
  }

  if (viewName !== 'play') {
    el.resultModal.hidden = true;
    hideTableCallout();
    lastObservedTurn = -1;
    lastObservedSoloScore = 0;
    stopOnlineCountdown();
    lastMultiHudKey = '';
    lastBuffsKey = '';
    lastSkillDockKey = '';
  }

  if (viewName !== 'setup' && typeof memServerBrowser !== 'undefined') {
    memServerBrowser.stop(false);
  }
  if (viewName !== 'uno_setup' && typeof unoServerBrowser !== 'undefined') {
    unoServerBrowser.stop(false);
  }
  if (viewName === 'seq_setup' && appState.seqMode === 'online') {
    seqServerBrowser.start();
  } else if (viewName !== 'seq_setup') {
    seqServerBrowser.stop(false);
  }

  if (viewName !== 'seq_play') {
    el.seqResultModal.hidden = true;
    sequenceGame.stop();
  }

  if (viewName !== 'uno_play') {
    el.unoColorModal.hidden = true;
    el.unoChallengeModal.hidden = true;
    el.unoResultModal.hidden = true;
    el.unoCallout.hidden = true;
    closeUnoEmotePicker();
    stopUnoCountdown();
  }

  if (!isPlaying) {
    el.surrenderModal.hidden = true;
  }

  sound.setBgmDucked(isPlaying);
  board.setPaused(viewName !== 'play');
  sequenceGame.setPaused(viewName !== 'seq_play');
  unoCanvas.setPaused(viewName !== 'uno_play');
  caturModule?.setPaused(viewName !== 'catur_play');
  ludoModule?.setPaused(viewName !== 'ludo_play');
  snakesModule?.setPaused(viewName !== 'snakes_play');
  sambungKataModule?.setPaused(viewName !== 'sambung_play');
  tournamentModule?.onViewChange(viewName);
  if (changed && viewName === 'uno_play') {
    sound.preloadUnoVoices();
  }

  if (changed) {
    if (isLanding || isDesk) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (isPlaying) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
    if (viewName === 'play') {
      requestAnimationFrame(() => board.forceResize());
      setTimeout(() => board.forceResize(), 110);
    } else if (viewName === 'seq_play') {
      requestAnimationFrame(() => sequenceGame.forceResize());
      setTimeout(() => sequenceGame.forceResize(), 110);
    } else if (viewName === 'uno_play') {
      requestAnimationFrame(() => unoCanvas.forceResize());
      setTimeout(() => unoCanvas.forceResize(), 110);
    } else if (viewName === 'catur_play') {
      setTimeout(() => caturModule?.setPaused(false), 110);
    } else if (viewName === 'ludo_play') {
      setTimeout(() => ludoModule?.setPaused(false), 110);
    } else if (viewName === 'snakes_play') {
      setTimeout(() => snakesModule?.setPaused(false), 110);
    } else if (viewName === 'sambung_play') {
      setTimeout(() => sambungKataModule?.setPaused(false), 110);
    }
    refreshMicroMotion();
  }
}

function syncCardControls(gridEl, sliderEl, numberEl, count, disabled = false) {
  const normalized = normalizeCardCount(count);
  gridEl.querySelectorAll('.count-pill').forEach((btn) => {
    const val = Number(btn.dataset.count);
    btn.classList.toggle('is-selected', val === normalized);
    btn.disabled = disabled;
  });
  sliderEl.value = String(normalized);
  sliderEl.disabled = disabled;
  numberEl.value = String(normalized);
  numberEl.disabled = disabled;
}

function syncPeekControls(gridEl, sliderEl, numberEl, seconds, disabled = false) {
  const normalized = normalizePeekSeconds(seconds);
  gridEl.querySelectorAll('.count-pill').forEach((btn) => {
    const val = Number(btn.dataset.peek);
    btn.classList.toggle('is-selected', val === normalized);
    btn.disabled = disabled;
  });
  sliderEl.value = String(normalized);
  sliderEl.disabled = disabled;
  numberEl.value = String(normalized);
  numberEl.disabled = disabled;
}

function syncTurnControls(gridEl, sliderEl, numberEl, seconds, disabled = false) {
  const normalized = normalizeTurnSeconds(seconds);
  gridEl.querySelectorAll('.count-pill').forEach((btn) => {
    const val = Number(btn.dataset.turn);
    btn.classList.toggle('is-selected', val === normalized);
    btn.disabled = disabled;
  });
  sliderEl.value = String(normalized);
  sliderEl.disabled = disabled;
  numberEl.value = String(normalized);
  numberEl.disabled = disabled;
}

function syncPlayerCountPills(gridEl, count, disabled = false, minAllowed = 2) {
  const normalized = normalizeMaxPlayers(count);
  gridEl.querySelectorAll('.count-pill').forEach((btn) => {
    const val = Number(btn.dataset.players);
    btn.classList.toggle('is-selected', val === normalized);
    btn.disabled = disabled || val < minAllowed;
  });
}

function refreshLocalPlayerFields() {
  const isMulti = appState.setupMode === 'local_multi';
  const count = isMulti ? appState.localPlayerCount : 1;

  el.localModeTitle.textContent = isMulti
    ? 'Pengaturan Pemain 1 Layar (2-4 Orang)'
    : 'Pengaturan Pemain Solo';
  el.localModeDesc.textContent = isMulti
    ? 'Pilih jumlah pemain dan isi nama di bawah, lalu atur jumlah kartu dan timer di sebelah kanan.'
    : 'Atur nama Anda di kiri dan pilih jumlah kartu atau timer di sebelah kanan.';

  el.localPlayerCountWrap.hidden = !isMulti;
  el.localNamesGrid.classList.toggle('is-single', !isMulti);
  syncPlayerCountPills(el.localPlayerCountGrid, appState.localPlayerCount, false);

  el.labelP1Name.textContent = isMulti ? 'Pemain 1 (P1)' : 'Nama Pemain';
  el.inputP1Name.placeholder = isMulti ? 'Pemain 1' : 'Nama Anda';

  el.fieldP2Wrap.hidden = count < 2;
  el.fieldP3Wrap.hidden = count < 3;
  el.fieldP4Wrap.hidden = count < 4;
}

function refreshSetupDisplays() {
  const count = appState.selectedCardCount;
  const peek = appState.selectedPeekSeconds;
  const turn = appState.selectedTurnSeconds;

  syncCardControls(el.setupCardGrid, el.setupCardSlider, el.setupCardNumber, count, false);
  syncPeekControls(el.setupPeekGrid, el.setupPeekSlider, el.setupPeekNumber, peek, false);
  syncTurnControls(el.setupTurnGrid, el.setupTurnSlider, el.setupTurnNumber, turn, false);
  syncPlayerCountPills(el.onlineMaxPlayersGrid, appState.onlineMaxPlayers, false);
  refreshLocalPlayerFields();

  el.setupGridSummary.textContent = `${count} kartu (${count / 2} pasang)`;
  el.setupSummaryCards.textContent = `${count} Kartu (${count / 2} Pasang)`;

  const peekLabel = formatPeekLabel(peek);
  el.setupPeekSummary.textContent =
    peek === 0 ? 'Langsung mulai tanpa intip' : `${peekLabel} sebelum kartu ditutup`;

  const turnLabel = formatTurnLabel(turn);
  el.setupTurnSummary.textContent =
    turn === 0 ? 'Tanpa batas waktu per giliran' : `${turnLabel} (reset lagi tiap jawab benar)`;

  const shortPeek = peek === 0 ? 'Mati' : `${String(peek).replace('.', ',')}d`;
  const shortTurn = turn === 0 ? 'Bebas' : `${turn}d`;
  el.setupSummaryTimers.textContent = `Intip ${shortPeek}, Jawab ${shortTurn}`;

  el.setupSkillsToggle.classList.toggle('is-on', appState.skillsEnabled);
  el.setupSkillsToggle.setAttribute('aria-pressed', String(appState.skillsEnabled));
  el.setupSkillsToggle.textContent = appState.skillsEnabled ? 'Skill: Aktif' : 'Skill: Mati';
  el.setupSummarySkills.textContent = appState.skillsEnabled ? 'Aktif (3 dari 12)' : 'Nonaktif';

  el.createRoomSummary.textContent = `${count} Kartu · Intip ${shortPeek} · Jawab ${shortTurn} · Skill ${
    appState.skillsEnabled ? 'Aktif' : 'Mati'
  }`;
}

function renderSeqMiniBoardPreview(tileCount) {
  if (!el.seqMiniBoardPreview) return;
  const isFour = tileCount === 4;
  el.seqMiniBoardPreview.classList.toggle('cols-2', isFour);
  el.seqMiniBoardPreview.classList.toggle('cols-3', !isFour);

  const items = [];
  for (let i = 0; i < tileCount; i += 1) {
    const sw = SEQ_PREVIEW_SWATCHES[i % SEQ_PREVIEW_SWATCHES.length];
    items.push(
      `<span class="seq-preview-tile" style="background:${sw.fill};color:${sw.ink}">${i + 1}</span>`
    );
  }
  el.seqMiniBoardPreview.innerHTML = items.join('');
}

function refreshSeqSetupDisplays() {
  const isMulti = appState.seqMode === 'multi';
  const isOnline = appState.seqMode === 'online';
  el.seqModeTabs.forEach((tab) => {
    const active = tab.dataset.seqMode === appState.seqMode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  el.seqPlayerCountWrap.hidden = !isMulti && !isOnline;
  el.seqSetupFormTitle.textContent = isOnline ? 'Buat Room' : 'Daftar Pemain';
  el.seqCreateBtn.textContent = isOnline ? 'Buat Room' : 'Mulai Urut Kilat';
  el.seqVisibilityField.hidden = !isOnline;
  el.seqOnlineEntry.hidden = !isOnline;
  syncVisibilityPills(el.seqVisibilityGrid, appState.seqVisibility, false);
  el.seqNamesGrid.classList.toggle('is-single', !isMulti);
  syncPlayerCountPills(el.seqPlayerCountGrid, appState.seqPlayerCount, false);

  const count = isMulti ? appState.seqPlayerCount : 1;
  el.seqLabelP1.textContent = isMulti ? 'Pemain 1 (P1)' : 'Nama Pemain';
  el.seqP1Name.placeholder = isMulti ? 'Pemain 1' : 'Nama Anda';
  el.seqP2Wrap.hidden = count < 2;
  el.seqP3Wrap.hidden = count < 3;
  el.seqP4Wrap.hidden = count < 4;

  el.seqTileGrid.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.tiles) === appState.seqTileCount);
  });
  el.seqSpeedGrid.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.speed === appState.seqSpeedMode);
  });

  renderSeqMiniBoardPreview(appState.seqTileCount);

  const gridLabel =
    appState.seqTileCount === 4 ? '4 Ubin (2x2)' : appState.seqTileCount === 6 ? '6 Ubin (3x2)' : '9 Ubin (3x3)';
  const speedLabel =
    appState.seqSpeedMode === 'santai' ? 'Santai' : appState.seqSpeedMode === 'kilat' ? 'Kilat' : 'Normal';

  el.seqSummaryTiles.textContent = gridLabel;
  el.seqSummarySpeed.textContent = speedLabel;
  el.seqSummaryLives.textContent = isMulti
    ? `2 Nyawa per Pemain (${count} Orang)`
    : isOnline ? '2 Nyawa per Pemain' : '1 Nyawa (Mode Solo)';
}

function updateSoundLabels() {
  el.soundMusic.checked = !sound.musicMuted;
  el.soundEffects.checked = !sound.muted;
  for (const id of ['sound-toggle-btn', 'mobile-nav-sound-btn', 'play-sound-btn', 'uno-sound-btn',
    'catur-play-sound-btn', 'ludo-play-sound-btn', 'snakes-play-sound-btn', 'sambung-play-sound-btn']) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.removeAttribute('aria-pressed');
    button.setAttribute('aria-haspopup', id === 'sound-toggle-btn' ? 'true' : 'dialog');
    if (id === 'sound-toggle-btn') {
      const isDropdownOpen =
        Boolean(el.soundSettings?.open) && el.soundSettings.classList.contains('is-navbar-dropdown');
      button.setAttribute('aria-expanded', String(isDropdownOpen));
    }
    button.setAttribute('aria-controls', 'sound-settings');
    button.setAttribute('aria-label', 'Pengaturan suara');
    button.title = 'Pengaturan suara';
  }
}

function switchSetupMode(rawMode) {
  const mode = rawMode === 'online' ? 'online_create' : rawMode;
  appState.setupMode = mode;

  el.modeTabs.forEach((tab) => {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  if (mode === 'online_join') {
    if (typeof memServerBrowser !== 'undefined') memServerBrowser.stop(false);
    el.memorySetupGrid.hidden = true;
    el.joinRoomStage.hidden = false;
    if (el.memBrowseStage) el.memBrowseStage.hidden = true;
    return;
  }

  if (mode === 'online_browse') {
    el.memorySetupGrid.hidden = true;
    el.joinRoomStage.hidden = true;
    if (el.memBrowseStage) el.memBrowseStage.hidden = false;
    if (typeof memServerBrowser !== 'undefined') memServerBrowser.start();
    return;
  }

  if (typeof memServerBrowser !== 'undefined') memServerBrowser.stop(false);
  el.memorySetupGrid.hidden = false;
  el.joinRoomStage.hidden = true;
  if (el.memBrowseStage) el.memBrowseStage.hidden = true;

  if (mode === 'online_create') {
    el.localSetupForm.hidden = true;
    el.onlineSetupWrap.hidden = false;
  } else {
    el.localSetupForm.hidden = false;
    el.onlineSetupWrap.hidden = true;
    refreshLocalPlayerFields();
  }
}

function syncHubCarouselControls() {
  const grid = el.hubGamesGrid;
  if (!grid) return;
  const maxScroll = Math.max(0, grid.scrollWidth - grid.clientWidth);
  const overflowing = maxScroll > 8;
  grid.classList.toggle('is-overflowing', overflowing);
  if (el.hubCarouselPrevBtn) {
    const canPrev = overflowing && grid.scrollLeft > 20;
    el.hubCarouselPrevBtn.hidden = !overflowing;
    el.hubCarouselPrevBtn.classList.toggle('is-edge-hidden', overflowing && !canPrev);
    el.hubCarouselPrevBtn.disabled = !canPrev;
    el.hubCarouselPrevBtn.setAttribute('aria-hidden', canPrev ? 'false' : 'true');
  }
  if (el.hubCarouselNextBtn) {
    const canNext = overflowing && grid.scrollLeft < maxScroll - 20;
    el.hubCarouselNextBtn.hidden = !overflowing;
    el.hubCarouselNextBtn.classList.toggle('is-edge-hidden', overflowing && !canNext);
    el.hubCarouselNextBtn.disabled = !canNext;
    el.hubCarouselNextBtn.setAttribute('aria-hidden', canNext ? 'false' : 'true');
  }
}

function scrollHubCarouselBy(direction) {
  const grid = el.hubGamesGrid;
  if (!grid) return;
  const firstCard = grid.querySelector('.hub-game-card:not([hidden])');
  const step = firstCard ? Math.max(220, firstCard.getBoundingClientRect().width + 16) : 260;
  grid.scrollBy({ left: direction * step, behavior: 'smooth' });
}

function applyHubFilter(filterValue) {
  const filter = filterValue || 'all';
  appState.hubFilter = filter;

  el.hubFilterBar.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.filter === filter);
  });

  el.hubGamesGrid.querySelectorAll('.hub-game-card').forEach((card) => {
    const game = GAME_CATALOG.find(({ id }) => id === card.dataset.gameId);
    let visible = game?.requires !== 'property' || propertyReady;
    if (filter === 'live') visible = visible && game?.status === 'live';
    else if (filter === 'online') visible = visible && game?.modes.includes('online');
    card.hidden = !visible;
  });

  el.hubGamesGrid.scrollLeft = 0;
  if (appState.view === 'hub') {
    staggerHubCards();
    requestAnimationFrame(() => syncHubCarouselControls());
  }
}

function applyTurnTimerPill(remainingMs, currentTurn, mode) {
  const isLow = remainingMs <= 2500;
  const idx = mode === 'solo' ? 0 : currentTurn % 4;

  el.turnTimerPill.hidden = false;
  el.turnTimerText.textContent = `Jawab: ${formatCountdown(remainingMs)}`;
  el.turnTimerPill.classList.toggle('is-low', isLow);
  el.turnTimerPill.classList.toggle('is-p1', !isLow && idx === 0);
  el.turnTimerPill.classList.toggle('is-p2', !isLow && idx === 1);
  el.turnTimerPill.classList.toggle('is-p3', !isLow && idx === 2);
  el.turnTimerPill.classList.toggle('is-p4', !isLow && idx === 3);

  return isLow ? BAR_COLORS.low : getPlayerAccent(idx);
}

function stopOnlineCountdown() {
  if (appState.onlineCountdownTimer) {
    clearInterval(appState.onlineCountdownTimer);
    appState.onlineCountdownTimer = null;
  }
  appState.onlineCountdownDeadline = 0;
  appState.onlineCountdownTotalMs = 0;
}

function startOnlineCountdown({ kind, remainingMs, totalMs, currentTurn }) {
  stopOnlineCountdown();
  appState.onlineCountdownTotalMs = Math.max(remainingMs, totalMs || 1);
  appState.onlineCountdownDeadline = performance.now() + remainingMs;

  const tick = () => {
    const rem = Math.max(0, appState.onlineCountdownDeadline - performance.now());
    const ratio = rem / appState.onlineCountdownTotalMs;

    if (kind === 'peek') {
      el.peekPill.hidden = false;
      el.peekSkipBtn.hidden = true;
      el.turnTimerPill.hidden = true;
      el.peekPillText.textContent = `Intip: ${formatCountdown(rem)}`;
      board.setTopBar(ratio, BAR_COLORS.peek);
    } else {
      el.peekPill.hidden = true;
      const barColor = applyTurnTimerPill(rem, currentTurn, 'online');
      board.setTopBar(ratio, barColor);
      if (currentTurn === appState.playerIndex) {
        sound.syncTurnState('mem-timer', true, Math.ceil(rem / 1000));
      }
    }

    if (rem <= 0) {
      stopOnlineCountdown();
    }
  };

  tick();
  appState.onlineCountdownTimer = setInterval(tick, 50);
}

function renderMultiHudPlayers(players, currentTurn, selfIndex = -1, showTurnTag = true) {
  const key = `${currentTurn}|${selfIndex}|${showTurnTag}|${players
    .map((p) => `${p.name}:${p.score}:${p.pairs}:${Boolean(p.surrendered)}:${Boolean(p.waitingNextRound)}`)
    .join(',')}`;
  if (key === lastMultiHudKey) return;
  lastMultiHudKey = key;

  el.hudMultiPlayers.innerHTML = players
    .map((p, idx) => {
      const pClass = `is-p${idx + 1}`;
      const isWaiting = Boolean(p.waitingNextRound);
      const isActive = !p.surrendered && !isWaiting && idx === currentTurn;
      const activeClass = isActive ? ' is-active' : '';
      const surrenderedClass = p.surrendered ? ' is-surrendered' : '';
      const displayName = idx === selfIndex ? `${p.name} (Anda)` : p.name;
      const statusBadge = isWaiting
        ? '<span class="skip-tag">Menunggu</span>'
        : p.surrendered
          ? '<span class="surrender-tag">Menyerah</span>'
          : isActive && showTurnTag
            ? '<span class="turn-live-tag">Jalan</span>'
            : '';
      return `
        <div class="score-pill ${pClass}${activeClass}${surrenderedClass}">
          <span class="player-badge">P${idx + 1}</span>
          <span class="player-name" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span>
          <strong class="score-num">${p.score}</strong>
          <span class="pairs-num">(${p.pairs})</span>
          ${statusBadge}
        </div>
      `;
    })
    .join('');
}

function renderInGameJoinRequests(barEl, isHost, requests, onRespond) {
  if (!barEl) return;
  const list = isHost && Array.isArray(requests) ? requests : [];
  if (list.length === 0) {
    barEl.hidden = true;
    barEl.innerHTML = '';
    return;
  }
  const req = list[0];
  const extraCount = list.length > 1 ? ` (+${list.length - 1} lagi)` : '';
  barEl.hidden = false;
  barEl.innerHTML = `
    <div class="play-join-req-copy">
      <strong>${escapeHtml(req.name || 'Pemain')} minta masuk${extraCount}</strong>
      <span>ACC untuk izinkan ikut main</span>
    </div>
    <div class="play-join-req-actions">
      <button type="button" class="btn btn-forest btn-compact play-req-acc-btn" data-req-id="${escapeHtml(req.id)}">ACC</button>
      <button type="button" class="btn btn-danger-quiet btn-compact play-req-rej-btn" data-req-id="${escapeHtml(req.id)}">Tolak</button>
    </div>
  `;
  barEl.onclick = async (e) => {
    const accBtn = e.target.closest('.play-req-acc-btn');
    const rejBtn = e.target.closest('.play-req-rej-btn');
    const btn = accBtn || rejBtn;
    if (!btn || btn.disabled) return;
    const reqId = btn.dataset.reqId;
    if (!reqId) return;
    btn.disabled = true;
    try {
      await onRespond(reqId, Boolean(accBtn));
    } catch (err) {
      showAlert(err.message);
      btn.disabled = false;
    }
  };
}

function applyTurnSpotlight(spotlightEl, titleEl, subEl, { playerIndex, isWaiting = false, title, subtitle }) {
  const spotKey = `${playerIndex}|${isWaiting ? 1 : 0}|${title}|${subtitle}`;
  if (spotlightEl.dataset.spotKey === spotKey) return;
  spotlightEl.dataset.spotKey = spotKey;
  spotlightEl.classList.remove('is-p1', 'is-p2', 'is-p3', 'is-p4', 'is-waiting');
  if (isWaiting) {
    spotlightEl.classList.add('is-waiting');
  } else {
    spotlightEl.classList.add(`is-p${(playerIndex % 4) + 1}`);
  }
  titleEl.textContent = title;
  subEl.textContent = subtitle;
}

function renderActiveBuffs({ player, streak = 0, nextTurnPenaltySec = 0 }) {
  const chips = [];
  if (player?.buffs?.doublePoints) chips.push('Poin 2x Aktif');
  if (player?.buffs?.shield) chips.push('Tameng Aktif');
  if (streak >= 2) chips.push(`Seri ${streak}x`);
  if (nextTurnPenaltySec > 0) chips.push(`Lawan -${nextTurnPenaltySec}d`);

  const key = chips.join('|');
  if (key === lastBuffsKey) return;
  lastBuffsKey = key;

  if (chips.length === 0) {
    el.activeBuffs.hidden = true;
    el.activeBuffs.innerHTML = '';
    return;
  }
  el.activeBuffs.hidden = false;
  el.activeBuffs.innerHTML = chips.map((c) => `<span class="buff-chip">${escapeHtml(c)}</span>`).join('');
}

function renderSkillDock({ skillsEnabled, ownerLabel, skills = [], canUse = false }) {
  const key = !skillsEnabled || !Array.isArray(skills) || skills.length === 0
    ? 'EMPTY'
    : `${ownerLabel}|${canUse}|${skills.map((s) => `${s.id}:${Boolean(s.used)}`).join(',')}`;
  if (key === lastSkillDockKey) return;
  lastSkillDockKey = key;

  if (key === 'EMPTY') {
    el.skillDockWrap.hidden = true;
    el.skillDock.innerHTML = '';
    return;
  }

  el.skillDockWrap.hidden = false;
  el.skillOwnerLabel.textContent = ownerLabel;

  el.skillDock.innerHTML = skills
    .map((entry, idx) => {
      const def = getSkillDef(entry.id);
      if (!def) return '';
      const disabled = entry.used || !canUse;
      const usedClass = entry.used ? ' is-used' : '';
      const subText = entry.used ? 'Terpakai' : def.shortDesc;
      return `
        <button
          type="button"
          class="skill-btn${usedClass}"
          data-skill="${escapeHtml(def.id)}"
          title="${escapeHtml(`[${idx + 1}] ${def.name}: ${def.desc}`)}"
          ${disabled ? 'disabled' : ''}
        >
          <kbd class="skill-hotkey">${idx + 1}</kbd>
          <span class="skill-tag">${escapeHtml(def.tag)}</span>
          <span class="skill-btn-text">
            <strong>${escapeHtml(def.name)}</strong>
            <span>${escapeHtml(subText)}</span>
          </span>
        </button>
      `;
    })
    .join('');
}

const CLIENT_DANGEROUS_CODE_PATTERNS = [
  '<script', '</script', '<iframe', '<svg', '<img', '<object', '<embed', '<style', '<link', '<form',
  'javascript:', 'vbscript:', 'data:text/html', 'onerror=', 'onload=', 'onclick=', 'onmouseover=',
  'onfocus=', 'eval(', 'function(', 'document.cookie', 'document.write', 'window.location',
  'innerhtml', 'outerhtml', '<?php', 'drop table', 'delete from', 'union select', 'insert into',
  ';--', 'process.env', 'require('
];

function containsDangerousCodeClient(raw) {
  if (typeof raw !== 'string') return false;
  const lower = raw.toLowerCase();
  return CLIENT_DANGEROUS_CODE_PATTERNS.some((pat) => lower.includes(pat));
}

const CHAT_FAB_POS_STORAGE_KEY = 'meja-main-chat-fab-pos';
const ROOM_EMOTES = Object.freeze({
  mock: 'Mengejek', laugh: 'Tertawa', smug: 'Pede', sweat: 'Gugup', angry: 'Kesal',
  clap: 'Tepuk tangan', cry: 'Menangis', gloom: 'Murung', star: 'Kagum'
});

const roomChatState = {
  roomKey: '',
  gameId: '',
  selfTag: '',
  open: false,
  unread: 0,
  sending: false,
  messages: [],
  seenIds: new Set(),
  toastTimer: null,
  closeTimer: null,
  suppressClickUntil: 0,
  fabPos: { rx: 1, ry: 1, x: 0, y: 0, initialized: false }
};

function loadChatFabRatios() {
  try {
    const raw = localStorage.getItem(CHAT_FAB_POS_STORAGE_KEY);
    if (!raw) return { rx: 1, ry: 1 };
    const parsed = JSON.parse(raw);
    const rx = Number(parsed?.rx);
    const ry = Number(parsed?.ry);
    return {
      rx: Number.isFinite(rx) ? Math.max(0, Math.min(1, rx)) : 1,
      ry: Number.isFinite(ry) ? Math.max(0, Math.min(1, ry)) : 1
    };
  } catch {
    return { rx: 1, ry: 1 };
  }
}

function saveChatFabRatios(rx, ry) {
  try {
    localStorage.setItem(
      CHAT_FAB_POS_STORAGE_KEY,
      JSON.stringify({ rx: Number(rx.toFixed(4)), ry: Number(ry.toFixed(4)) })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function getChatFabBounds() {
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const fabSize = vw <= 640 ? 52 : 56;
  const padX = vw <= 640 ? 12 : 20;
  const padTop = 64;
  const padBottom = vw <= 640 ? 14 : 20;
  const minX = padX;
  const maxX = Math.max(padX, vw - fabSize - padX);
  const minY = padTop;
  const maxY = Math.max(padTop, vh - fabSize - padBottom);
  return { vw, vh, fabSize, minX, maxX, minY, maxY };
}

function applyChatFabPosition(x, y, { persist = false } = {}) {
  const bounds = getChatFabBounds();
  const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, Math.round(x)));
  const clampedY = Math.max(bounds.minY, Math.min(bounds.maxY, Math.round(y)));
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  roomChatState.fabPos = {
    rx: (clampedX - bounds.minX) / spanX,
    ry: (clampedY - bounds.minY) / spanY,
    x: clampedX,
    y: clampedY,
    initialized: true
  };
  if (el.roomChatFab) {
    el.roomChatFab.classList.add('is-custom-pos');
    el.roomChatFab.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
  }
  if (persist) {
    saveChatFabRatios(roomChatState.fabPos.rx, roomChatState.fabPos.ry);
  }
}

function syncChatFabToViewport() {
  if (!el.roomChatFab) return;
  const bounds = getChatFabBounds();
  const { rx, ry } = roomChatState.fabPos.initialized ? roomChatState.fabPos : loadChatFabRatios();
  const x = bounds.minX + rx * (bounds.maxX - bounds.minX);
  const y = bounds.minY + ry * (bounds.maxY - bounds.minY);
  applyChatFabPosition(x, y, { persist: false });
}

function clearFloatingChatPositionStyles() {
  if (el.roomChatDrawer) {
    el.roomChatDrawer.classList.remove('is-fab-positioned', 'is-dragging-follow');
    el.roomChatDrawer.style.left = '';
    el.roomChatDrawer.style.top = '';
    el.roomChatDrawer.style.width = '';
    el.roomChatDrawer.style.maxHeight = '';
    el.roomChatDrawer.style.removeProperty('--chat-origin-x');
    el.roomChatDrawer.style.removeProperty('--chat-origin-y');
    el.roomChatDrawer.style.removeProperty('--chat-shift-x');
    el.roomChatDrawer.style.removeProperty('--chat-shift-y');
  }
  if (el.roomChatToast) {
    el.roomChatToast.style.left = '';
    el.roomChatToast.style.top = '';
    el.roomChatToast.style.right = '';
    el.roomChatToast.style.bottom = '';
  }
}

function positionRoomChatFromFab() {
  const ctx = getActiveOnlineChatContext();
  if (!ctx) {
    clearFloatingChatPositionStyles();
    return;
  }
  if (!roomChatState.fabPos.initialized) {
    syncChatFabToViewport();
  }
  const bounds = getChatFabBounds();
  const anchor = ctx.isUnoPlayAnchor ? el.unoInlineChatLogBtn.getBoundingClientRect() : null;
  const fs = anchor?.width || bounds.fabSize;
  const fx = anchor ? anchor.left : roomChatState.fabPos.x;
  const fy = anchor ? anchor.bottom - fs : roomChatState.fabPos.y;
  const vw = bounds.vw;
  const vh = bounds.vh;
  const margin = 12;
  const gap = 10;

  if (el.roomChatDrawer) {
    const dw = Math.min(364, Math.max(260, vw - margin * 2));
    const fabCenterX = fx + fs / 2;
    const fabCenterY = fy + fs / 2;

    let left = fabCenterX >= vw / 2 ? fx + fs - dw : fx;
    left = Math.max(margin, Math.min(vw - dw - margin, Math.round(left)));

    const spaceAbove = fy - margin;
    const spaceBelow = vh - (fy + fs) - margin;
    let placeBelow;
    if (fabCenterY < vh * 0.45) {
      placeBelow = spaceBelow >= 220 || spaceBelow >= spaceAbove;
    } else if (fabCenterY > vh * 0.55) {
      placeBelow = !(spaceAbove >= 220 || spaceAbove >= spaceBelow);
    } else {
      placeBelow = spaceBelow >= spaceAbove;
    }

    const availableSpace = Math.max(210, (placeBelow ? spaceBelow : spaceAbove) - gap);
    const maxH = Math.min(430, Math.round(availableSpace));
    const measuredH = el.roomChatDrawer.offsetHeight > 40 ? Math.min(el.roomChatDrawer.offsetHeight, maxH) : Math.min(390, maxH);

    let top = placeBelow ? fy + fs + gap : fy - measuredH - gap;
    top = Math.max(margin, Math.min(vh - measuredH - margin, Math.round(top)));

    const originX = Math.max(16, Math.min(dw - 16, Math.round(fabCenterX - left)));
    const originY = placeBelow ? '0%' : '100%';
    const shiftY = placeBelow ? '-10px' : '10px';
    const shiftX = fabCenterX >= vw / 2 ? '8px' : '-8px';

    el.roomChatDrawer.classList.add('is-fab-positioned');
    el.roomChatDrawer.style.left = `${left}px`;
    el.roomChatDrawer.style.top = `${top}px`;
    el.roomChatDrawer.style.width = `${dw}px`;
    el.roomChatDrawer.style.maxHeight = `${maxH}px`;
    el.roomChatDrawer.style.setProperty('--chat-origin-x', `${originX}px`);
    el.roomChatDrawer.style.setProperty('--chat-origin-y', originY);
    el.roomChatDrawer.style.setProperty('--chat-shift-x', shiftX);
    el.roomChatDrawer.style.setProperty('--chat-shift-y', shiftY);
  }

  if (el.roomChatToast) {
    const tw = Math.min(320, vw - margin * 2);
    const fabCenterX = fx + fs / 2;
    let tLeft = fabCenterX >= vw / 2 ? fx + fs - tw : fx;
    tLeft = Math.max(margin, Math.min(vw - tw - margin, Math.round(tLeft)));
    const toastPlaceBelow = fy < vh * 0.45;
    let tTop = toastPlaceBelow ? fy + fs + gap : fy - 56 - gap;
    tTop = Math.max(margin, Math.min(vh - 64 - margin, Math.round(tTop)));
    el.roomChatToast.style.left = `${tLeft}px`;
    el.roomChatToast.style.top = `${tTop}px`;
    el.roomChatToast.style.right = 'auto';
    el.roomChatToast.style.bottom = 'auto';
  }
}

function initDraggableChatFab() {
  if (!el.roomChatFab) return;
  syncChatFabToViewport();

  let dragging = false;
  let moved = false;
  let pointerId = null;
  let startPX = 0;
  let startPY = 0;
  let startFX = 0;
  let startFY = 0;
  let pendingX = 0;
  let pendingY = 0;
  let moveRaf = null;

  el.roomChatFab.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    dragging = true;
    moved = false;
    pointerId = e.pointerId;
    startPX = e.clientX;
    startPY = e.clientY;
    startFX = roomChatState.fabPos.x;
    startFY = roomChatState.fabPos.y;
    try {
      el.roomChatFab.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic pointer events
    }
  });

  el.roomChatFab.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const dx = e.clientX - startPX;
    const dy = e.clientY - startPY;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    el.roomChatFab.classList.add('is-dragging');
    if (roomChatState.open && el.roomChatDrawer) {
      el.roomChatDrawer.classList.add('is-dragging-follow');
    }
    pendingX = startFX + dx;
    pendingY = startFY + dy;
    if (!moveRaf) {
      moveRaf = requestAnimationFrame(() => {
        moveRaf = null;
        applyChatFabPosition(pendingX, pendingY, { persist: false });
        if (roomChatState.open) {
          positionRoomChatFromFab();
        }
      });
    }
  });

  const endDrag = (e) => {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    dragging = false;
    if (moveRaf) {
      cancelAnimationFrame(moveRaf);
      moveRaf = null;
    }
    el.roomChatFab.classList.remove('is-dragging');
    if (el.roomChatDrawer) {
      el.roomChatDrawer.classList.remove('is-dragging-follow');
    }
    if (moved) {
      roomChatState.suppressClickUntil = Date.now() + 260;
      applyChatFabPosition(startFX + (e.clientX - startPX), startFY + (e.clientY - startPY), {
        persist: true
      });
      positionRoomChatFromFab();
    }
    try {
      el.roomChatFab.releasePointerCapture(pointerId);
    } catch {
      // Ignore synthetic events
    }
    pointerId = null;
  };

  el.roomChatFab.addEventListener('pointerup', endDrag);
  el.roomChatFab.addEventListener('pointercancel', endDrag);
}

function formatChatTime(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function isMobileTouchViewport() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isCoarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  return vw < 980 || (isCoarse && Math.min(vw, vh) <= 540);
}

let lastSyncedMicEnabled = false;
const voiceChat = new VoiceChatManager({
  onStateChange: (state) => {
    const nextMic = Boolean(state?.micEnabled);
    if (nextMic !== lastSyncedMicEnabled) {
      lastSyncedMicEnabled = nextMic;
      sound.playVoiceToggle(nextMic);
    }
    syncRoomVoiceUI(state);
  },
  onError: (msg) => {
    if (!el.soundSettings.open) {
      showAlert(msg);
      return;
    }
    el.soundMicError.hidden = false;
    el.soundMicError.textContent = msg;
  }
});

function syncRoomVoiceUI(state = voiceChat.getState()) {
  const inRoom = Boolean(getActiveOnlineChatContext());
  el.roomAudioSettings.hidden = !inRoom;
  el.soundMic.checked = inRoom && state.micEnabled;
  el.soundMic.disabled = !inRoom || state.micBusy;
  el.soundPeers.checked = state.peerAudioEnabled;
  for (const [button, enabled, label] of [
    [el.roomChatVoiceBtn, state.micEnabled, state.micBusy ? 'Menunggu izin mikrofon…' : (state.micEnabled ? 'Matikan mic' : 'Nyalakan mic')],
    [el.roomChatSpeakerBtn, state.peerAudioEnabled, state.peerAudioEnabled ? 'Matikan suara teman' : 'Nyalakan suara teman']
  ]) {
    button.disabled = !inRoom || (button === el.roomChatVoiceBtn && state.micBusy);
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  document.getElementById('room-voice-resume').hidden = !inRoom || !state.playbackBlocked;
}

function getActiveOnlineChatContext() {
  if (
    (appState.view === 'seq_lobby' || appState.view === 'seq_play') &&
    sequenceOnlineClient.code && !sequenceOnlineClient.isSpectator
  ) {
    return {
      roomKey: `${URUT_KILAT_GAME_ID}:${sequenceOnlineClient.code}`,
      gameId: URUT_KILAT_GAME_ID,
      gameName: 'Urut Kilat',
      code: sequenceOnlineClient.code,
      client: sequenceOnlineClient,
      playerCount: appState.seqRoom?.players.length || 1,
      isPlayAnchor: appState.view === 'seq_play',
      sendChat: (text) => sequenceOnlineClient.sendChat(text),
      sendVoice: (signal) => sequenceOnlineClient.sendVoiceSignal(signal)
    };
  }
  if (
    (appState.view === 'lobby' || appState.view === 'play') &&
    appState.activeMode === 'online' &&
    onlineClient.code && !onlineClient.isSpectator
  ) {
    return {
      roomKey: `${MEJA_MEMORI_GAME_ID}:${onlineClient.code}`,
      gameId: MEJA_MEMORI_GAME_ID,
      gameName: 'Meja Memori',
      code: onlineClient.code,
      client: onlineClient,
      playerCount: appState.room?.players?.length || 1,
      isPlayAnchor: appState.view === 'play',
      sendChat: (text) => onlineClient.sendChat(text),
      sendVoice: (sig) => onlineClient.sendVoiceSignal(sig)
    };
  }
  if (
    (appState.view === 'uno_lobby' || appState.view === 'uno_play') &&
    appState.unoActiveMode === 'online' &&
    unoOnlineClient.code && !unoOnlineClient.isSpectator
  ) {
    return {
      roomKey: `${UNO_GAME_ID}:${unoOnlineClient.code}`,
      gameId: UNO_GAME_ID,
      gameName: 'UNO Klasik',
      code: unoOnlineClient.code,
      client: unoOnlineClient,
      playerCount: appState.unoState?.players?.length || 1,
      isPlayAnchor: appState.view === 'uno_play',
      isUnoPlayAnchor: appState.view === 'uno_play',
      sendChat: (text) => unoOnlineClient.sendChat(text),
      sendVoice: (sig) => unoOnlineClient.sendVoiceSignal(sig)
    };
  }
  if (
    (appState.view === 'catur_lobby' || appState.view === 'catur_play') &&
    caturModule?.onlineClient?.code && !caturModule.onlineClient.isSpectator
  ) {
    return {
      roomKey: `${CATUR_GAME_ID}:${caturModule.onlineClient.code}`,
      gameId: CATUR_GAME_ID,
      gameName: 'Catur Kayu',
      code: caturModule.onlineClient.code,
      client: caturModule.onlineClient,
      playerCount: caturModule.getOnlineRoom()?.players?.length || 1,
      isPlayAnchor: appState.view === 'catur_play',
      sendChat: (text) => caturModule.onlineClient.sendChat(text),
      sendVoice: (sig) => caturModule.onlineClient.sendVoiceSignal(sig)
    };
  }
  if (
    (appState.view === 'ludo_lobby' || appState.view === 'ludo_play') &&
    ludoModule?.onlineClient?.code && !ludoModule.onlineClient.isSpectator
  ) {
    return {
      roomKey: `${LUDO_GAME_ID}:${ludoModule.onlineClient.code}`,
      gameId: LUDO_GAME_ID,
      gameName: 'Ludo Kayu',
      code: ludoModule.onlineClient.code,
      client: ludoModule.onlineClient,
      playerCount: ludoModule.getOnlineRoom()?.players?.length || 1,
      isPlayAnchor: appState.view === 'ludo_play',
      sendChat: (text) => ludoModule.onlineClient.sendChat(text),
      sendVoice: (sig) => ludoModule.onlineClient.sendVoiceSignal(sig)
    };
  }
  if (
    (appState.view === 'snakes_lobby' || appState.view === 'snakes_play') &&
    snakesModule?.onlineClient?.code && !snakesModule.onlineClient.isSpectator
  ) {
    return {
      roomKey: `${SNAKES_GAME_ID}:${snakesModule.onlineClient.code}`,
      gameId: SNAKES_GAME_ID,
      gameName: 'Ular Tangga Klasik',
      code: snakesModule.onlineClient.code,
      client: snakesModule.onlineClient,
      playerCount: snakesModule.getOnlineRoom()?.players?.length || 1,
      isPlayAnchor: appState.view === 'snakes_play',
      sendChat: (text) => snakesModule.onlineClient.sendChat(text),
      sendVoice: (sig) => snakesModule.onlineClient.sendVoiceSignal(sig)
    };
  }
  if (
    (appState.view === 'sambung_lobby' || appState.view === 'sambung_play') &&
    sambungKataModule?.onlineClient?.code && !sambungKataModule.onlineClient.isSpectator
  ) {
    return {
      roomKey: `${SAMBUNG_KATA_GAME_ID}:${sambungKataModule.onlineClient.code}`,
      gameId: SAMBUNG_KATA_GAME_ID,
      gameName: 'Sambung Kata',
      code: sambungKataModule.onlineClient.code,
      client: sambungKataModule.onlineClient,
      playerCount: sambungKataModule.getOnlineRoom()?.players?.length || 1,
      isPlayAnchor: appState.view === 'sambung_play',
      sendChat: (text) => sambungKataModule.onlineClient.sendChat(text),
      sendVoice: (sig) => sambungKataModule.onlineClient.sendVoiceSignal(sig)
    };
  }
  if (
    (appState.view === 'property' || appState.view === 'property_play') &&
    propertyModule?.client?.code && !propertyModule.client.isSpectator
  ) {
    return {
      roomKey: `meja-properti:${propertyModule.client.code}`,
      gameId: 'meja-properti',
      gameName: 'Meja Properti',
      code: propertyModule.client.code,
      client: propertyModule.client,
      playerCount: propertyModule.client.publicState?.players?.length || propertyModule.client.room?.players?.length || 1,
      isPlayAnchor: appState.view === 'property_play',
      sendChat: (text) => propertyModule.client.sendChat(text),
      sendVoice: (sig) => propertyModule.client.sendVoiceSignal(sig)
    };
  }
  return null;
}

function hideRoomChatToast() {
  if (roomChatState.toastTimer) {
    clearTimeout(roomChatState.toastTimer);
    roomChatState.toastTimer = null;
  }
  if (el.roomChatToast) {
    el.roomChatToast.hidden = true;
  }
}

function renderRoomChatContent(element, msg) {
  const label = msg.emoteId && Object.hasOwn(ROOM_EMOTES, msg.emoteId) ? ROOM_EMOTES[msg.emoteId] : null;
  element.textContent = msg.text || '';
  element.classList.toggle('has-room-emote', Boolean(label));
  if (!label) return;
  const img = document.createElement('img');
  img.src = `/assets/emotes/${msg.emoteId}.webp?v=2`;
  img.alt = label;
  img.width = 48;
  img.height = 48;
  element.append(img);
}

function showRoomChatToast(msg, { isPlayAnchor = false, isUnoPlayAnchor = false } = {}) {
  if (!el.roomChatToast || !msg) return;
  if (roomChatState.toastTimer) {
    clearTimeout(roomChatState.toastTimer);
  }
  const seatIdx =
    Number.isInteger(msg.senderSeat) && msg.senderSeat >= 0 ? (msg.senderSeat % 4) + 1 : 1;
  if (el.roomChatToastBadge) {
    el.roomChatToastBadge.className = `room-chat-toast-badge is-p${seatIdx}`;
    el.roomChatToastBadge.textContent = `P${seatIdx}`;
  }
  if (el.roomChatToastName) {
    el.roomChatToastName.textContent = msg.senderName || 'Pemain';
  }
  if (el.roomChatToastText) {
    renderRoomChatContent(el.roomChatToastText, msg);
  }
  el.roomChatToast.classList.remove('is-play-anchor', 'is-uno-play-anchor');
  el.roomChatToast.hidden = false;
  roomChatState.toastTimer = setTimeout(() => {
    roomChatState.toastTimer = null;
    if (el.roomChatToast) el.roomChatToast.hidden = true;
  }, 4500);
}

function createRoomChatBubbleNode(msg) {
  const isSelf = Boolean(roomChatState.selfTag && msg.senderTag === roomChatState.selfTag);
  const seatIdx =
    Number.isInteger(msg.senderSeat) && msg.senderSeat >= 0 ? (msg.senderSeat % 4) + 1 : 0;

  const row = document.createElement('div');
  row.className = `room-chat-msg${isSelf ? ' is-self' : ''}${seatIdx > 0 ? ` is-p${seatIdx}` : ''}`;

  const meta = document.createElement('div');
  meta.className = 'room-chat-msg-meta';

  const dot = document.createElement('span');
  dot.className = 'room-chat-sender-dot';
  dot.setAttribute('aria-hidden', 'true');

  const sender = document.createElement('span');
  sender.className = 'room-chat-sender-name';
  sender.textContent = isSelf ? 'Anda' : msg.senderName || 'Pemain';

  const time = document.createElement('span');
  time.textContent = formatChatTime(msg.at);

  meta.append(dot, sender, time);

  const bubble = document.createElement('p');
  bubble.className = 'room-chat-bubble';
  renderRoomChatContent(bubble, msg);

  row.append(meta, bubble);
  return row;
}

function renderRoomChatMessages({ scrollToBottom = true } = {}) {
  if (!el.roomChatMessages || !el.roomChatEmpty) return;
  el.roomChatMessages.querySelectorAll('.room-chat-msg').forEach((node) => node.remove());
  el.roomChatEmpty.hidden = roomChatState.messages.length > 0;
  if (roomChatState.messages.length === 0) return;

  const fragment = document.createDocumentFragment();
  for (const msg of roomChatState.messages) {
    fragment.appendChild(createRoomChatBubbleNode(msg));
  }
  el.roomChatMessages.appendChild(fragment);
  if (scrollToBottom) {
    el.roomChatMessages.scrollTop = el.roomChatMessages.scrollHeight;
  }
}

function resetRoomChatState() {
  hideRoomChatToast();
  roomChatState.roomKey = '';
  roomChatState.gameId = '';
  roomChatState.selfTag = '';
  roomChatState.open = false;
  roomChatState.unread = 0;
  roomChatState.sending = false;
  roomChatState.messages = [];
  roomChatState.seenIds.clear();
  if (el.roomChatInput) el.roomChatInput.value = '';
  renderRoomChatMessages();
  syncRoomChatUI();
}

function syncRoomChatUI() {
  const ctx = getActiveOnlineChatContext();
  voiceChat.setRoomContext(ctx?.roomKey || null, ctx?.sendVoice || null,
    ctx?.roomKey === roomChatState.roomKey ? roomChatState.selfTag : '');
  syncRoomVoiceUI();

  if (el.roomChatFab) {
    el.roomChatFab.hidden = !ctx || ctx.isUnoPlayAnchor;
  }
  if (el.memPlayChatBtn) {
    el.memPlayChatBtn.hidden = true;
  }
  if (el.unoPlayChatBtn) {
    el.unoPlayChatBtn.hidden = true;
  }
  if (el.unoInlineChatWrap) {
    el.unoInlineChatWrap.hidden = !ctx?.isUnoPlayAnchor;
  }

  if (!ctx) {
    roomChatState.open = false;
    hideRoomChatToast();
  }

  if (el.roomChatDrawer) {
    const showDrawer = Boolean(ctx && roomChatState.open);
    el.roomChatDrawer.classList.remove('is-play-anchor', 'is-uno-play-anchor');
    el.roomChatDrawer.setAttribute('aria-hidden', String(!showDrawer));
    if (ctx) {
      if (el.roomChatTitle) el.roomChatTitle.textContent = `Chat ${ctx.gameName}`;
      if (el.roomChatSubtitle) {
        el.roomChatSubtitle.textContent = `Room ${ctx.code} · ${ctx.playerCount} Pemain`;
      }
    }
    if (showDrawer) {
      if (roomChatState.closeTimer) {
        clearTimeout(roomChatState.closeTimer);
        roomChatState.closeTimer = null;
      }
      const wasHidden = el.roomChatDrawer.hidden;
      el.roomChatDrawer.hidden = false;
      positionRoomChatFromFab();
      if (wasHidden) {
        requestAnimationFrame(() => {
          if (roomChatState.open && el.roomChatDrawer) {
            positionRoomChatFromFab();
            el.roomChatDrawer.classList.add('is-open');
          }
        });
      } else {
        el.roomChatDrawer.classList.add('is-open');
      }
    } else {
      el.roomChatDrawer.classList.remove('is-open');
      if (!ctx) {
        if (roomChatState.closeTimer) {
          clearTimeout(roomChatState.closeTimer);
          roomChatState.closeTimer = null;
        }
        el.roomChatDrawer.hidden = true;
      } else if (!el.roomChatDrawer.hidden && !roomChatState.closeTimer) {
        roomChatState.closeTimer = setTimeout(() => {
          roomChatState.closeTimer = null;
          if (!roomChatState.open && el.roomChatDrawer) {
            el.roomChatDrawer.hidden = true;
          }
        }, 190);
      }
    }
  }

  if (el.roomChatToast && ctx) {
    el.roomChatToast.classList.remove('is-play-anchor', 'is-uno-play-anchor');
    positionRoomChatFromFab();
  }

  const hasUnread = Boolean(ctx && !roomChatState.open && roomChatState.unread > 0);
  const unreadLabel = roomChatState.unread > 99 ? '99+' : String(roomChatState.unread);
  document.querySelectorAll('[data-room-chat-trigger]').forEach((btn) => {
    const isExpanded = Boolean(ctx && roomChatState.open && !btn.hidden);
    btn.setAttribute('aria-expanded', String(isExpanded));
    btn.classList.toggle('is-active', isExpanded);
    btn.classList.toggle('has-unread', hasUnread);
    const badge = btn.querySelector('[data-room-chat-badge]');
    if (badge) {
      badge.hidden = !hasUnread;
      badge.textContent = hasUnread ? unreadLabel : '0';
    }
  });
}

function setRoomChatOpen(nextOpen, { focusInput = false, forceFocus = false } = {}) {
  const ctx = getActiveOnlineChatContext();
  if (nextOpen && !ctx) return;

  roomChatState.open = Boolean(nextOpen);
  if (roomChatState.open) {
    roomChatState.unread = 0;
    hideRoomChatToast();
  } else {
    const emotes = document.getElementById('room-chat-emote-menu');
    if (emotes) emotes.open = false;
    el.appShell?.classList.remove('is-typing-drawer-chat');
    el.roomChatDrawer?.classList.remove('is-typing-mode');
    if (document.activeElement === el.roomChatInput) {
      el.roomChatInput.blur();
    }
  }
  syncRoomChatUI();

  if (roomChatState.open) {
    if (el.roomChatMessages) {
      el.roomChatMessages.scrollTop = el.roomChatMessages.scrollHeight;
    }
    if (el.roomChatInput && (forceFocus || (focusInput && !isMobileTouchViewport()))) {
      requestAnimationFrame(() => el.roomChatInput.focus());
    }
  }
}

function syncRoomChatFromRoom(room, gameId) {
  if (!room || !room.code) return;
  const nextKey = `${gameId}:${room.code}`;
  if (roomChatState.roomKey !== nextKey) {
    hideRoomChatToast();
    roomChatState.roomKey = nextKey;
    roomChatState.gameId = gameId;
    roomChatState.selfTag = '';
    roomChatState.open = false;
    roomChatState.unread = 0;
    roomChatState.messages = [];
    roomChatState.seenIds.clear();
  }
  if (room.yourChatTag) {
    roomChatState.selfTag = room.yourChatTag;
  }

  let added = false;
  if (Array.isArray(room.chatMessages)) {
    for (const msg of room.chatMessages) {
      if (!msg?.id || roomChatState.seenIds.has(msg.id)) continue;
      roomChatState.seenIds.add(msg.id);
      roomChatState.messages.push(msg);
      added = true;
    }
    if (roomChatState.messages.length > 80) {
      roomChatState.messages.splice(0, roomChatState.messages.length - 80);
    }
  }

  if (added || el.roomChatMessages?.querySelectorAll('.room-chat-msg').length === 0) {
    renderRoomChatMessages({ scrollToBottom: roomChatState.open });
  }
  syncRoomChatUI();
}

function handleIncomingRoomEmote(payload, gameId) {
  const ctx = getActiveOnlineChatContext();
  if (ctx?.gameId !== gameId || !payload?.id || !Object.hasOwn(ROOM_EMOTES, payload.emoteId)) return;
  handleIncomingRoomChat({
    id: `emote:${payload.id}`,
    senderTag: payload.senderTag,
    senderSeat: payload.senderSeat,
    senderName: payload.playerName,
    emoteId: payload.emoteId,
    at: payload.at
  }, gameId, ctx.code);
}

function handleIncomingRoomChat(msg, gameId, overrideCode = '') {
  if (!msg?.id) return;
  const activeCode =
    overrideCode ||
    (gameId === MEJA_MEMORI_GAME_ID
      ? appState.activeMode === 'online'
        ? onlineClient.code
        : ''
      : gameId === UNO_GAME_ID
        ? appState.unoActiveMode === 'online'
          ? unoOnlineClient.code
          : ''
        : gameId === CATUR_GAME_ID
          ? caturModule?.onlineClient?.code || ''
          : gameId === LUDO_GAME_ID
            ? ludoModule?.onlineClient?.code || ''
            : gameId === SNAKES_GAME_ID
              ? snakesModule?.onlineClient?.code || ''
              : gameId === SAMBUNG_KATA_GAME_ID
                ? sambungKataModule?.onlineClient?.code || ''
                : gameId === 'meja-properti'
                  ? propertyModule?.client?.code || ''
                  : '');
  if (!activeCode) return;

  const expectedKey = `${gameId}:${activeCode}`;
  if (roomChatState.roomKey && roomChatState.roomKey !== expectedKey) return;
  if (!roomChatState.roomKey) {
    roomChatState.roomKey = expectedKey;
    roomChatState.gameId = gameId;
  }

  if (roomChatState.seenIds.has(msg.id)) return;
  roomChatState.seenIds.add(msg.id);
  roomChatState.messages.push(msg);
  if (roomChatState.messages.length > 80) {
    roomChatState.messages.shift();
  }

  const isSelf = Boolean(roomChatState.selfTag && msg.senderTag === roomChatState.selfTag);
  if (!msg.emoteId) sound.playChatPop({ isSelf });
  else if (gameId !== UNO_GAME_ID || appState.view !== 'uno_play') sound.playUnoEmote(msg.emoteId);

  const container = el.roomChatMessages;
  const wasNearBottom = container
    ? container.scrollHeight - container.scrollTop - container.clientHeight < 64
    : true;

  if (container && el.roomChatEmpty) {
    el.roomChatEmpty.hidden = true;
    container.appendChild(createRoomChatBubbleNode(msg));
    while (container.querySelectorAll('.room-chat-msg').length > 80) {
      container.querySelector('.room-chat-msg')?.remove();
    }
    if (roomChatState.open && (isSelf || wasNearBottom)) {
      container.scrollTop = container.scrollHeight;
    }
  }

  const ctx = getActiveOnlineChatContext();
  if (!roomChatState.open && !isSelf && ctx && ctx.roomKey === expectedKey) {
    roomChatState.unread += 1;
    showRoomChatToast(msg, { isPlayAnchor: ctx.isPlayAnchor, isUnoPlayAnchor: ctx.isUnoPlayAnchor });
  }
  syncRoomChatUI();
}

async function submitRoomChatText(rawText, { clearInput = false, source = 'drawer' } = {}) {
  const ctx = getActiveOnlineChatContext();
  if (!ctx || roomChatState.sending) return;
  if (containsDangerousCodeClient(rawText)) {
    showAlert('Pesan chat mengandung pola kode atau skrip yang tidak diizinkan.');
    return;
  }
  const clean = typeof rawText === 'string'
    ? rawText.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
    : '';
  if (!clean) return;

  roomChatState.sending = true;
  if (el.roomChatSendBtn) el.roomChatSendBtn.disabled = true;
  if (el.unoInlineChatSend) el.unoInlineChatSend.disabled = true;
  el.roomChatQuick?.querySelectorAll('.room-chat-chip').forEach((chip) => {
    chip.disabled = true;
  });

  try {
    const res = await ctx.sendChat(clean);
    if (clearInput) {
      if (source === 'inline' && el.unoInlineChatInput) el.unoInlineChatInput.value = '';
      if (source !== 'inline' && el.roomChatInput) el.roomChatInput.value = '';
    }
    if (res?.message) {
      handleIncomingRoomChat(res.message, ctx.gameId);
    }
    if (el.roomChatMessages) {
      el.roomChatMessages.scrollTop = el.roomChatMessages.scrollHeight;
    }
    if (clearInput) {
      if (isMobileTouchViewport()) {
        if (source === 'inline' && document.activeElement === el.unoInlineChatInput) {
          el.unoInlineChatInput.blur();
        } else if (source !== 'inline' && document.activeElement === el.roomChatInput) {
          el.roomChatInput.blur();
        }
      } else {
        if (source === 'inline' && el.unoInlineChatInput) {
          el.unoInlineChatInput.focus();
        } else if (source !== 'inline' && el.roomChatInput && roomChatState.open) {
          el.roomChatInput.focus();
        }
      }
    }
  } catch (err) {
    showAlert(err.message);
  } finally {
    roomChatState.sending = false;
    if (el.roomChatSendBtn) el.roomChatSendBtn.disabled = false;
    if (el.unoInlineChatSend) el.unoInlineChatSend.disabled = false;
    el.roomChatQuick?.querySelectorAll('.room-chat-chip').forEach((chip) => {
      chip.disabled = false;
    });
  }
}

// =====================================================
// GAME INSTANCES
// =====================================================
const board = new CanvasBoard(el.canvas, {
  onHoverCard: () => sound.playCardHover(),
  onCardClick: async (cardIndex) => {
    if (appState.activeMode === 'online') {
      if (appState.pendingFlip) return;
      appState.pendingFlip = true;
      try {
        sound.playFlip();
        await onlineClient.flipCard(cardIndex);
      } catch (err) {
        showAlert(err.message);
      } finally {
        appState.pendingFlip = false;
      }
    } else {
      localEngine.flipCard(cardIndex);
    }
  }
});

const localEngine = new LocalGameEngine({
  onAudio: (event, arg) => {
    if (event === 'flip') sound.playFlip();
    else if (event === 'match') sound.playMatch(arg);
    else if (event === 'mismatch') sound.playMismatch();
    else if (event === 'timeout') sound.playTimeout();
    else if (event === 'surrender') sound.playSurrender();
    else if (event === 'skill') sound.playSkill();
    else if (event === 'win') sound.playWin();
  },
  onChange: (state) => {
    if (appState.activeMode === 'online') return;
    persistMemLocalSnapshot();
    renderLocalPlay(state);
  }
});

const onlineClient = new OnlineClient({
  onEmote: (payload) => handleIncomingRoomEmote(payload, MEJA_MEMORI_GAME_ID),
  onConnectionChange: (status) => {
    sound.syncConnectionState('mem', status);
    if (appState.activeMode !== 'online') return;
    el.onlineConnInfo.hidden = false;
    if (status === 'connected') el.onlineConnInfo.textContent = 'Langsung';
    else if (status === 'reconnecting') el.onlineConnInfo.textContent = 'Menyambung...';
    else if (status === 'disconnected') el.onlineConnInfo.textContent = 'Terputus';
  },
  onError: (msg) => {
    showAlert(msg);
  },
  onChat: (msg) => {
    handleIncomingRoomChat(msg, MEJA_MEMORI_GAME_ID);
  },
  onVoice: (payload) => {
    voiceChat.handleSignal(payload);
  },
  onRoomState: (room, playerIndex) => {
    const wasInPlay = appState.view === 'play';
    appState.room = room;
    appState.playerIndex = playerIndex;

    if (appState.activeMode !== 'online') return;

    let showedLobbyToast = false;
    if (
      room.lastEvent &&
      room.lastEvent.id !== appState.lastOnlineEventId &&
      (room.lastEvent.type === 'host_changed' ||
        room.lastEvent.type === 'player_left' ||
        room.lastEvent.type === 'host_return_lobby') &&
      room.lastEvent.message
    ) {
      appState.lastOnlineEventId = room.lastEvent.id;
      showAlert(room.lastEvent.message, 'info', 3000);
      showedLobbyToast = true;
    }

    syncRoomChatFromRoom(room, MEJA_MEMORI_GAME_ID);

    const meSeat = room.players?.[playerIndex];
    const liveNow = room.status === 'playing' || room.status === 'peeking';
    if (room.status === 'waiting') {
      appState.memLobbyOverride = false;
      appState.pendingFlip = false;
      setView('lobby');
      renderLobby(room, playerIndex);
      if (wasInPlay && !showedLobbyToast) {
        showAlert('Host mengembalikan semua pemain ke lobi room.', 'info', 3200);
      }
    } else if (appState.memLobbyOverride && (!liveNow || meSeat?.surrendered || meSeat?.waitingNextRound)) {
      setView('lobby');
      renderLobby(room, playerIndex);
    } else {
      appState.memLobbyOverride = false;
      setView('play');
      renderOnlinePlay(room, playerIndex);
    }
  }
});

const sequenceGame = new SequenceCanvasGame(el.seqCanvas, {
  onStateChange: (state) => {
    if (appState.view !== 'seq_play') return;
    renderSequencePlay(state);
  }
});

const sequenceOnlineClient = new SequenceOnlineClient({
  onEmote: (payload) => handleIncomingRoomEmote(payload, URUT_KILAT_GAME_ID),
  onRoomState: renderSequenceRoom,
  onConnectionChange: (status) => {
    if (appState.seqConnection === status) return;
    appState.seqConnection = status;
    el.seqRoomConnection.textContent = {
      connected: 'Terhubung',
      connecting: 'Menyambung…',
      reconnecting: 'Menyambung ulang…'
    }[status] || '';
    if (appState.view === 'seq_play' && appState.seqRoom) renderSequenceRoom(appState.seqRoom);
  },
  onError: exitSequenceConnection,
  onKicked: (payload) => exitSequenceConnection(payload?.message || 'Anda dikeluarkan dari room.'),
  onChat: (msg) => handleIncomingRoomChat(msg, URUT_KILAT_GAME_ID, sequenceOnlineClient.code),
  onVoice: (payload) => voiceChat.handleSignal(payload)
});

function exitSequenceConnection(message) {
  appState.seqRoom = null;
  if (appState.view === 'seq_lobby' || appState.view === 'seq_play') setView('seq_setup');
  showAlert(message);
}

async function runSequenceAction(action) {
  try {
    return await action();
  } catch (err) {
    showAlert(err.message);
  }
}

async function leaveSequenceRoom(options = {}) {
  appState.seqRoom = null;
  await sequenceOnlineClient.leaveRoom();
  resetRoomChatState();
  setView('seq_setup', options);
}

async function exitSequenceTournament() {
  const { tournamentCode } = appState.seqRoom;
  appState.seqRoom = null;
  await sequenceOnlineClient.leaveRoom();
  resetRoomChatState();
  const module = await ensureTournamentModule();
  module?.clearActiveMatch?.();
  if (tournamentCode) await module?.openByCode(tournamentCode);
  else module?.openHome();
}

function renderSequenceRoom(room, playerIndex = sequenceOnlineClient.playerIndex) {
  appState.seqRoom = room;
  if (appState.seqMode !== 'online') {
    appState.seqMode = 'online';
    refreshSeqSetupDisplays();
  }
  if (room.status === 'lobby' || (room.phase === 'waiting' && !room.isTournamentRoom)) {
    if (appState.view !== 'seq_lobby') setView('seq_lobby');
    const config = room.config || room;
    const self = room.players.find((p) => p.id === sequenceOnlineClient.playerId);
    const allReady = room.players.length >= 2 &&
      room.players.every((p) => p.connected && (p.id === room.hostPlayerId || p.ready));
    el.seqRoomCode.textContent = room.code;
    el.seqRoomRules.textContent = `${config.tileCount} ubin · Tempo ${config.speedMode} · ${room.visibility === 'private' ? 'Privat' : 'Publik'}`;
    renderOnlineLobbyBanner(el.seqRoomRules.closest('section'), room, { gameId: URUT_KILAT_GAME_ID, titleElement: document.getElementById('seq-lobby-title'), summaryElement: el.seqRoomRules });
    el.seqRoomReadyBtn.hidden = room.isHost || room.isTournamentRoom;
    el.seqRoomReadyBtn.textContent = self?.ready ? 'Batalkan Siap' : 'Siap';
    el.seqRoomReadyBtn.setAttribute('aria-pressed', String(Boolean(self?.ready)));
    el.seqRoomStartBtn.hidden = !room.isHost;
    el.seqRoomStartBtn.disabled = !allReady;
    el.seqRoomNote.textContent = allReady ? 'Pemain siap.' : 'Menunggu minimal dua pemain terhubung dan siap.';
    renderBoardLobbySeats(el.seqRoomSeats, {
      room,
      viewerPlayerId: sequenceOnlineClient.playerId,
      onKick: (id) => runSequenceAction(() => sequenceOnlineClient.kickPlayer(id))
    });
    renderBoardJoinRequests({
      wrapEl: el.seqRoomRequests,
      listEl: el.seqRoomRequestList,
      isHost: room.isHost,
      requests: room.joinRequests,
      onRespond: (id, accept) => runSequenceAction(() => sequenceOnlineClient.respondJoinRequest(id, accept))
    });
  } else {
    const state = { ...(room.game || room), mode: 'online', yourIndex: playerIndex };
    const canPlay = appState.seqConnection === 'connected' && !room.isPaused && !room.isSpectator &&
      state.phase === 'input' && state.currentTurn === playerIndex;
    if (appState.view !== 'seq_play') setView('seq_play');
    sequenceGame.applyOnlineState(state, canPlay ? async (tileIndex) => {
      if (appState.seqTilePending) return;
      appState.seqTilePending = true;
      try {
        await runSequenceAction(() => sequenceOnlineClient.pressTile(tileIndex));
      } finally {
        appState.seqTilePending = false;
      }
    } : null);
    renderSequencePlay(state);
  }
  syncRoomChatFromRoom(room, URUT_KILAT_GAME_ID);
}

// =====================================================
// UNO KLASIK INSTANCES & HELPERS
// =====================================================
let unoCalloutHideTimer = null;
let unoAutoDrawTimer = null;
let unoAutoDrawStateKey = '';
let unoColorPickTimer = null;
let unoColorPicking = false;
let unoLastEmoteSentAt = 0;
let unoBotReplyEmoteTimer = null;

function closeUnoEmotePicker() {
  if (el.unoEmotePicker) el.unoEmotePicker.hidden = true;
  if (el.unoEmoteToggleBtn) el.unoEmoteToggleBtn.setAttribute('aria-expanded', 'false');
}

function clearUnoBotEmoteTimer() {
  if (unoBotReplyEmoteTimer) {
    clearTimeout(unoBotReplyEmoteTimer);
    unoBotReplyEmoteTimer = null;
  }
}

function clearUnoAutoDraw() {
  if (unoAutoDrawTimer) {
    clearTimeout(unoAutoDrawTimer);
    unoAutoDrawTimer = null;
  }
  unoAutoDrawStateKey = '';
}

function resetUnoColorPickUI() {
  if (unoColorPickTimer) {
    clearTimeout(unoColorPickTimer);
    unoColorPickTimer = null;
  }
  unoColorPicking = false;
  if (!el.unoColorModal) return;
  el.unoColorModal.querySelectorAll('.uno-color-btn').forEach((btn) => {
    btn.classList.remove('is-picked', 'is-dimmed');
  });
}

function triggerUnoColorPick(color) {
  if (!color || unoColorPicking || !el.unoColorModal || el.unoColorModal.hidden) return;
  const targetBtn = el.unoColorModal.querySelector(`.uno-color-btn[data-color="${color}"]`);
  if (!targetBtn) return;

  unoColorPicking = true;
  sound.playCardSlide();
  el.unoColorModal.querySelectorAll('.uno-color-btn').forEach((btn) => {
    btn.classList.toggle('is-picked', btn === targetBtn);
    btn.classList.toggle('is-dimmed', btn !== targetBtn);
  });

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  const commit = () => {
    unoColorPickTimer = null;
    resetUnoColorPickUI();
    runUnoAction(() =>
      appState.unoActiveMode === 'online'
        ? unoOnlineClient.chooseColor(color)
        : unoLocalRunner.chooseColor(color)
    );
  };

  if (reduced) {
    commit();
  } else {
    unoColorPickTimer = setTimeout(commit, 260);
  }
}

const UNO_RING_CIRCUMFERENCE = 2 * Math.PI * 24;

function stopUnoCountdown() {
  if (appState.unoCountdownTimer) {
    clearInterval(appState.unoCountdownTimer);
    appState.unoCountdownTimer = null;
  }
  appState.unoCountdownDeadline = 0;
  if (el.unoViewerProfile) {
    el.unoViewerProfile.classList.remove('is-active-turn', 'is-low');
  }
  if (el.unoViewerTimerBadge) {
    el.unoViewerTimerBadge.hidden = true;
  }
  if (el.unoViewerTimerRing) {
    el.unoViewerTimerRing.style.strokeDashoffset = String(UNO_RING_CIRCUMFERENCE);
  }
}

function startUnoCountdown(remainingMs, totalMs = 20000, isViewerTurn = false) {
  stopUnoCountdown();
  if (!isViewerTurn || !remainingMs || remainingMs <= 0 || !el.unoViewerProfile) return;
  const fullDuration = Math.max(remainingMs, totalMs || remainingMs);
  appState.unoCountdownDeadline = performance.now() + remainingMs;
  const tick = () => {
    const rem = Math.max(0, appState.unoCountdownDeadline - performance.now());
    const sec = Math.ceil(rem / 1000);
    const frac = Math.max(0, Math.min(1, rem / fullDuration));
    el.unoViewerProfile.classList.add('is-active-turn');
    el.unoViewerProfile.classList.toggle('is-low', sec <= 5);
    if (el.unoViewerTimerBadge) {
      el.unoViewerTimerBadge.hidden = false;
      el.unoViewerTimerBadge.textContent = `${sec}d`;
    }
    if (el.unoViewerTimerRing) {
      el.unoViewerTimerRing.style.strokeDashoffset = (UNO_RING_CIRCUMFERENCE * (1 - frac)).toFixed(2);
    }
    sound.syncTurnState('uno-timer', true, sec);
    if (rem <= 0) stopUnoCountdown();
  };
  tick();
  appState.unoCountdownTimer = setInterval(tick, 120);
}

function showUnoCallout(text, { warn = false, variant = '', durationMs = 2800 } = {}) {
  if (!text || !el.unoCallout) return;
  if (unoCalloutHideTimer) {
    clearTimeout(unoCalloutHideTimer);
    unoCalloutHideTimer = null;
  }
  el.unoCallout.classList.remove(
    'is-p1',
    'is-p2',
    'is-p3',
    'is-p4',
    'is-warn',
    'is-skip',
    'is-reverse',
    'is-penalty',
    'is-draw',
    'is-uno',
    'is-wild'
  );
  if (warn) el.unoCallout.classList.add('is-warn');
  if (variant) el.unoCallout.classList.add(`is-${variant}`);
  el.unoCalloutText.textContent = text;
  el.unoCallout.hidden = false;
  // Restart pop animation so consecutive moves visibly animate
  el.unoCallout.style.animation = 'none';
  void el.unoCallout.offsetWidth;
  el.unoCallout.style.animation = '';
  unoCalloutHideTimer = setTimeout(() => {
    el.unoCallout.hidden = true;
    unoCalloutHideTimer = null;
  }, durationMs);
}

function announceUnoLive(message) {
  if (!el.unoLiveRegion || !message) return;
  el.unoLiveRegion.textContent = message;
}

async function runUnoAction(fn) {
  if (appState.unoPendingAction || appState.unoState?.handoffPending || el.unoSevenSwapDialog.open) return;
  clearUnoAutoDraw();
  appState.unoPendingAction = true;
  hideAlert();
  try {
    await fn();
  } catch (err) {
    showAlert(err.message);
  } finally {
    appState.unoPendingAction = false;
  }
}

let unoSelectedSwap = null;

function playUnoSelectedCard(card) {
  const state = appState.unoState;
  if (!card || !state?.playableCardIds?.includes(card.id) || appState.unoPendingAction || el.unoSevenSwapDialog.open) return;
  const viewerId = state.viewerPlayerId;
  const hand = state.players.find((p) => p.id === viewerId)?.hand || [];
  const isDrawn = state.status === 'WAITING_DRAWN_ACTION';
  const submit = (targetId) => runUnoAction(() => {
    const client = appState.unoActiveMode === 'online' ? unoOnlineClient : unoLocalRunner;
    return isDrawn ? client.resolveDrawn('play', targetId) : client.playCard(card.id, targetId);
  });
  if (card.value === '7' && state.config?.manualSevenSwap && hand.length > 1) {
    const opponents = state.players.filter((p) => p.id !== viewerId && isPlayerPlaying(p));
    if (opponents.length > 1) {
      unoSelectedSwap = { viewerId, version: state.stateVersion };
      const buttons = opponents.map((p) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'count-pill';
        button.textContent = `${p.name} (${p.cardCount} kartu)`;
        button.addEventListener('click', () => {
          el.unoSevenSwapDialog.close();
          submit(p.id);
        });
        return button;
      });
      el.unoSevenSwapTargets.replaceChildren(...buttons);
      clearUnoAutoDraw();
      el.unoSevenSwapDialog.showModal();
      return;
    }
  }
  submit();
}

const unoCanvas = new UnoTableCanvas(el.unoCanvas, {
  onPlayCard: playUnoSelectedCard,
  onDrawClick: () => {
    if (!appState.unoState) return;
    if (appState.unoState.status === 'CHALLENGE_WD4') {
      runUnoAction(() =>
        appState.unoActiveMode === 'online'
          ? unoOnlineClient.respondChallenge('accept')
          : unoLocalRunner.respondChallenge('accept')
      );
      return;
    }
    if (appState.unoState.status !== 'PLAYING') return;
    runUnoAction(() =>
      appState.unoActiveMode === 'online' ? unoOnlineClient.drawCard() : unoLocalRunner.drawCard()
    );
  },
  onShortcut: (kind) => {
    if (kind === 'uno') {
      el.unoCallBtn?.click();
    } else if (kind === 'catch') {
      el.unoCatchBtn?.click();
    }
  },
  onDealTick: () => {
    sound.playCardSlide();
  },
  onRevealTick: (stepIdx) => {
    sound.playUnoRouletteTick(stepIdx);
  },
  onRevealHit: (count) => {
    sound.playUnoRouletteHit(count);
  },
  onHoverCard: () => {
    sound.playCardHover();
  },
  onInvalidCard: () => {
    sound.playInvalidClick();
  }
});

const unoLocalRunner = new UnoLocalRunner({
  onError: (msg) => showAlert(msg),
  onStateChange: (state) => {
    if (appState.unoActiveMode !== 'solo') return;
    appState.unoState = state;
    persistUnoSoloSnapshot();
    setView('uno_play');
    renderUnoPlay(state, state.viewerPlayerId);
  }
});

const unoOnlineClient = new UnoOnlineClient({
  onConnectionChange: (status) => {
    sound.syncConnectionState('uno', status);
    if (appState.unoActiveMode !== 'online' || !el.unoConnInfo) return;
    el.unoConnInfo.hidden = false;
    if (status === 'connected') el.unoConnInfo.textContent = 'Langsung';
    else if (status === 'reconnecting') el.unoConnInfo.textContent = 'Menyambung...';
    else if (status === 'disconnected') el.unoConnInfo.textContent = 'Terputus';
    else if (status === 'connecting') el.unoConnInfo.textContent = 'Menghubungkan...';
  },
  onError: (msg) => showAlert(msg),
  onEmote: (payload) => {
    handleIncomingRoomEmote(payload, UNO_GAME_ID);
    if (appState.view !== 'uno_play' || appState.unoActiveMode !== 'online') return;
    if (!payload?.playerId || !payload?.emoteId) return;
    if (payload.playerId === unoOnlineClient.playerId) return; // Already shown optimistically on sender
    unoCanvas.showEmote(payload.playerId, payload.emoteId);
    sound.playUnoEmote(payload.emoteId);
  },
  onChat: (msg) => {
    handleIncomingRoomChat(msg, UNO_GAME_ID);
  },
  onVoice: (payload) => {
    voiceChat.handleSignal(payload);
  },
  onKicked: (payload) => {
    if (appState.unoActiveMode !== 'online') return;
    clearUnoAutoDraw();
    stopUnoCountdown();
    resetRoomChatState();
    appState.unoState = null;
    appState.unoActiveMode = 'solo';
    setView('uno_setup');
    switchUnoSetupMode('online_join');
    showAlert(payload?.message || 'Anda telah dikeluarkan dari room oleh Host.');
  },
  onRoomState: (room) => {
    if (appState.unoActiveMode !== 'online') return;
    const wasInPlay = appState.view === 'uno_play';
    appState.unoState = room;
    syncRoomChatFromRoom(room, UNO_GAME_ID);
    const viewerSeat = (room.players || []).find((p) => p.id === room.viewerPlayerId);
    const isLive = UNO_LIVE_STATUSES.includes(room.status);
    const viewerOut = Boolean(
      viewerSeat &&
        (viewerSeat.surrendered ||
          viewerSeat.eliminated ||
          viewerSeat.finished ||
          viewerSeat.waitingNextRound)
    );
    if (room.status === 'LOBBY') {
      clearUnoAutoDraw();
      resetUnoColorPickUI();
      clearUnoBotEmoteTimer();
      appState.unoLobbyOverride = false;
      setView('uno_lobby');
      renderUnoLobby(room);
      if (wasInPlay) {
        showAlert('Host mengembalikan semua pemain ke lobi room.', 'info', 3200);
      }
    } else if (appState.unoLobbyOverride && (!isLive || viewerOut)) {
      setView('uno_lobby');
      renderUnoLobby(room);
    } else {
      appState.unoLobbyOverride = false;
      setView('uno_play');
      renderUnoPlay(room, room.viewerPlayerId);
    }
  }
});

function normalizeUnoInitialHand(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 7;
  return Math.max(5, Math.min(20, Math.round(num)));
}

function normalizeUnoSeats(val, fallback = 4) {
  const num = Number(val);
  if (!Number.isInteger(num) || num < 2 || num > 6) return fallback;
  return num;
}

function syncUnoSeatPills(gridEl, count, disabled = false, minAllowed = 2) {
  if (!gridEl) return;
  const normalized = normalizeUnoSeats(count);
  gridEl.querySelectorAll('.count-pill').forEach((btn) => {
    const val = Number(btn.dataset.players || btn.dataset.seats);
    btn.classList.toggle('is-selected', val === normalized);
    btn.disabled = disabled || val < minAllowed;
  });
}

function normalizeUnoMercy(val, allowZero = true) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 25;
  if (num <= 0) return allowZero ? 0 : 25;
  return Math.max(15, Math.min(100, Math.round(num)));
}

function formatUnoMercyLabel(limit) {
  if (!limit || limit <= 0) return 'Mati';
  if (limit === 25) return '25 Kartu (Resmi)';
  if (limit === 50) return '50 Kartu (Varian)';
  return `${limit} Kartu (Varian)`;
}

function getUnoVariantTitle(variant) {
  if (variant === 'no_mercy') return 'UNO No Mercy';
  if (variant === 'custom') return 'UNO Kustom';
  return 'UNO Klasik';
}

function normalizeUnoTurnSec(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 20;
  if (num <= 0) return 0;
  return Math.max(10, Math.min(60, Math.round(num)));
}

function formatUnoTurnLabel(sec) {
  return sec <= 0 ? 'Bebas' : `${sec}d`;
}

const UNO_MODE_GUIDE_DATA = Object.freeze({
  classic: {
    title: 'UNO Klasik (108 Kartu Resmi)',
    badge: 'Standar Mattel',
    chips: ['108 Kartu', 'Ambil 1 Kartu', 'Tantang Wild +4', '500 Poin / Quick'],
    bullets: [
      ['Kartu Aksi Klasik:', 'Skip, Reverse (di 2 pemain bertindak seperti Skip), +2, Wild, dan Wild +4.'],
      ['Wild +4 Challenge:', 'Lawan bisa menantang jika menduga pelaku punya warna meja (salah = pelaku +4, benar = penantang +6).'],
      ['Tanpa Tumpuk & Mercy:', 'Kartu +2/+4 tidak bisa ditumpuk, dan tidak ada batas maksimal kartu di tangan.']
    ]
  },
  extreme: {
    title: 'Dek Ekstrem (227 Kartu Mega Plus)',
    badge: 'Stacking Berat (+25)',
    chips: ['227 Kartu', 'Mega Wild +6 s/d +25', 'Tumpuk Berantai', 'Ritme Cepat'],
    bullets: [
      ['Kombo Penalti Raksasa:', 'Menggabungkan 2 dek UNO Klasik ditambah kartu Mega Wild +6, +8, +10, dan +25.'],
      ['Stacking Penalti:', 'Kartu +2 s/d +25 bisa ditumpuk ke pemain berikutnya (pilih syarat Berjenjang atau Bebas di Kustom).'],
      ['Lebih Fleksibel:', 'Atur jumlah kartu awal, aktifkan aturan 0/7, atau kurangi jumlah kartu Plus sesuai selera.']
    ]
  },
  no_mercy: {
    title: 'UNO No Mercy (174 Kartu Brutal)',
    badge: 'Mercy 25 + 0/7 Aktif',
    chips: ['174 Kartu Khusus', 'Batas Mercy 25', 'Aturan 0/7 Wajib', 'Roulette & Buang Semua'],
    bullets: [
      ['Kartu Aksi Baru:', 'Skip Semua (main lagi), Buang Semua (buang seluruh kartu sewarna), +4 berwarna, Wild Reverse +4, serta Wild +6/+8/+10/+15/+25.'],
      ['Wild Color Roulette:', 'Pemilih menentukan warna; target wajib menggali dek hingga mendapat kartu berwarna tersebut.'],
      ['Aturan Mercy & 0/7:', 'Pemain tersingkir otomatis bila kartu tangan mencapai batas Mercy (standar 25), 0 mengoper semua tangan, dan 7 tukar tangan.']
    ]
  }
});

function renderUnoModeGuide(prefix, deckKey = 'classic') {
  const safeKey = UNO_MODE_GUIDE_DATA[deckKey] ? deckKey : 'classic';
  const info = UNO_MODE_GUIDE_DATA[safeKey];
  const isLobby = prefix === 'lobby';
  const rootEl = isLobby ? el.unoLobbyModeGuide : el.unoModeGuide;
  const titleEl = isLobby ? el.unoLobbyGuideTitle : el.unoGuideTitle;
  const badgeEl = isLobby ? el.unoLobbyGuideBadge : el.unoGuideBadge;
  const chipsEl = isLobby ? el.unoLobbyGuideChips : el.unoGuideChips;
  const listEl = isLobby ? el.unoLobbyGuideList : el.unoGuideList;
  if (!rootEl || !titleEl || !chipsEl || !listEl) return;

  rootEl.querySelectorAll('.uno-mode-guide-tab').forEach((btn) => {
    const active = btn.dataset.guide === safeKey;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  titleEl.textContent = info.title;
  if (badgeEl) badgeEl.textContent = info.badge;

  chipsEl.replaceChildren();
  info.chips.forEach((chipText) => {
    const span = document.createElement('span');
    span.className = 'uno-mode-guide-chip';
    span.textContent = chipText;
    chipsEl.appendChild(span);
  });

  listEl.replaceChildren();
  info.bullets.forEach(([lead, body]) => {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = `${lead} `;
    li.appendChild(strong);
    li.appendChild(document.createTextNode(body));
    listEl.appendChild(li);
  });
}

function getEffectiveUnoSetupValues() {
  const handSize = normalizeUnoInitialHand(appState.unoInitialHandSize);
  const turnSec = normalizeUnoTurnSec(appState.unoTurnSeconds);
  const variant = appState.unoVariant || 'classic';

  let deckType = appState.unoDeckType || 'classic';
  let allowStacking = Boolean(appState.unoAllowStacking);
  let mercyLimit = normalizeUnoMercy(appState.unoMercyLimit, true);
  let enable07Rules = Boolean(appState.unoEnable07Rules);
  let wildDraw4Rule =
    appState.unoWildDraw4Rule === 'strict' || appState.unoWildDraw4Rule === 'none'
      ? appState.unoWildDraw4Rule
      : 'challenge';
  let drawMode = appState.unoDrawMode === 'until_playable' ? 'until_playable' : 'single';
  let stackingRule = appState.unoStackingRule === 'any' ? 'any' : 'hierarchy';
  let openingCardRule = appState.unoOpeningCardRule === 'number_only' ? 'number_only' : 'classic';
  let unoPenalty = appState.unoUnoPenalty === 'off' ? 'off' : 'strict';
  let maxStackPenalty =
    appState.unoMaxStackPenalty === 0 ||
    appState.unoMaxStackPenalty === 25 ||
    appState.unoMaxStackPenalty === 50 ||
    appState.unoMaxStackPenalty === 100
      ? appState.unoMaxStackPenalty
      : mercyLimit > 0
        ? 0
        : 100;

  if (variant === 'classic') {
    deckType = 'classic';
    allowStacking = false;
    mercyLimit = 0;
    enable07Rules = false;
    wildDraw4Rule = wildDraw4Rule === 'strict' ? 'strict' : 'challenge';
    drawMode = 'single';
    stackingRule = 'hierarchy';
    openingCardRule = 'classic';
    unoPenalty = 'strict';
    maxStackPenalty = 100;
  } else if (variant === 'no_mercy') {
    deckType = 'no_mercy';
    allowStacking = true;
    mercyLimit = normalizeUnoMercy(appState.unoMercyLimit, false);
    enable07Rules = true;
    wildDraw4Rule = 'none';
    drawMode = 'single';
    stackingRule = 'hierarchy';
    openingCardRule = 'number_only';
    unoPenalty = 'strict';
    maxStackPenalty = 0;
  } else {
    if (deckType === 'no_mercy') {
      wildDraw4Rule = 'none';
    }
  }

  const uses1000Target = variant === 'no_mercy' || deckType === 'no_mercy' || mercyLimit > 0;
  const defaultTarget = uses1000Target ? 1000 : 500;
  const rawPt = Number(appState.unoPointTarget);
  const pointTarget =
    variant === 'custom' && (rawPt === 250 || rawPt === 500 || rawPt === 1000) ? rawPt : defaultTarget;
  const isPoints =
    appState.unoGameMode === 'points250' ||
    appState.unoGameMode === 'points500' ||
    appState.unoGameMode === 'points1000';
  const gameMode = isPoints ? (pointTarget >= 1000 ? 'points1000' : 'points500') : 'quick';
  const rawScale = Number(appState.unoPlusCardScale);
  const plusCardScale =
    variant === 'custom' && (rawScale === 80 || rawScale === 50 || rawScale === 25) ? rawScale : 100;

  return {
    variant,
    deckType,
    plusCardScale,
    handSize,
    turnSec,
    allowStacking,
    mercyLimit,
    enable07Rules,
    enableJumpIn: el.unoJumpInToggle.checked && !(appState.unoSetupMode === 'solo' && appState.unoPassAndPlay),
    manualSevenSwap: enable07Rules && el.unoSevenSwapToggle.checked,
    wildDraw4Rule,
    gameMode,
    pointTarget,
    drawMode,
    stackingRule,
    openingCardRule,
    unoPenalty,
    maxStackPenalty
  };
}

function refreshUnoSetupDisplays() {
  const cfg = getUnoVariantTitle ? getEffectiveUnoSetupValues() : null;
  const shared = appState.unoPassAndPlay;
  for (const button of el.unoLocalModeGrid.querySelectorAll('[data-uno-local-mode]')) {
    const selected = (button.dataset.unoLocalMode === 'shared') === shared;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  el.unoSetupModeTitle.textContent = shared ? 'Meja Lokal 1 Layar' : 'Meja Solo vs Bot AI';
  el.unoSetupModeDesc.textContent = shared
    ? 'Serahkan perangkat setiap kali giliran berpindah. Pemain berikutnya membuka kartunya sendiri.'
    : 'Bermain melawan 1 hingga 5 bot.';
  el.unoLocalP1Label.textContent = shared ? 'Nama Pemain 1' : 'Nama Anda (P1)';
  el.unoInputP1Name.placeholder = shared ? 'Pemain 1' : 'Nama Anda';
  el.unoLocalPlayerFields.hidden = !shared;
  Array.from(el.unoLocalPlayerFields.children).forEach((field, index) => {
    field.hidden = index + 2 > appState.unoSeatCount;
    field.querySelector('input').disabled = !shared || field.hidden;
  });
  el.unoStartLocalBtn.textContent = shared ? 'Mulai Main 1 Layar' : 'Mulai Lawan Bot';
  el.unoJumpInCard.hidden = shared && appState.unoSetupMode === 'solo';
  el.unoSevenSwapCard.hidden = !cfg.enable07Rules;
  const effectiveSeats =
    appState.unoSetupMode === 'online_create' ? appState.unoOnlineSeats : appState.unoSeatCount;
  const allowLastLoser = effectiveSeats >= 3;
  if (!allowLastLoser && appState.unoFinishMode === 'last_loser') {
    appState.unoFinishMode = 'first_win';
  }

  const finishLabel = appState.unoFinishMode === 'last_loser' ? 'Sampai Sisa 1 Kalah' : '1 Pemenang Cepat';
  const isPointsMode = cfg.gameMode !== 'quick';
  const modeShort = isPointsMode ? `${cfg.pointTarget} Poin` : 'Quick Match';
  const variantTitle = getUnoVariantTitle(cfg.variant);
  const wd4Label =
    cfg.wildDraw4Rule === 'strict'
      ? 'Strict (Ketat)'
      : cfg.wildDraw4Rule === 'none'
        ? 'Bebas (Tanpa Tantangan)'
        : 'Challenge (Boleh Bluff)';
  const deckLabelMap = { classic: '108 Kartu Klasik', extreme: '227 Kartu Ekstrem', no_mercy: '174 Kartu No Mercy' };
  const plusScaleLabel =
    cfg.plusCardScale < 100 ? ` · Plus ${cfg.plusCardScale - 100}%` : '';
  const extraCustomTags = [];
  if (cfg.drawMode === 'until_playable') extraCustomTags.push('Gali Terus');
  if (cfg.allowStacking && cfg.stackingRule === 'any') extraCustomTags.push('Tumpuk Bebas');
  if (cfg.unoPenalty === 'off') extraCustomTags.push('UNO Santai');
  const extraTagSuffix = extraCustomTags.length > 0 ? ` · ${extraCustomTags.join(' · ')}` : '';
  const stackLabel =
    cfg.variant === 'no_mercy'
      ? `Tumpuk Nyala · Mercy ${cfg.mercyLimit}`
      : cfg.variant === 'classic'
        ? 'Mati (108 Kartu Klasik)'
        : `${deckLabelMap[cfg.deckType]}${plusScaleLabel} · ${cfg.allowStacking ? 'Tumpuk Nyala' : 'Tumpuk Mati'}${
            cfg.mercyLimit > 0 ? ` · Mercy ${cfg.mercyLimit}` : ''
          }${extraTagSuffix}`;

  syncUnoSeatPills(el.unoSeatCountGrid, appState.unoSeatCount, false);
  syncUnoSeatPills(el.unoOnlineSeatsGrid, appState.unoOnlineSeats, false);

  el.unoVariantGrid?.querySelectorAll('.uno-variant-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.variant === cfg.variant);
  });
  if (el.unoVariantHint) {
    el.unoVariantHint.textContent =
      cfg.variant === 'no_mercy'
        ? '174 Kartu · 0/7 · Stacking · Mercy'
        : cfg.variant === 'custom'
          ? 'Atur Dek, Stacking, 0/7 & Mercy'
          : '108 Kartu Resmi Mattel';
  }

  el.unoHandGrid.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.hand) === cfg.handSize);
  });
  el.unoHandSlider.value = String(cfg.handSize);
  el.unoHandNumber.value = String(cfg.handSize);
  el.unoHandSummary.textContent =
    cfg.handSize === 7 ? '7 kartu (Standar)' : cfg.handSize >= 18 ? `${cfg.handSize} kartu (Maraton)` : `${cfg.handSize} kartu / pemain`;

  // Conditional custom & No Mercy cards
  if (el.unoDeckCard) el.unoDeckCard.hidden = cfg.variant !== 'custom';
  if (el.unoDeckGrid) {
    el.unoDeckGrid.querySelectorAll('.count-pill').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.deck === cfg.deckType);
    });
  }

  const showMercy = cfg.variant === 'no_mercy' || cfg.variant === 'custom';
  if (el.unoMercyCard) el.unoMercyCard.hidden = !showMercy;
  if (el.unoMercyGrid) {
    el.unoMercyGrid.querySelectorAll('.count-pill').forEach((btn) => {
      const mVal = Number(btn.dataset.mercy);
      if (mVal === 0) btn.hidden = cfg.variant === 'no_mercy';
      btn.classList.toggle('is-selected', mVal === cfg.mercyLimit);
    });
  }
  const mercySliderVal = cfg.mercyLimit > 0 ? cfg.mercyLimit : 25;
  if (el.unoMercySlider) {
    el.unoMercySlider.value = String(mercySliderVal);
    el.unoMercySlider.disabled = cfg.mercyLimit <= 0;
  }
  if (el.unoMercyNumber) {
    el.unoMercyNumber.value = String(mercySliderVal);
    el.unoMercyNumber.disabled = cfg.mercyLimit <= 0;
  }
  if (el.unoMercySummary) el.unoMercySummary.textContent = formatUnoMercyLabel(cfg.mercyLimit);

  if (el.unoWd4Card) el.unoWd4Card.hidden = cfg.deckType === 'no_mercy';
  if (el.unoSummaryWd4Row) el.unoSummaryWd4Row.hidden = cfg.deckType === 'no_mercy';
  const showPlusScale = cfg.variant === 'no_mercy' || cfg.variant === 'custom';
  if (el.unoPlusScaleCard) el.unoPlusScaleCard.hidden = !showPlusScale;
  if (el.unoPlusScaleGrid) {
    el.unoPlusScaleGrid.querySelectorAll('.count-pill').forEach((btn) => {
      btn.classList.toggle('is-selected', Number(btn.dataset.plusScale) === cfg.plusCardScale);
    });
  }
  if (el.unoPlusScaleSummary) {
    el.unoPlusScaleSummary.textContent =
      cfg.plusCardScale >= 100 ? 'Normal (100%)' : `${cfg.plusCardScale - 100}% (${cfg.plusCardScale}%)`;
  }
  if (el.unoStackCard) el.unoStackCard.hidden = cfg.variant !== 'custom';
  if (el.uno07Card) el.uno07Card.hidden = cfg.variant !== 'custom';
  if (el.unoPointTargetCard) el.unoPointTargetCard.hidden = cfg.variant !== 'custom' || cfg.gameMode === 'quick';
  if (el.unoDrawModeCard) el.unoDrawModeCard.hidden = cfg.variant !== 'custom';
  if (el.unoOpeningCard) el.unoOpeningCard.hidden = cfg.variant !== 'custom';
  if (el.unoPenaltyCard) el.unoPenaltyCard.hidden = cfg.variant !== 'custom';
  if (el.unoStackRuleCard) el.unoStackRuleCard.hidden = cfg.variant !== 'custom' || !cfg.allowStacking;
  if (el.unoStackCapCard) el.unoStackCapCard.hidden = cfg.variant !== 'custom' || !cfg.allowStacking;

  if (el.unoModePointsLabel) {
    el.unoModePointsLabel.textContent = `${cfg.pointTarget} Poin`;
  }
  el.unoPointTargetGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.pointTarget) === cfg.pointTarget);
  });

  el.unoFinishGrid.querySelectorAll('.count-pill').forEach((btn) => {
    const isLastLoserBtn = btn.dataset.finish === 'last_loser';
    btn.classList.toggle('is-selected', btn.dataset.finish === appState.unoFinishMode);
    btn.disabled = isLastLoserBtn && !allowLastLoser;
    if (isLastLoserBtn) {
      btn.title = allowLastLoser
        ? 'Ronde berlanjut hingga tersisa 1 pemain kalah'
        : 'Minimal 3 pemain untuk mode Sisa 1 Kalah';
    }
  });
  el.unoModeGrid.querySelectorAll('.count-pill').forEach((btn) => {
    const gm = btn.dataset.gamemode;
    const active = gm === 'quick' ? cfg.gameMode === 'quick' : cfg.gameMode !== 'quick';
    btn.classList.toggle('is-selected', active);
  });
  el.unoTurnGrid.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.turn) === cfg.turnSec);
  });
  el.unoWd4Grid.querySelectorAll('.count-pill').forEach((btn) => {
    if (btn.dataset.wd4 === 'none') btn.hidden = cfg.variant === 'classic';
    btn.classList.toggle('is-selected', btn.dataset.wd4 === cfg.wildDraw4Rule);
  });
  el.unoDrawModeGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.drawMode === cfg.drawMode);
  });
  el.unoOpeningGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.opening === cfg.openingCardRule);
  });
  el.unoPenaltyGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.unoPenalty === cfg.unoPenalty);
  });
  el.unoStackRuleGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.stackRule === cfg.stackingRule);
  });
  el.unoStackCapGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.stackCap) === cfg.maxStackPenalty);
  });
  renderUnoModeGuide('setup', appState.unoSetupGuideDeck || cfg.deckType);

  el.unoStackToggle.classList.toggle('is-on', cfg.allowStacking);
  el.unoStackToggle.setAttribute('aria-pressed', String(cfg.allowStacking));
  el.unoStackToggle.textContent = cfg.allowStacking ? 'Tumpuk: Nyala' : 'Tumpuk: Mati';

  if (el.uno07Toggle) {
    el.uno07Toggle.classList.toggle('is-on', cfg.enable07Rules);
    el.uno07Toggle.setAttribute('aria-pressed', String(cfg.enable07Rules));
    el.uno07Toggle.textContent = cfg.enable07Rules ? '0/7 Rule: Nyala' : '0/7 Rule: Mati';
  }

  if (el.unoBotsToggle) {
    el.unoBotsToggle.classList.toggle('is-on', appState.unoFillWithBots);
    el.unoBotsToggle.setAttribute('aria-pressed', String(appState.unoFillWithBots));
    el.unoBotsToggle.textContent = appState.unoFillWithBots ? 'Bot: Aktif' : 'Bot: Mati';
  }

  if (el.unoSummaryVariant) el.unoSummaryVariant.textContent = variantTitle;
  el.unoSummaryHand.textContent = `${cfg.handSize} Kartu / Pemain`;
  el.unoSummaryFinish.textContent = finishLabel;
  el.unoSummaryMode.textContent = `${modeShort} · ${formatUnoTurnLabel(cfg.turnSec)}`;
  el.unoSummaryWd4.textContent = wd4Label;
  el.unoSummaryStack.textContent = stackLabel;

  const soloLocked = cfg.variant !== 'custom';
  applyUnoRuleLock(document.getElementById('uno-config-pane'), soloLocked);
  if (el.unoLockNotice) el.unoLockNotice.hidden = !soloLocked;
}

function syncVisibilityPills(gridEl, visibility = 'public', disabled = false) {
  if (!gridEl) return;
  const normalized = visibility === 'private' ? 'private' : 'public';
  gridEl.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.visibility === normalized);
    btn.disabled = Boolean(disabled);
  });
}

function renderHostJoinRequests({ wrapEl, countEl, listEl, isHost, requests = [] }) {
  if (!wrapEl || !listEl) return;
  const items = Array.isArray(requests) ? requests : [];
  if (!isHost || items.length === 0) {
    wrapEl.hidden = true;
    listEl.innerHTML = '';
    if (countEl) countEl.textContent = '0';
    return;
  }
  wrapEl.hidden = false;
  if (countEl) countEl.textContent = String(items.length);
  listEl.innerHTML = items
    .map(
      (req) => `
      <div class="lobby-request-item" data-req-id="${escapeHtml(req.id)}">
        <div class="lobby-request-info">
          <strong>${escapeHtml(req.name)}</strong>
          <span>Ingin bergabung ke room privat</span>
        </div>
        <div class="lobby-request-actions">
          <button type="button" class="btn btn-forest btn-compact req-accept-btn" data-req-id="${escapeHtml(req.id)}">Terima (ACC)</button>
          <button type="button" class="btn btn-linen-outline btn-compact req-reject-btn" data-req-id="${escapeHtml(req.id)}">Tolak</button>
        </div>
      </div>
    `
    )
    .join('');
}

function createServerBrowser({
  client,
  gameId,
  stageEl,
  listEl,
  nameInputEl,
  waitCardEl,
  waitDetailEl,
  cancelBtnEl,
  refreshBtnEl,
  emptyLabel,
  formatMeta,
  onEnterLobby
}) {
  const state = {
    rooms: [],
    loading: false,
    error: '',
    pending: null,
    refreshTimer: null,
    pollTimer: null
  };

  function syncWaitUi() {
    if (!waitCardEl) return;
    if (!state.pending) {
      waitCardEl.hidden = true;
      return;
    }
    waitCardEl.hidden = false;
    if (waitDetailEl) {
      waitDetailEl.textContent = `Room ${state.pending.code} (Host: ${state.pending.hostName}). Menunggu persetujuan Host...`;
    }
  }

  function stopPolling(cancelOnServer = false) {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    if (cancelOnServer && state.pending) {
      const pendingCopy = state.pending;
      state.pending = null;
      syncWaitUi();
      client.cancelJoinRequest(pendingCopy).catch(() => {});
    } else {
      state.pending = null;
      syncWaitUi();
    }
  }

  function render() {
    if (!listEl) return;
    if (state.loading && state.rooms.length === 0) {
      listEl.innerHTML = `<div class="server-list-state">Memuat daftar server aktif...</div>`;
      return;
    }
    if (state.error) {
      listEl.innerHTML = `<div class="server-list-state is-error">${escapeHtml(state.error)}</div>`;
      return;
    }
    if (state.rooms.length === 0) {
      listEl.innerHTML = `<div class="server-list-state">${escapeHtml(emptyLabel)}</div>`;
      return;
    }

    const pendingCode = state.pending?.code || '';
    listEl.innerHTML = state.rooms
      .map((room) => {
        const isLobby = room.status === 'lobby';
        const isPrivate = room.visibility === 'private';
        const isFull = room.playerCount >= room.maxPlayers;
        const isThisPending = pendingCode === room.code;
        const statusChip = isLobby
          ? '<span class="srv-badge is-lobby">Di Lobi</span>'
          : room.status === 'finished'
            ? '<span class="srv-badge is-ended">Selesai</span>'
            : '<span class="srv-badge is-playing">Sedang Main</span>';
        const visChip = isPrivate
          ? '<span class="srv-badge is-private">Privat</span>'
          : '<span class="srv-badge is-public">Publik</span>';

        let btnLabel = 'Masuk Lobi';
        let btnClass = 'btn-forest';
        let disabledAttr = '';
        if (isThisPending) {
          btnLabel = 'Menunggu ACC...';
          btnClass = 'btn-linen-outline';
          disabledAttr = 'disabled';
        } else if (isFull) {
          btnLabel = 'Penuh';
          btnClass = 'btn-linen-outline';
          disabledAttr = 'disabled';
        } else if (!isLobby || isPrivate) {
          btnLabel = 'Minta Masuk';
          btnClass = 'btn-brass';
        }

        return `
          <div class="server-room-card">
            <div class="server-room-main">
              <div class="server-room-top">
                <strong class="server-room-code">${escapeHtml(room.code)}</strong>
                <span class="server-room-host">Host: ${escapeHtml(room.hostName || 'Host')}</span>
                ${visChip}
                ${statusChip}
              </div>
              <div class="server-room-meta">
                <span>${room.playerCount}/${room.maxPlayers} Pemain</span>
                <span>&middot;</span>
                <span>${escapeHtml(formatMeta(room))}</span>
              </div>
            </div>
            <div class="server-room-action">
              <button
                type="button"
                class="btn ${btnClass} btn-compact server-join-btn"
                data-room-code="${escapeHtml(room.code)}"
                data-visibility="${escapeHtml(room.visibility || 'public')}"
                data-status="${escapeHtml(room.status || 'lobby')}"
                ${disabledAttr}
              >
                ${btnLabel}
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function refresh() {
    if (!stageEl || stageEl.hidden) return;
    state.loading = true;
    state.error = '';
    if (state.rooms.length === 0) render();
    try {
      state.rooms = await client.listRooms();
      state.error = '';
    } catch (err) {
      state.error = err.message || 'Gagal memuat daftar server.';
    } finally {
      state.loading = false;
      render();
    }
  }

  function scheduleNextPoll() {
    if (!state.pending) return;
    state.pollTimer = setTimeout(async () => {
      if (!state.pending) return;
      const reqInfo = state.pending;
      try {
        const res = await client.getJoinRequestStatus(reqInfo);
        if (!state.pending || state.pending.requestId !== reqInfo.requestId) return;
        if (res.status === 'approved') {
          stopPolling(false);
          stop(false);
          onEnterLobby?.();
          await client.applyApprovedJoin(res);
          return;
        }
        if (res.status === 'rejected' || res.status === 'expired') {
          stopPolling(false);
          showAlert(res.message || 'Permintaan masuk ditolak Host.');
          refresh();
          return;
        }
        scheduleNextPoll();
      } catch (err) {
        if (!state.pending) return;
        scheduleNextPoll();
      }
    }, 1200);
  }

  async function handleAction(code, visibility, roomStatus = 'lobby') {
    hideAlert();
    const guestName = sanitizeInputText(nameInputEl?.value || '', PLAYER_NAME_MAX);
    if (guestName.length < PLAYER_NAME_MIN) {
      nameInputEl?.focus();
      throw new Error(
        `Isi nama Anda dulu (minimal ${PLAYER_NAME_MIN}, maksimal ${PLAYER_NAME_MAX} karakter) sebelum masuk room.`
      );
    }
    if (visibility === 'private' || roomStatus !== 'lobby') {
      stopPolling(true);
      const res = await client.requestJoin({
        code,
        guestName,
        expectedGameId: gameId
      });
      state.pending = {
        code: res.code || code,
        requestId: res.requestId,
        requestToken: res.requestToken,
        hostName: res.hostName || 'Host'
      };
      syncWaitUi();
      render();
      scheduleNextPoll();
      return;
    }

    stop(false);
    onEnterLobby?.();
    await client.joinRoom({
      code,
      guestName,
      expectedGameId: gameId,
      viaDirectory: true
    });
  }

  listEl?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.server-join-btn');
    if (!btn || btn.disabled) return;
    const code = btn.dataset.roomCode;
    const visibility = btn.dataset.visibility || 'public';
    const roomStatus = btn.dataset.status || 'lobby';
    if (!code) return;
    btn.disabled = true;
    try {
      await handleAction(code, visibility, roomStatus);
    } catch (err) {
      showAlert(err.message);
      btn.disabled = false;
      refresh();
    }
  });

  refreshBtnEl?.addEventListener('click', () => refresh());
  cancelBtnEl?.addEventListener('click', () => {
    stopPolling(true);
    render();
  });

  function start() {
    refresh();
    if (!state.refreshTimer) {
      state.refreshTimer = setInterval(() => {
        if (stageEl && !stageEl.hidden) refresh();
      }, 4500);
    }
  }

  function stop(cancelPending = true) {
    if (state.refreshTimer) {
      clearInterval(state.refreshTimer);
      state.refreshTimer = null;
    }
    if (cancelPending) {
      stopPolling(true);
    }
  }

  return { start, stop, refresh };
}

const memServerBrowser = createServerBrowser({
  client: onlineClient,
  gameId: MEJA_MEMORI_GAME_ID,
  stageEl: el.memBrowseStage,
  listEl: el.memServerList,
  nameInputEl: el.memBrowseGuestName,
  waitCardEl: el.memRequestWaitCard,
  waitDetailEl: el.memRequestWaitDetail,
  cancelBtnEl: el.memRequestCancelBtn,
  refreshBtnEl: el.memBrowseRefreshBtn,
  emptyLabel: 'Belum ada server Meja Memori yang aktif. Buat room baru atau coba segarkan lagi.',
  formatMeta: (room) => `${room.cardCount} Kartu · ${room.skillsEnabled !== false ? 'Skill Aktif' : 'Klasik'}`,
  onEnterLobby: () => {
    appState.activeMode = 'online';
    appState.lastOnlineEventId = null;
  }
});

const seqServerBrowser = createServerBrowser({
  client: sequenceOnlineClient,
  gameId: URUT_KILAT_GAME_ID,
  stageEl: el.seqOnlineEntry,
  listEl: el.seqRoomList,
  nameInputEl: el.seqP1Name,
  waitCardEl: el.seqListWait,
  waitDetailEl: el.seqListWaitDetail,
  cancelBtnEl: el.seqListCancel,
  refreshBtnEl: el.seqRefreshRooms,
  emptyLabel: 'Belum ada room Urut Kilat yang aktif.',
  formatMeta: (room) => room.tileCount ? `${room.tileCount} ubin · ${room.speedMode}` : '2 nyawa per pemain',
  onEnterLobby: () => seqInlineJoinWaiter.stop(true)
});

const unoServerBrowser = createServerBrowser({
  client: unoOnlineClient,
  gameId: UNO_GAME_ID,
  stageEl: el.unoBrowseStage,
  listEl: el.unoServerList,
  nameInputEl: el.unoBrowseGuestName,
  waitCardEl: el.unoRequestWaitCard,
  waitDetailEl: el.unoRequestWaitDetail,
  cancelBtnEl: el.unoRequestCancelBtn,
  refreshBtnEl: el.unoBrowseRefreshBtn,
  emptyLabel: 'Belum ada server UNO yang aktif. Buat room baru atau klik Segarkan.',
  formatMeta: (room) =>
    `${getUnoVariantTitle(room.variant)} · ${room.gameMode === 'quick' ? 'Quick Match' : `${room.pointTarget || 500} Poin`}`,
  onEnterLobby: () => {
    appState.unoActiveMode = 'online';
    appState.unoLastEventId = 0;
  }
});

function switchUnoSetupMode(rawMode) {
  const mode = rawMode || 'solo';
  appState.unoSetupMode = mode;

  el.unoModeTabs.forEach((tab) => {
    const active = tab.dataset.unoMode === mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  if (mode === 'online_join') {
    unoServerBrowser.stop(false);
    el.unoSetupGrid.hidden = true;
    el.unoJoinStage.hidden = false;
    if (el.unoBrowseStage) el.unoBrowseStage.hidden = true;
    return;
  }

  if (mode === 'online_browse') {
    el.unoSetupGrid.hidden = true;
    el.unoJoinStage.hidden = true;
    if (el.unoBrowseStage) el.unoBrowseStage.hidden = false;
    unoServerBrowser.start();
    return;
  }

  unoServerBrowser.stop(false);
  el.unoSetupGrid.hidden = false;
  el.unoJoinStage.hidden = true;
  if (el.unoBrowseStage) el.unoBrowseStage.hidden = true;

  const unoCfgPane = document.getElementById('uno-config-pane');
  if (unoCfgPane) unoCfgPane.hidden = mode === 'online_create';
  el.unoSetupGrid.classList.toggle('is-single-pane', mode === 'online_create');

  if (mode === 'online_create') {
    el.unoLocalForm.hidden = true;
    el.unoCreateWrap.hidden = false;
  } else {
    el.unoLocalForm.hidden = false;
    el.unoCreateWrap.hidden = true;
  }
  refreshUnoSetupDisplays();
}

function renderUnoLobby(room) {
  const isHost = room.hostPlayerId === room.viewerPlayerId;
  el.unoLobbyCode.textContent = room.code || '------';
  sound.syncLobbyPresence(
    `uno:${room.code || 'room'}`,
    room.players,
    room.joinRequests,
    room.viewerPlayerId
  );

  syncUnoSeatPills(el.unoLobbyMaxPlayers, room.maxPlayers, !isHost, Math.max(2, room.players.length));
  syncVisibilityPills(el.unoLobbyVisibilityGrid, room.visibility || 'public', !isHost);
  renderHostJoinRequests({
    wrapEl: el.unoLobbyJoinRequestsWrap,
    countEl: el.unoLobbyRequestsCount,
    listEl: el.unoLobbyJoinRequestsList,
    isHost,
    requests: room.joinRequests
  });

  const lobbyCfg = room.config || {};
  const lobbyVariant = lobbyCfg.variant || 'classic';
  const lobbyDeck = lobbyCfg.deckType || 'classic';
  const lobbyHand = normalizeUnoInitialHand(lobbyCfg.initialHandSize ?? 7);
  const lobbyMercy = normalizeUnoMercy(lobbyCfg.mercyLimit ?? 0, true);
  const lobby07 = Boolean(lobbyCfg.enable07Rules);
  const lobbyFinish = lobbyCfg.finishMode === 'last_loser' ? 'last_loser' : 'first_win';
  const lobbyTurn = normalizeUnoTurnSec(lobbyCfg.turnSeconds ?? 20);
  const pointTarget = lobbyCfg.pointTarget || (lobbyCfg.gameMode === 'points1000' ? 1000 : 500);
  const isPoints = lobbyCfg.gameMode === 'points500' || lobbyCfg.gameMode === 'points1000';
  const lobbyModeShort = isPoints ? `${pointTarget} Poin` : 'Quick Match';
  const lobbyStack = Boolean(lobbyCfg.allowStacking);
  const lobbyDrawMode = lobbyCfg.drawMode === 'until_playable' ? 'until_playable' : 'single';
  const lobbyStackRule = lobbyCfg.stackingRule === 'any' ? 'any' : 'hierarchy';
  const lobbyOpening = lobbyCfg.openingCardRule === 'number_only' ? 'number_only' : 'classic';
  const lobbyPenalty = lobbyCfg.unoPenalty === 'off' ? 'off' : 'strict';
  const lobbyStackCap =
    lobbyCfg.maxStackPenalty === 0 ||
    lobbyCfg.maxStackPenalty === 25 ||
    lobbyCfg.maxStackPenalty === 50 ||
    lobbyCfg.maxStackPenalty === 100
      ? lobbyCfg.maxStackPenalty
      : lobbyMercy > 0
        ? 0
        : 100;
  const variantTitle = getUnoVariantTitle(lobbyVariant);

  const syncGuideKey = `${room.code || ''}:${lobbyVariant}:${lobbyDeck}`;
  if (appState.unoLobbyGuideSyncedKey !== syncGuideKey) {
    appState.unoLobbyGuideSyncedKey = syncGuideKey;
    appState.unoLobbyGuideDeck = lobbyDeck;
  }
  renderUnoModeGuide('lobby', appState.unoLobbyGuideDeck || lobbyDeck);

  if (el.unoLobbySeatPill) {
    el.unoLobbySeatPill.textContent = `${room.players.length} / ${room.maxPlayers} Pemain`;
  }
  if (el.unoLobbyRulePill) {
    const mercyTag = lobbyMercy > 0 ? ` · Mercy ${lobbyMercy}` : '';
    const lobbyPlusScale = Number(lobbyCfg.plusCardScale) || 100;
    const plusTag = lobbyPlusScale < 100 ? ` · Plus ${lobbyPlusScale - 100}%` : '';
    el.unoLobbyRulePill.textContent = `${variantTitle}${plusTag} · ${lobbyHand} Kartu · ${
      lobbyFinish === 'last_loser' ? 'Sisa 1 Kalah' : '1 Pemenang'
    } · ${lobbyModeShort} · ${formatUnoTurnLabel(lobbyTurn)}${mercyTag}`;
  }

  el.unoLobbyVariantGrid?.querySelectorAll('.uno-variant-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.variant === lobbyVariant);
    btn.disabled = !isHost;
  });
  if (el.unoLobbyVariantHint) {
    el.unoLobbyVariantHint.textContent = variantTitle;
  }

  el.unoLobbyHandGrid.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.hand) === lobbyHand);
    btn.disabled = !isHost;
  });
  el.unoLobbyHandSlider.value = String(lobbyHand);
  el.unoLobbyHandSlider.disabled = !isHost;
  el.unoLobbyHandNumber.value = String(lobbyHand);
  el.unoLobbyHandNumber.disabled = !isHost;
  el.unoLobbyHandSummary.textContent = `${lobbyHand} kartu / pemain`;

  if (el.unoLobbyDeckCard) el.unoLobbyDeckCard.hidden = lobbyVariant !== 'custom';
  el.unoLobbyDeckGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.deck === lobbyDeck);
    btn.disabled = !isHost;
  });

  const showLobbyMercy = lobbyVariant === 'no_mercy' || lobbyVariant === 'custom';
  if (el.unoLobbyMercyCard) el.unoLobbyMercyCard.hidden = !showLobbyMercy;
  el.unoLobbyMercyGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    const mVal = Number(btn.dataset.mercy);
    if (mVal === 0) btn.hidden = lobbyVariant === 'no_mercy';
    btn.classList.toggle('is-selected', mVal === lobbyMercy);
    btn.disabled = !isHost;
  });
  const lobbyMercyVal = lobbyMercy > 0 ? lobbyMercy : 25;
  if (el.unoLobbyMercySlider) {
    el.unoLobbyMercySlider.value = String(lobbyMercyVal);
    el.unoLobbyMercySlider.disabled = !isHost || lobbyMercy <= 0;
  }
  if (el.unoLobbyMercyNumber) {
    el.unoLobbyMercyNumber.value = String(lobbyMercyVal);
    el.unoLobbyMercyNumber.disabled = !isHost || lobbyMercy <= 0;
  }
  if (el.unoLobbyMercySummary) el.unoLobbyMercySummary.textContent = formatUnoMercyLabel(lobbyMercy);

  if (el.unoLobbyWd4Card) el.unoLobbyWd4Card.hidden = lobbyDeck === 'no_mercy';
  const showLobbyPlusScale = lobbyVariant === 'no_mercy' || lobbyVariant === 'custom';
  const lobbyPlusScale = Number(lobbyCfg.plusCardScale) || 100;
  if (el.unoLobbyPlusScaleCard) el.unoLobbyPlusScaleCard.hidden = !showLobbyPlusScale;
  el.unoLobbyPlusScaleGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.plusScale) === lobbyPlusScale);
    btn.disabled = !isHost;
  });
  if (el.unoLobbyPlusScaleSummary) {
    el.unoLobbyPlusScaleSummary.textContent =
      lobbyPlusScale >= 100 ? 'Normal (100%)' : `${lobbyPlusScale - 100}% (${lobbyPlusScale}%)`;
  }
  if (el.unoLobbyStackCard) el.unoLobbyStackCard.hidden = lobbyVariant !== 'custom';
  if (el.unoLobby07Card) el.unoLobby07Card.hidden = lobbyVariant !== 'custom';
  if (el.unoLobbyPointTargetCard) el.unoLobbyPointTargetCard.hidden = lobbyVariant !== 'custom' || !isPoints;
  if (el.unoLobbyDrawModeCard) el.unoLobbyDrawModeCard.hidden = lobbyVariant !== 'custom';
  if (el.unoLobbyOpeningCard) el.unoLobbyOpeningCard.hidden = lobbyVariant !== 'custom';
  if (el.unoLobbyPenaltyCard) el.unoLobbyPenaltyCard.hidden = lobbyVariant !== 'custom';
  if (el.unoLobbyStackRuleCard) el.unoLobbyStackRuleCard.hidden = lobbyVariant !== 'custom' || !lobbyStack;
  if (el.unoLobbyStackCapCard) el.unoLobbyStackCapCard.hidden = lobbyVariant !== 'custom' || !lobbyStack;
  if (el.unoLobbyPointsBtn) el.unoLobbyPointsBtn.textContent = `${pointTarget} Poin`;
  el.unoLobbyPointTargetGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.pointTarget) === pointTarget);
    btn.disabled = !isHost;
  });

  const allowLobbyLastLoser = room.maxPlayers >= 3;
  el.unoLobbyFinishGrid.querySelectorAll('.count-pill').forEach((btn) => {
    const isLastLoserBtn = btn.dataset.finish === 'last_loser';
    btn.classList.toggle('is-selected', btn.dataset.finish === lobbyFinish);
    btn.disabled = !isHost || (isLastLoserBtn && !allowLobbyLastLoser);
    if (isLastLoserBtn) {
      btn.title = allowLobbyLastLoser
        ? 'Ronde berlanjut hingga tersisa 1 pemain kalah'
        : 'Minimal 3 kursi pemain untuk mode Sisa 1 Kalah';
    }
  });
  el.unoLobbyModeGrid.querySelectorAll('.count-pill').forEach((btn) => {
    const gm = btn.dataset.gamemode;
    const active = gm === 'quick' ? !isPoints : isPoints;
    btn.classList.toggle('is-selected', active);
    btn.disabled = !isHost;
  });
  el.unoLobbyTurnGrid.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.turn) === lobbyTurn);
    btn.disabled = !isHost;
  });
  el.unoLobbyWd4Grid.querySelectorAll('.count-pill').forEach((btn) => {
    if (btn.dataset.wd4 === 'none') btn.hidden = lobbyVariant === 'classic';
    btn.classList.toggle('is-selected', btn.dataset.wd4 === lobbyCfg.wildDraw4Rule);
    btn.disabled = !isHost;
  });
  el.unoLobbyDrawModeGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.drawMode === lobbyDrawMode);
    btn.disabled = !isHost;
  });
  el.unoLobbyOpeningGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.opening === lobbyOpening);
    btn.disabled = !isHost;
  });
  el.unoLobbyPenaltyGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.unoPenalty === lobbyPenalty);
    btn.disabled = !isHost;
  });
  el.unoLobbyStackRuleGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.stackRule === lobbyStackRule);
    btn.disabled = !isHost;
  });
  el.unoLobbyStackCapGrid?.querySelectorAll('.count-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', Number(btn.dataset.stackCap) === lobbyStackCap);
    btn.disabled = !isHost;
  });

  el.unoLobbyStackToggle.classList.toggle('is-on', lobbyStack);
  el.unoLobbyStackToggle.setAttribute('aria-pressed', String(lobbyStack));
  el.unoLobbyStackToggle.textContent = lobbyStack ? 'Tumpuk: Nyala' : 'Tumpuk: Mati';
  el.unoLobbyStackToggle.disabled = !isHost;

  if (el.unoLobby07Toggle) {
    el.unoLobby07Toggle.classList.toggle('is-on', lobby07);
    el.unoLobby07Toggle.setAttribute('aria-pressed', String(lobby07));
    el.unoLobby07Toggle.textContent = lobby07 ? '0/7 Rule: Nyala' : '0/7 Rule: Mati';
    el.unoLobby07Toggle.disabled = !isHost;
  }
  el.unoLobbyJumpInToggle.checked = Boolean(lobbyCfg.enableJumpIn);
  el.unoLobbyJumpInToggle.disabled = !isHost;
  el.unoLobbySevenSwapCard.hidden = !lobby07;
  el.unoLobbySevenSwapToggle.checked = Boolean(lobbyCfg.manualSevenSwap);
  el.unoLobbySevenSwapToggle.disabled = !isHost;

  const botsOn = Boolean(room.fillWithBots);
  el.unoLobbyBotsToggle.classList.toggle('is-on', botsOn);
  el.unoLobbyBotsToggle.setAttribute('aria-pressed', String(botsOn));
  el.unoLobbyBotsToggle.textContent = botsOn ? 'Bot: Aktif' : 'Bot: Mati';
  el.unoLobbyBotsToggle.disabled = !isHost;

  const slots = [];
  for (let i = 0; i < room.maxPlayers; i += 1) {
    const p = room.players[i];
    const pClass = `is-p${(i % 6) + 1}`;
    if (p) {
      const isSeatHost = p.id === room.hostPlayerId;
      const selfTag = p.id === room.viewerPlayerId && p.name.trim().toLowerCase() !== 'anda' ? ' (Anda)' : '';
      const isSeatReady = isSeatHost || p.isBot || Boolean(p.ready);
      const statusText = isSeatHost ? 'Host · Siap' : p.isBot ? 'Bot AI' : isSeatReady ? 'Siap' : 'Belum Siap';
      const statusChipClass = isSeatHost ? 'is-host' : isSeatReady ? 'is-ready' : 'is-waiting';
      const winsBadge =
        !isPoints && (p.wins || 0) > 0
          ? `<span class="uno-wins-chip" title="Total menang di room ini">&#9733; ${p.wins}x</span>`
          : '';
      const kickBtn =
        isHost && !isSeatHost
          ? `<button type="button" class="seat-kick-btn" data-kick-id="${escapeHtml(p.id)}" title="Keluarkan ${escapeHtml(p.name)} dari room">Kick</button>`
          : '';
      const dotClass = isSeatReady ? 'is-online' : 'is-ready';
      slots.push(`
        <div class="lobby-seat is-filled ${pClass}">
          <span class="seat-badge">P${i + 1}</span>
          <div class="seat-meta">
            <strong>${escapeHtml(p.name)}${selfTag}</strong>
            <span><i class="seat-dot ${dotClass}" aria-hidden="true"></i><span class="seat-ready-chip ${statusChipClass}">${statusText}</span>${winsBadge}</span>
          </div>
          ${kickBtn}
        </div>
      `);
    } else {
      slots.push(`
        <div class="lobby-seat is-empty ${pClass}">
          <span class="seat-badge">P${i + 1}</span>
          <div class="seat-meta">
            <strong>${botsOn ? 'Terisi Bot AI saat Mulai' : 'Kursi Kosong'}</strong>
            <span>${botsOn ? 'Otomatis diisi Bot' : 'Menunggu teman bergabung...'}</span>
          </div>
        </div>
      `);
    }
  }
  el.unoLobbyPlayers.innerHTML = slots.join('');

  const viewerSeat = room.players.find((p) => p.id === room.viewerPlayerId);
  const unreadyGuests = room.players.filter((p) => !p.isBot && p.id !== room.hostPlayerId && !p.ready);
  const allGuestsReady = unreadyGuests.length === 0;
  const hasEnoughSeats = room.players.length >= 2 || botsOn;
  const canStart = isHost && hasEnoughSeats && allGuestsReady;

  el.unoLobbyStartBtn.hidden = !isHost;
  el.unoLobbyStartBtn.disabled = !canStart;

  if (el.unoLobbyReadyBtn) {
    el.unoLobbyReadyBtn.hidden = isHost || !viewerSeat;
    const isViewerReady = Boolean(viewerSeat?.ready);
    el.unoLobbyReadyBtn.classList.toggle('is-ready-active', isViewerReady);
    el.unoLobbyReadyBtn.setAttribute('aria-pressed', String(isViewerReady));
    el.unoLobbyReadyBtn.textContent = isViewerReady ? 'Sudah Siap (Batal)' : 'Siap Bermain';
  }

  el.unoLobbyWaitNote.textContent = !isHost
    ? viewerSeat?.ready
      ? 'Anda sudah siap! Menunggu Host memulai...'
      : 'Klik "Siap Bermain" agar Host dapat memulai.'
    : !hasEnoughSeats
      ? 'Minimal 2 pemain atau aktifkan opsi Isi Kursi Kosong dengan Bot.'
      : !allGuestsReady
        ? `Menunggu ${unreadyGuests.length} pemain menekan tombol Siap...`
        : 'Semua pemain siap! Room siap dimulai!';

  const lobbyLocked = lobbyVariant !== 'custom';
  applyUnoRuleLock(el.unoLobbyConfigPane, lobbyLocked, { restore: false });
  if (el.unoLobbyLockNotice) el.unoLobbyLockNotice.hidden = !lobbyLocked;

  const matchRunning = room.status !== 'LOBBY';
  const matchLive = UNO_LIVE_STATUSES.includes(room.status);
  if (el.unoLobbySpectateBanner) el.unoLobbySpectateBanner.hidden = !matchLive;
  if (matchRunning) {
    el.unoLobbyStartBtn.disabled = true;
    if (el.unoLobbyReadyBtn) el.unoLobbyReadyBtn.hidden = true;
    el.unoLobbyWaitNote.textContent = matchLive
      ? 'Pertandingan sedang berjalan. Anda bisa menonton sambil menunggu.'
      : 'Menunggu Host mengembalikan room ke ruang tunggu.';
  }
}

function playUnoEventSfx(ev) {
  if (!ev || !ev.type) return;
  switch (ev.type) {
    case 'uno_call':
      sound.playUnoCall();
      break;
    case 'uno_catch':
      sound.playUnoCatch();
      break;
    case 'skip':
    case 'opener_skip':
    case 'turn_timeout':
      sound.playUnoSkip();
      break;
    case 'skip_everyone':
      sound.playUnoSkipEveryone();
      break;
    case 'reverse':
    case 'opener_reverse':
      if (ev.actedAsSkip) {
        sound.playUnoSkip();
      } else {
        sound.playUnoReverse();
      }
      break;
    case 'zero_pass':
      sound.playUnoPass0();
      break;
    case 'seven_swap':
      sound.playUnoSwap7();
      break;
    case 'stack_wild_reverse4': {
      sound.playUnoReverseDraw4(ev.addedCount || 4);
      break;
    }
    case 'draw2':
    case 'draw4':
    case 'opener_draw2':
    case 'opener_draw2_stack':
    case 'wild4':
    case 'wild_plus':
    case 'wild4_challenge_open':
    case 'stack_draw2':
    case 'stack_draw4':
    case 'stack_wild4':
    case 'stack_wild_plus':
    case 'challenge_fail':
    case 'challenge_success': {
      const cardAmount =
        ev.addedCount ||
        (ev.cardValue === 'wild25'
          ? 25
          : ev.cardValue === 'wild15'
            ? 15
            : ev.cardValue === 'wild10'
              ? 10
              : ev.cardValue === 'wild8'
                ? 8
                : ev.cardValue === 'wild6'
                  ? 6
                  : ev.cardValue === 'wild4' || ev.cardValue === 'draw4' || ev.cardValue === 'wild_reverse4'
                    ? 4
                    : ev.cardValue === 'draw2'
                      ? 2
                      : ev.type.includes('wild4') || ev.type.includes('draw4')
                        ? 4
                        : ev.type === 'challenge_fail'
                          ? 6
                          : ev.drawnCount || ev.count || 2);
      sound.playUnoPlus(cardAmount, { speak: true });
      break;
    }
    case 'stack_penalty':
    case 'challenge_accept': {
      const amount = ev.drawnCount || ev.count || ev.pendingDrawCount || 4;
      sound.playUnoPlus(amount, { speak: false });
      break;
    }
    case 'wild_roulette_resolved':
    case 'wild_gali_resolved':
      sound.playUnoRouletteStart();
      break;
    case 'mercy_eliminated':
      sound.playUnoMercyEliminated();
      break;
    case 'wild':
    case 'color_chosen':
      sound.playUnoWild();
      break;
    case 'discard_all':
      sound.playUnoDiscardAll((ev.discardedExtra || 0) + 1);
      break;
    case 'draw_pass':
    case 'draw_keep_turn':
    case 'draw_playable':
      sound.playUnoCardDraw(1);
      break;
    case 'choosing_color':
      if (ev.cardValue === 'wild_roulette') {
        sound.playUnoRouletteStart();
      } else {
        sound.playCardSlide();
      }
      break;
    case 'play':
      sound.playCardSlide();
      break;
    case 'round_over':
    case 'game_over':
    case 'game_over_surrender':
      sound.playWin();
      break;
    default:
      break;
  }
}

function renderUnoPlay(state, viewerId) {
  const players = state.players || [];
  const viewerIdx = Math.max(0, players.findIndex((p) => p.id === viewerId));
  const viewer = players[viewerIdx] || players[0];
  const isViewerWaiting = Boolean(viewer?.waitingNextRound);
  const isViewerOut = Boolean(viewer?.surrendered || viewer?.eliminated || viewer?.finished || isViewerWaiting);
  const isViewerTurn = Boolean(viewerId && state.currentPlayerId === viewerId && !isViewerOut);

  if (el.unoSevenSwapDialog.open && (!unoSelectedSwap || unoSelectedSwap.viewerId !== viewerId ||
      unoSelectedSwap.version !== state.stateVersion)) {
    el.unoSevenSwapDialog.close();
  }
  if (state.handoffPending) {
    const nextPlayer = players.find((p) => p.id === state.currentPlayerId);
    el.unoHandoffMessage.textContent = `Berikan perangkat kepada ${nextPlayer?.name || 'pemain berikutnya'}.`;
    if (!el.unoHandoffDialog.open) el.unoHandoffDialog.showModal();
  } else if (el.unoHandoffDialog.open) {
    el.unoHandoffDialog.close();
  }

  const cfg = state.config || {};
  const variantTitle = getUnoVariantTitle(cfg.variant);
  const pointTarget = state.pointTarget || cfg.pointTarget || (cfg.gameMode === 'points1000' ? 1000 : 500);
  const isPoints = cfg.gameMode === 'points500' || cfg.gameMode === 'points1000';
  const modeTag = appState.unoActiveMode === 'online' ? `Online · ${state.code}` : 'Solo vs Bot';
  const scoreTag = isPoints ? `Ronde ${state.roundNumber} · ${pointTarget} Poin` : 'Quick Match';
  const finishTag = cfg.finishMode === 'last_loser' ? ' · Sisa 1 Kalah' : '';
  const mercyTag = cfg.mercyLimit > 0 ? ` · Mercy ${cfg.mercyLimit}` : '';
  const plusTag = (Number(cfg.plusCardScale) || 100) < 100 ? ` · Plus ${cfg.plusCardScale - 100}%` : '';
  const digTag = cfg.drawMode === 'until_playable' ? ' · Gali Terus' : '';
  const anyStackTag = cfg.allowStacking && cfg.stackingRule === 'any' ? ' · Tumpuk Bebas' : '';
  const unoOffTag = cfg.unoPenalty === 'off' ? ' · UNO Santai' : '';
  if (el.unoPlayTitle) el.unoPlayTitle.textContent = variantTitle;
  const canJumpIn = viewerId && !isViewerTurn && state.status === 'PLAYING' && state.playableCardIds?.length;
  const jumpInTag = canJumpIn ? ' · Jump-In tersedia' : '';
  el.unoPlayMeta.textContent = `${state.passAndPlay ? 'Lokal 1 Layar' : modeTag} | ${scoreTag}${finishTag}${mercyTag}${plusTag}${digTag}${anyStackTag}${unoOffTag}${jumpInTag}`;
  el.unoConnInfo.hidden = appState.unoActiveMode !== 'online';
  el.unoRestartBtn.hidden = appState.unoActiveMode === 'online';
  const isOnlineUno = appState.unoActiveMode === 'online';
  if (isOnlineUno) {
    sound.syncTurnState(
      `uno:${state.code || 'room'}`,
      isViewerTurn && UNO_LIVE_STATUSES.includes(state.status)
    );
  }
  const isUnoHost = isOnlineUno && viewerId && viewerId === state.hostPlayerId;
  renderInGameJoinRequests(
    el.unoPlayJoinReqBar,
    isUnoHost,
    state.joinRequests,
    (requestId, accept) => unoOnlineClient.respondJoinRequest({ requestId, accept })
  );
  const unoRoundDone = state.status === 'ROUND_OVER' || state.status === 'GAME_OVER';
  el.unoSurrenderBtn.hidden =
    state.handoffPending || unoRoundDone ||
    (isViewerOut && !isOnlineUno) ||
    Boolean(state.isTournamentRoom && state.isSpectator);
  const unoSpectateMode =
    isOnlineUno && isViewerOut && !unoRoundDone && !state.isTournamentRoom;
  el.unoSurrenderBtn.textContent = unoSpectateMode ? 'Kembali ke Lobi' : 'Menyerah';
  el.unoSurrenderBtn.classList.toggle('btn-spectate-lobby', unoSpectateMode);
  el.unoSurrenderBtn.classList.toggle('btn-danger-quiet', !unoSpectateMode);
  el.unoSurrenderBtn.dataset.mode = unoSpectateMode ? 'lobby' : 'surrender';

  // Player score/count pills in topbar
  const lastEv = state.lastEvent;
  const skippedTargetId =
    lastEv && ['skip', 'opener_skip', 'reverse', 'turn_timeout'].includes(lastEv.type)
      ? lastEv.skippedPlayerId || lastEv.actorId || null
      : lastEv && ['draw2', 'draw4', 'opener_draw2', 'wild4', 'wild_plus', 'challenge_fail', 'challenge_accept'].includes(lastEv.type)
        ? lastEv.victimId || lastEv.actorId || null
        : null;

  const vulnIds = Array.isArray(state.unoVulnerablePlayerIds)
    ? state.unoVulnerablePlayerIds
    : state.unoVulnerablePlayerId
      ? [state.unoVulnerablePlayerId]
      : [];

  el.unoHudPlayers.innerHTML = players
    .map((p, idx) => {
      const pClass = `is-p${(idx % 6) + 1}`;
      const isSeatWaiting = Boolean(p.waitingNextRound);
      const pOut = Boolean(p.surrendered || p.eliminated || p.finished || isSeatWaiting);
      const isActive =
        !pOut &&
        p.id === state.currentPlayerId &&
        ['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'].includes(state.status);
      const surClass = p.surrendered || p.eliminated ? ' is-surrendered' : '';
      const activeClass = isActive ? ' is-active' : '';
      const nameText = p.id === viewerId && p.name.trim().toLowerCase() !== 'anda' ? `${p.name} (Anda)` : p.name;
      const rightStat = isSeatWaiting
        ? `<strong class="score-num">Tunggu</strong><span class="pairs-num">Ronde</span>`
        : p.finished
          ? `<strong class="score-num">#${p.finishRank || 1}</strong><span class="pairs-num">selesai</span>`
          : p.eliminated
            ? `<strong class="score-num">KO</strong><span class="pairs-num">Mercy</span>`
            : isPoints
              ? `<strong class="score-num">${p.score}</strong><span class="pairs-num">(${p.cardCount} krt)</span>`
              : `<strong class="score-num">${p.cardCount}</strong><span class="pairs-num">kartu</span>`;
      const quickWinTag =
        !isPoints && (p.wins || 0) > 0
          ? `<span class="uno-wins-chip is-compact" title="Menang ${p.wins} kali di room ini">&#9733;${p.wins}</span>`
          : '';
      const extraTag = isSeatWaiting
        ? '<span class="skip-tag">Menunggu</span>'
        : p.surrendered
          ? '<span class="surrender-tag">Keluar</span>'
          : p.eliminated
            ? '<span class="surrender-tag">Tersingkir</span>'
            : p.finished
              ? `<span class="rank-tag is-rank-${Math.min(3, p.finishRank || 1)}">Juara ${p.finishRank || 1}</span>`
              : vulnIds.includes(p.id)
                ? '<span class="surrender-tag">Lupa UNO</span>'
                : skippedTargetId === p.id && !isActive
                  ? '<span class="skip-tag">Di-Skip</span>'
                  : isActive
                    ? '<span class="turn-live-tag">Jalan</span>'
                    : '';
      return `
        <div class="score-pill ${pClass}${activeClass}${surClass}">
          <span class="player-badge">P${idx + 1}</span>
          <span class="player-name" title="${escapeHtml(nameText)}">${escapeHtml(nameText)}</span>
          ${rightStat}
          ${quickWinTag}
          ${extraTag}
        </div>
      `;
    })
    .join('');

  // Viewer profile card & active cooldown ring (only fills on your turn)
  if (el.unoViewerProfile && viewer) {
    el.unoViewerProfile.classList.remove('is-p1', 'is-p2', 'is-p3', 'is-p4', 'is-p5', 'is-p6');
    el.unoViewerProfile.classList.add(`is-p${(viewerIdx % 6) + 1}`);
    if (el.unoViewerAvatarBadge) el.unoViewerAvatarBadge.textContent = `P${viewerIdx + 1}`;
    if (el.unoViewerName) el.unoViewerName.textContent = viewer.name || 'Anda';
    if (el.unoViewerMercyChip) {
      const mLim = state.mercyLimit || cfg.mercyLimit || 0;
      const showMercyChip = mLim > 0 && !viewer.surrendered && !viewer.eliminated && !viewer.finished;
      el.unoViewerMercyChip.hidden = !showMercyChip;
      if (showMercyChip) {
        const curCnt = viewer.hand?.length ?? viewer.cardCount ?? 0;
        el.unoViewerMercyChip.textContent = `${curCnt}/${mLim}`;
        el.unoViewerMercyChip.classList.toggle('is-danger', curCnt >= mLim - 5);
      }
    }
    if (el.unoViewerWinChip) {
      const showWins = !isPoints && (viewer.wins || 0) > 0;
      el.unoViewerWinChip.hidden = !showWins;
      if (showWins) el.unoViewerWinChip.textContent = `★ ${viewer.wins}x`;
    }
  }

  if (state.turnRemainingMs > 0 && !state.pendingPenaltyActive && isViewerTurn) {
    const totalTurnMs = state.turnDurationMs || (state.config?.turnSeconds ? state.config.turnSeconds * 1000 : state.turnRemainingMs);
    startUnoCountdown(state.turnRemainingMs, totalTurnMs, true);
  } else {
    stopUnoCountdown();
  }

  // Event callout, SFX (both Solo & Online), & screen reader aria-live announcements
  if (state.lastEvent && state.lastEvent.id !== appState.unoLastEventId) {
    appState.unoLastEventId = state.lastEvent.id;
    const ev = state.lastEvent;
    playUnoEventSfx(ev);
    let variant = '';
    if (['skip', 'opener_skip', 'turn_timeout'].includes(ev.type) || (ev.type === 'reverse' && ev.actedAsSkip)) {
      variant = 'skip';
    } else if (['reverse', 'opener_reverse'].includes(ev.type)) {
      variant = 'reverse';
    } else if (
      [
        'draw2',
        'draw4',
        'opener_draw2',
        'opener_draw2_stack',
        'wild4',
        'wild_plus',
        'wild4_challenge_open',
        'stack_draw2',
        'stack_draw4',
        'stack_wild4',
        'stack_wild_reverse4',
        'stack_wild_plus',
        'stack_penalty',
        'challenge_fail',
        'challenge_accept',
        'wild_roulette_resolved',
        'wild_gali_resolved',
        'mercy_eliminated',
        'uno_catch'
      ].includes(ev.type)
    ) {
      variant = 'penalty';
    } else if (['draw_pass', 'draw_keep_turn', 'draw_playable'].includes(ev.type)) {
      variant = 'draw';
    } else if (['uno_call', 'challenge_success', 'player_finished'].includes(ev.type)) {
      variant = 'uno';
    } else if (['wild', 'color_chosen', 'discard_all', 'zero_pass', 'seven_swap'].includes(ev.type)) {
      variant = 'wild';
    }
    const isWarn = variant === 'penalty' || variant === 'skip' || ['turn_timeout', 'timeout_surrender'].includes(ev.type);
    const hideRoutineCallout = ['play', 'choosing_color', 'draw_pass', 'draw_keep_turn', 'draw_playable', 'keep_drawn'].includes(ev.type);
    if (ev.message) {
      if (!hideRoutineCallout) {
        let calloutMsg = ev.message;
        if (ev.type === 'wild_roulette_resolved' || ev.type === 'wild_gali_resolved') {
          const victim = players.find((p) => p.id === ev.victimId);
          const victimLabel = victim ? (victim.id === viewerId ? 'Anda' : victim.name) : 'Lawan';
          const colorLabel = UNO_COLOR_LABELS[ev.color || state.activeColor] || 'target';
          calloutMsg = `${victimLabel} menggali Color Roulette mencari warna ${colorLabel}...`;
        }
        showUnoCallout(calloutMsg, { warn: isWarn, variant, durationMs: isWarn ? 3000 : 2500 });
      }
      announceUnoLive(ev.message);
    }

    // Cheeky Bot reaction emote in Solo mode when hitting human with Skip/+2/+4/+6..+25/Roulette/Gali
    if (
      appState.unoActiveMode === 'solo' && !state.passAndPlay &&
      ev.actorId &&
      ev.actorId !== 'human' &&
      [
        'skip',
        'skip_everyone',
        'draw2',
        'draw4',
        'wild4',
        'wild_plus',
        'stack_draw2',
        'stack_draw4',
        'stack_wild4',
        'stack_wild_reverse4',
        'stack_wild_plus',
        'wild_gali_resolved',
        'uno_catch'
      ].includes(ev.type) &&
      (ev.skippedPlayerId === 'human' || ev.victimId === 'human' || ev.targetId === 'human') &&
      Math.random() < 0.6
    ) {
      const taunts = ['mock', 'laugh', 'smug'];
      const chosen = taunts[Math.floor(Math.random() * taunts.length)];
      unoCanvas.showEmote(ev.actorId, chosen);
    }
  }

  const shouldAutoDraw =
    isViewerTurn &&
    !state.passAndPlay &&
    state.status === 'PLAYING' &&
    !state.pendingPenaltyActive &&
    !state.pendingUnoHold &&
    Array.isArray(state.playableCardIds) &&
    state.playableCardIds.length === 0;

  if (shouldAutoDraw) {
    const autoKey = `${state.roundNumber}:${state.stateVersion}:${viewerId}`;
    if (unoAutoDrawStateKey !== autoKey) {
      clearUnoAutoDraw();
      unoAutoDrawStateKey = autoKey;
      const expectedVersion = state.stateVersion;
      const delayMs = state.isStackingActive ? 750 : 650;
      unoAutoDrawTimer = setTimeout(() => {
        unoAutoDrawTimer = null;
        if (appState.view !== 'uno_play') return;
        const cur = appState.unoState;
        if (!cur || cur.stateVersion !== expectedVersion || cur.status !== 'PLAYING') return;
        if (cur.currentPlayerId !== viewerId || cur.pendingPenaltyActive) return;
        if (Array.isArray(cur.playableCardIds) && cur.playableCardIds.length > 0) return;
        runUnoAction(() =>
          appState.unoActiveMode === 'online' ? unoOnlineClient.drawCard() : unoLocalRunner.drawCard()
        );
      }, delayMs);
    }
  } else {
    clearUnoAutoDraw();
  }

  // Action Bar Buttons
  const hand = viewer?.hand || [];
  const inWaitingDrawn = isViewerTurn && state.status === 'WAITING_DRAWN_ACTION';
  const alreadyDrawnThisTurn = Boolean(
    isViewerTurn && state.status === 'PLAYING' && state.hasDrawnThisTurn && !state.isStackingActive
  );
  const canKeepPass = inWaitingDrawn || alreadyDrawnThisTurn;
  el.unoDrawBtn.hidden = canKeepPass;
  el.unoDrawBtn.disabled =
    !isViewerTurn ||
    state.status !== 'PLAYING' ||
    Boolean(state.pendingPenaltyActive) ||
    Boolean(state.pendingUnoHold) ||
    shouldAutoDraw ||
    alreadyDrawnThisTurn;
  const isDigMode = cfg.drawMode === 'until_playable';
  el.unoDrawBtn.textContent = shouldAutoDraw
    ? state.isStackingActive
      ? `Mengambil +${state.pendingDrawCount}...`
      : isDigMode
        ? 'Menggali Kartu...'
        : 'Mengambil 1 Kartu...'
    : state.isStackingActive
      ? `Ambil +${state.pendingDrawCount} Penalti`
      : isDigMode
        ? 'Gali Sampai Dapat'
        : 'Ambil 1 Kartu';

  el.unoPlayDrawnBtn.hidden = !inWaitingDrawn;
  el.unoKeepDrawnBtn.hidden = !canKeepPass;
  el.unoKeepDrawnBtn.disabled = !canKeepPass;

  const hasPlayableCard =
    Array.isArray(state.playableCardIds) && state.playableCardIds.length > 0;
  const canPreCallUno =
    isViewerTurn &&
    (state.status === 'PLAYING' || state.status === 'WAITING_DRAWN_ACTION') &&
    !state.pendingPenaltyActive &&
    hand.length === 2 &&
    hasPlayableCard &&
    !viewer.hasCalledUno;
  const canPostCallUno =
    Boolean(viewer) &&
    hand.length === 1 &&
    !viewer.hasCalledUno &&
    vulnIds.includes(viewer.id);
  el.unoCallBtn.disabled = !(canPreCallUno || canPostCallUno);

  const catchableId = cfg.unoPenalty === 'off' ? null : vulnIds.find((id) => id !== viewerId) || null;
  const vulnPlayer = catchableId ? players.find((p) => p.id === catchableId) : null;
  if (vulnPlayer && viewerId && !isViewerOut) {
    el.unoCatchBtn.hidden = false;
    el.unoCatchBtn.disabled = false;
    el.unoCatchBtn.textContent = `Tangkap UNO! (${vulnPlayer.name})`;
  } else {
    el.unoCatchBtn.hidden = true;
    el.unoCatchBtn.disabled = true;
  }

  // Update Table Canvas
  unoCanvas.setState(state, viewerId);

  // Color Picker Modal (mandatory turn modal)
  const showColorModal = isViewerTurn && state.status === 'CHOOSING_COLOR';
  if (showColorModal && el.unoColorPrompt) {
    const ctxKind = state.colorChoiceContext?.kind;
    el.unoColorPrompt.textContent =
      ctxKind === 'wild_roulette' || ctxKind === 'wild_gali'
        ? 'Wild Color Roulette! Pilih Warna yang Harus Digali Lawan'
        : 'Pilih Warna Kartu Wild';
  }
  if (showColorModal && el.unoColorModal.hidden) {
    if (roomChatState.open) setRoomChatOpen(false);
    resetUnoColorPickUI();
    el.unoColorModal.hidden = false;
    requestAnimationFrame(() => document.getElementById('uno-color-red-btn')?.focus());
  } else if (!showColorModal && !unoColorPicking) {
    resetUnoColorPickUI();
    el.unoColorModal.hidden = true;
  }

  // Challenge Wild +4 Modal (mandatory turn modal for victim)
  const isChallengeVictim =
    state.status === 'CHALLENGE_WD4' &&
    state.pendingChallenge &&
    state.pendingChallenge.victimId === viewerId &&
    !viewer?.surrendered;
  if (isChallengeVictim) {
    if (roomChatState.open) setRoomChatOpen(false);
    const offender = players.find((p) => p.id === state.pendingChallenge.offenderId);
    const prevColor = state.pendingChallenge.previousActiveColor
      ? UNO_COLOR_LABELS[state.pendingChallenge.previousActiveColor]
      : '-';
    const nextColor = UNO_COLOR_LABELS[state.activeColor] || '-';
    const penaltyCount = state.isStackingActive ? state.pendingDrawCount : 4;
    const canChallenge =
      state.config?.wildDraw4Rule === 'challenge' &&
      (!state.config?.allowStacking || state.challengeEligible);
    const maxCap = state.maxStackPenalty || 100;
    const stackablePlus = hand.find((c) => ['wild4', 'wild6', 'wild8', 'wild10', 'wild25'].includes(c.value));
    const canStack = Boolean(state.config?.allowStacking && penaltyCount < maxCap && stackablePlus);

    el.unoChallengeDesc.textContent = `${offender?.name || 'Lawan'} melempar Wild +4 dan mengganti warna dari ${prevColor} menjadi ${nextColor}.`;
    el.unoChallengeAcceptBtn.textContent = `Terima (+${penaltyCount} Kartu)`;
    el.unoChallengeBluffBtn.hidden = !canChallenge;
    el.unoChallengeStackBtn.hidden = !canStack;
    if (canStack) {
      const plusMap = { wild4: '+4', wild6: '+6', wild8: '+8', wild10: '+10', wild25: '+25' };
      el.unoChallengeStackBtn.textContent = `Tumpuk (${plusMap[stackablePlus.value] || '+4'})`;
    }

    if (el.unoChallengeModal.hidden) {
      el.unoChallengeModal.hidden = false;
      requestAnimationFrame(() => el.unoChallengeAcceptBtn.focus());
    }
  } else {
    el.unoChallengeModal.hidden = true;
  }

  // Result Modal (ROUND_OVER / GAME_OVER)
  if (state.status === 'ROUND_OVER' || state.status === 'GAME_OVER') {
    openUnoResultModal(state, viewerId);
  } else {
    el.unoResultModal.hidden = true;
  }
}

function openUnoResultModal(state, viewerId) {
  el.surrenderModal.hidden = true;
  el.unoColorModal.hidden = true;
  el.unoChallengeModal.hidden = true;

  const isGameOver = state.status === 'GAME_OVER';
  const isHost = appState.unoActiveMode === 'solo' || state.hostPlayerId === viewerId;
  const isLastLoser = state.config?.finishMode === 'last_loser';
  const variantTitle = getUnoVariantTitle(state.config?.variant);
  const pointTarget = state.pointTarget || state.config?.pointTarget || (state.config?.gameMode === 'points1000' ? 1000 : 500);
  const isPointsMode = state.config?.gameMode === 'points500' || state.config?.gameMode === 'points1000';
  const isQuickMode = !isPointsMode;
  const winner = state.players.find((p) => p.id === (isGameOver ? state.winnerId : state.roundWinnerId));
  const loser = state.loserId ? state.players.find((p) => p.id === state.loserId) : null;
  const viewerSeat = state.players.find((p) => p.id === viewerId);
  const isSelfWin = winner && winner.id === viewerId;
  const isSelfLoser = Boolean(isLastLoser && loser && loser.id === viewerId);

  const modeBadgeBase = isPointsMode
    ? `${variantTitle} · ${pointTarget} Poin · Ronde ${state.roundNumber}`
    : `${variantTitle} · Quick Match`;
  el.unoResultModeBadge.textContent = isLastLoser ? `${modeBadgeBase} · Sisa 1 Kalah` : modeBadgeBase;

  el.unoResultTitle.textContent = isGameOver
    ? isSelfWin
      ? isLastLoser
        ? 'Anda Juara 1 UNO!'
        : 'Anda Juara UNO!'
      : isSelfLoser
        ? 'Anda Kalah Terakhir!'
        : isLastLoser && viewerSeat?.finishRank
          ? `Anda Juara ${viewerSeat.finishRank}! (${winner?.name || 'Pemain'} #1)`
          : `${winner?.name || 'Pemain'} Juara UNO!`
    : isSelfWin
      ? `Anda Menang Ronde ${state.roundNumber}!`
      : `${winner?.name || 'Pemain'} Menang Ronde ${state.roundNumber}`;

  const bySurrender = state.lastEvent?.type === 'game_over_surrender';
  const bd = state.lastRoundBreakdown;
  const mercyNote =
    bd && bd.mercyBonus > 0
      ? ` (termasuk +${bd.mercyBonus} bonus ${bd.mercyEliminatedCount} pemain tersingkir Mercy)`
      : '';
  el.unoResultSubtitle.textContent = isGameOver
    ? isPointsMode
      ? `Skor akhir mencapai ${winner?.score || 0} poin.`
      : isLastLoser && loser
        ? `${winner?.name || 'Pemain'} finis pertama (menang ${winner?.wins || 1}x), sedangkan ${loser.name} menjadi pemain terakhir yang kalah.`
        : bySurrender
          ? `${winner?.name || 'Pemain'} menang karena lawan keluar atau menyerah · Total menang di room: ${winner?.wins || 1}x.`
          : `Seluruh kartu di tangan pemenang telah habis · Total menang di room: ${winner?.wins || 1}x.`
    : `Ronde ini menambah +${bd?.roundPoints || 0} poin${mercyNote}. Target kemenangan: ${pointTarget} poin.`;

  const ranked = state.players
    .map((p, idx) => ({ ...p, originalIndex: idx }))
    .sort((a, b) => {
      if (winner) {
        if (a.id === winner.id) return -1;
        if (b.id === winner.id) return 1;
      }
      if (Boolean(a.surrendered) !== Boolean(b.surrendered)) return a.surrendered ? 1 : -1;
      if (Boolean(a.eliminated) !== Boolean(b.eliminated)) return a.eliminated ? 1 : -1;
      if (isLastLoser) {
        const ra = a.finishRank || 99;
        const rb = b.finishRank || 99;
        if (ra !== rb) return ra - rb;
      }
      if (isQuickMode) {
        return (b.wins || 0) - (a.wins || 0) || a.cardCount - b.cardCount;
      }
      return b.score - a.score || a.cardCount - b.cardCount;
    });
  const winSet = new Set(winner ? [state.players.findIndex((p) => p.id === winner.id)] : []);

  let tableHtml = '';
  if (bd && !isQuickMode) {
    tableHtml = `
      <table class="uno-points-table" aria-label="Rincian poin ronde UNO">
        <thead><tr><th>Pemain</th><th>Sisa Kartu</th><th>Nilai Kartu</th><th>Total Skor</th></tr></thead>
        <tbody>
          ${bd.perPlayer
            .map(
              (row) => `
            <tr>
              <td><strong>${escapeHtml(row.name)}</strong>${row.eliminated ? ' <small>(Mercy)</small>' : ''}</td>
              <td>${row.eliminated ? 'KO' : row.cardsLeft}</td>
              <td>${row.handPoints}</td>
              <td><strong>${row.totalScore}</strong></td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    `;
  }

  el.unoResultSummary.innerHTML = `
    <div class="podium-list">${buildPodiumHtml(
      ranked,
      winSet,
      (p) => {
        if (p.surrendered) return 'Keluar / Menyerah';
        if (p.eliminated) return 'Tersingkir (No Mercy)';
        if (isLastLoser) {
          if (state.loserId && p.id === state.loserId) return `Kalah Terakhir (${p.cardCount} kartu)`;
          if (p.finishRank) return `Juara ${p.finishRank} (Habis kartu)`;
        }
        if (winner && p.id === winner.id && p.cardCount === 0) return 'Habis kartu (Menang)';
        if (winner && p.id === winner.id) return 'Bertahan Terakhir (Menang)';
        return `${p.cardCount} kartu tersisa`;
      },
      (p) => (isQuickMode ? { value: p.wins || 0, unit: 'menang' } : { value: p.score || 0, unit: 'poin' })
    )}</div>
    ${tableHtml}
  `;

  if (state.isTournamentRoom) {
    el.unoResultMenuBtn.hidden = false;
    el.unoResultMenuBtn.textContent = 'Kembali ke Bagan';
    el.unoResultRematchBtn.hidden = true;
    el.unoResultNote.hidden = false;
    el.unoResultNote.textContent = 'Hasil pertandingan telah tercatat ke bagan turnamen.';
  } else if (isGameOver) {
    el.unoResultRematchBtn.hidden = false;
    el.unoResultMenuBtn.hidden = false;
    el.unoResultMenuBtn.textContent = 'Kembali ke Lobi';
    if (appState.unoActiveMode === 'online') {
      el.unoResultNote.hidden = false;
      el.unoResultNote.textContent = isHost
        ? 'Kembali ke Lobi membawa semua pemain ke ruang tunggu. Main Lagi langsung memulai pertandingan baru.'
        : 'Menunggu Host memilih: kembali ke lobi atau main lagi. Anda bisa menunggu di Lobi.';
      el.unoResultRematchBtn.textContent = 'Main Lagi';
      el.unoResultRematchBtn.disabled = !isHost;
    } else {
      el.unoResultNote.hidden = true;
      el.unoResultRematchBtn.textContent = 'Main Lagi';
      el.unoResultRematchBtn.disabled = false;
    }
  } else {
    el.unoResultRematchBtn.hidden = false;
    el.unoResultMenuBtn.hidden = true;
    el.unoResultNote.hidden = appState.unoActiveMode !== 'online';
    el.unoResultNote.textContent = isHost
      ? 'Klik Lanjut Ronde Berikutnya untuk memulai ronde baru.'
      : `Menunggu Host memulai Ronde ${state.roundNumber + 1}...`;
    el.unoResultRematchBtn.textContent = 'Ronde Berikutnya';
    el.unoResultRematchBtn.disabled = !isHost;
  }

  el.unoResultModal.hidden = false;
}

// =====================================================
// MEJA MEMORI RENDERING
// =====================================================
function renderLocalPlay(state) {
  if (el.memPlayJoinReqBar) {
    el.memPlayJoinReqBar.hidden = true;
    el.memPlayJoinReqBar.innerHTML = '';
  }
  el.playModeInfo.textContent =
    state.mode === 'solo'
      ? `Solo | ${state.cardCount} Kartu`
      : `${state.players.length}P Lokal | ${state.cardCount} Kartu`;
  el.onlineConnInfo.hidden = true;
  el.playSurrenderBtn.hidden = state.status === 'finished';
  el.playRestartBtn.hidden = false;
  el.playSurrenderBtn.textContent = 'Menyerah';
  el.playSurrenderBtn.classList.remove('btn-spectate-lobby');
  el.playSurrenderBtn.classList.add('btn-danger-quiet');
  el.playSurrenderBtn.dataset.mode = 'surrender';
  el.playRestartBtn.textContent = 'Acak Ulang';

  if (state.lastEvent && state.lastEvent.id !== appState.lastLocalEventId) {
    appState.lastLocalEventId = state.lastEvent.id;
    if (state.lastEvent.type === 'peek_started') {
      showTableCallout('Intip & Hafalkan Posisi Kartu!', { tone: 'brass', durationMs: 1400 });
    } else if (state.lastEvent.type === 'peek_ended') {
      showTableCallout('Waktu Intip Selesai, Mulai!', { tone: 'brass', durationMs: 1200 });
    } else if (state.lastEvent.type === 'turn_timeout') {
      if (state.mode !== 'solo') {
        const prevName = state.players[state.lastEvent.timedOutPlayer]?.name || 'Pemain';
        const nextName = state.players[state.currentTurn]?.name || 'Lawan';
        showTableCallout(`Waktu Habis! Giliran ${nextName}`, {
          tone: `p${(state.currentTurn % 4) + 1}`,
          durationMs: 1500
        });
        showAlert(`Waktu ${prevName} habis! Giliran berpindah ke ${nextName}.`, 'info', 2200);
      } else {
        showTableCallout('Waktu Jawab Habis! Seri Direset', { tone: 'warn', durationMs: 1300 });
        showAlert('Waktu jawab habis! Seri direset dan timer mulai ulang.', 'info', 2000);
      }
    } else if (state.lastEvent.type === 'player_surrendered') {
      const quitName = state.players[state.lastEvent.surrenderedPlayer]?.name || 'Pemain';
      showTableCallout(`${quitName} Menyerah`, { tone: 'warn', durationMs: 1450 });
      showAlert(`${quitName} menyerah! Permainan lanjut untuk pemain tersisa.`, 'info', 2600);
    } else if (state.lastEvent.type === 'skill_used' && state.lastEvent.message) {
      showTableCallout(state.lastEvent.message, { tone: 'brass', durationMs: 1500 });
      showAlert(state.lastEvent.message, 'info', 2400);
    } else if (state.lastEvent.type === 'match' && state.lastEvent.viaSkill && state.lastEvent.message) {
      showTableCallout(state.lastEvent.message, { tone: 'brass', durationMs: 1450 });
      showAlert(state.lastEvent.message, 'info', 2400);
    } else if (state.lastEvent.type === 'shield_saved') {
      const savedName = state.players[state.lastEvent.playerIndex]?.name || 'Pemain';
      showTableCallout('Tameng Melindungi Giliran!', { tone: 'brass', durationMs: 1400 });
      showAlert(`Tameng Giliran aktif! ${savedName} tetap lanjut bermain.`, 'info', 2400);
    }
  }

  const activePlayer = state.players[state.currentTurn];
  const isPlaying = state.status === 'playing' && !state.resolving;

  if (state.mode !== 'solo' && state.status === 'playing') {
    if (lastObservedTurn !== -1 && lastObservedTurn !== state.currentTurn) {
      showTableCallout(`Giliran ${activePlayer.name} (P${state.currentTurn + 1})`, {
        tone: `p${(state.currentTurn % 4) + 1}`,
        durationMs: 1200
      });
    }
    lastObservedTurn = state.currentTurn;
  } else {
    lastObservedTurn = -1;
  }

  if (state.mode === 'solo') {
    el.hudSolo.hidden = false;
    el.hudDuel.hidden = true;

    const p = state.players[0];
    if (p.score > lastObservedSoloScore) {
      triggerScoreBump(el.soloScore);
    }
    lastObservedSoloScore = p.score;
    el.soloScore.textContent = String(p.score);
    el.soloPairs.textContent = `${p.pairs}/${state.cardCount / 2}`;
    el.soloMoves.textContent = String(state.moves);
    el.soloTime.textContent = formatTime(state.elapsedSec);
    el.soloStreak.textContent = `${state.streak}x`;

    applyTurnSpotlight(el.turnSpotlight, el.duelStatusText, el.duelStreakText, {
      playerIndex: 0,
      isWaiting: state.status !== 'playing',
      title: state.status === 'peeking' ? 'Hafalkan Kartu!' : 'Mode Solo: Giliran Jalan',
      subtitle:
        state.status === 'peeking'
          ? 'Tutup otomatis saat waktu intip habis'
          : 'Pilih 2 kartu atau aktifkan skill'
    });
  } else {
    el.hudSolo.hidden = true;
    el.hudDuel.hidden = false;

    renderMultiHudPlayers(state.players, state.currentTurn, -1, state.status === 'playing');

    applyTurnSpotlight(el.turnSpotlight, el.duelStatusText, el.duelStreakText, {
      playerIndex: state.currentTurn,
      isWaiting: state.status !== 'playing',
      title:
        state.status === 'peeking'
          ? 'Hafalkan Kartu!'
          : `Giliran Jalan: ${activePlayer.name} (P${state.currentTurn + 1})`,
      subtitle:
        state.status === 'peeking'
          ? `Mulai pertama oleh ${activePlayer.name}`
          : state.streak > 0
            ? `Seri ${state.streak}x aktif, terus jawab!`
            : 'Benar = lanjut terus & reset waktu'
    });
  }

  renderActiveBuffs({
    player: activePlayer,
    streak: state.streak,
    nextTurnPenaltySec: state.nextTurnPenaltySec
  });

  renderSkillDock({
    skillsEnabled: state.skillsEnabled,
    ownerLabel: state.mode === 'solo' ? 'Skill Anda' : `Skill P${state.currentTurn + 1}`,
    skills: activePlayer?.skills || [],
    canUse: isPlaying && !activePlayer?.surrendered
  });

  let topBarRatio = 0;
  let topBarColor = BAR_COLORS.peek;

  if (state.status === 'peeking' && state.peekDurationMs > 0) {
    topBarRatio = state.peekRemainingMs / state.peekDurationMs;
    topBarColor = BAR_COLORS.peek;
    el.peekPill.hidden = false;
    el.peekSkipBtn.hidden = false;
    el.peekPillText.textContent = `Intip: ${formatCountdown(state.peekRemainingMs)}`;
    el.turnTimerPill.hidden = true;
  } else if (
    state.status === 'playing' &&
    !state.resolving &&
    state.turnSeconds > 0 &&
    state.turnDurationMs > 0
  ) {
    el.peekPill.hidden = true;
    topBarRatio = state.turnRemainingMs / state.turnDurationMs;
    topBarColor = applyTurnTimerPill(state.turnRemainingMs, state.currentTurn, state.mode);
  } else {
    el.peekPill.hidden = true;
    el.turnTimerPill.hidden = true;
  }

  const localTurnPlayer = state.players[state.currentTurn];
  board.setState({
    deck: state.deck,
    cardCount: state.cardCount,
    canInteract: isPlaying,
    mode: state.mode,
    lastEvent: state.lastEvent,
    topBarRatio,
    topBarColor,
    frameColor: state.status === 'playing' ? getPlayerAccent(state.currentTurn) : undefined,
    turnLabel:
      state.status === 'playing' && state.mode !== 'solo' && localTurnPlayer
        ? `P${state.currentTurn + 1}: ${localTurnPlayer.name}`
        : ''
  });

  if (state.status === 'finished') {
    openLocalResultModal(state);
  } else {
    el.resultModal.hidden = true;
  }
}

function renderLobby(room, playerIndex) {
  renderOnlineLobbyBanner(el.viewLobby, room, { gameId: MEJA_MEMORI_GAME_ID });
  const isHost = playerIndex === 0;
  el.lobbyRoomCode.textContent = room.code;

  const joinedPlayers = (room.players || []).filter(Boolean);
  sound.syncLobbyPresence(
    `mem:${room.code || 'room'}`,
    joinedPlayers,
    room.joinRequests,
    joinedPlayers[playerIndex]?.id
  );
  const maxPlayers = normalizeMaxPlayers(room.maxPlayers ?? Math.max(2, joinedPlayers.length));

  syncPlayerCountPills(
    el.lobbyMaxPlayersGrid,
    maxPlayers,
    !isHost,
    Math.max(2, joinedPlayers.length)
  );
  syncVisibilityPills(el.lobbyVisibilityGrid, room.visibility || 'public', !isHost);
  renderHostJoinRequests({
    wrapEl: el.lobbyJoinRequestsWrap,
    countEl: el.lobbyRequestsCount,
    listEl: el.lobbyJoinRequestsList,
    isHost,
    requests: room.joinRequests
  });

  const slotsHtml = [];
  for (let i = 0; i < maxPlayers; i += 1) {
    const p = joinedPlayers[i];
    const roleLabel = i === 0 ? 'Host' : 'Tamu';
    if (p) {
      const youTag = i === playerIndex ? ' (Anda)' : '';
      const statusText = p.connected ? 'Terhubung' : 'Bergabung';
      slotsHtml.push(`
        <div class="player-slot is-p${i + 1}">
          <div class="slot-head">
            <span class="player-badge">P${i + 1}</span>
            <span class="slot-role">${roleLabel}</span>
          </div>
          <strong class="slot-name">${escapeHtml(p.name)}${youTag}</strong>
          <span class="slot-status">${statusText}</span>
        </div>
      `);
    } else {
      slotsHtml.push(`
        <div class="player-slot is-p${i + 1} is-empty">
          <div class="slot-head">
            <span class="player-badge">P${i + 1}</span>
            <span class="slot-role">${roleLabel}</span>
          </div>
          <strong class="slot-name">Menunggu pemain...</strong>
          <span class="slot-status">Slot kosong</span>
        </div>
      `);
    }
  }
  el.lobbyPlayersGrid.innerHTML = slotsHtml.join('');

  syncCardControls(el.lobbyCardGrid, el.lobbyCardSlider, el.lobbyCardNumber, room.cardCount, !isHost);
  syncPeekControls(el.lobbyPeekGrid, el.lobbyPeekSlider, el.lobbyPeekNumber, room.peekSeconds, !isHost);
  syncTurnControls(el.lobbyTurnGrid, el.lobbyTurnSlider, el.lobbyTurnNumber, room.turnSeconds, !isHost);

  el.lobbyConfigHint.textContent = isHost
    ? `${room.cardCount} kartu (${room.cardCount / 2} pasang)`
    : `Host memilih ${room.cardCount} kartu (${room.cardCount / 2} pasang)`;
  el.lobbyPeekHint.textContent = formatPeekLabel(room.peekSeconds);
  el.lobbyTurnHint.textContent =
    room.turnSeconds === 0 ? 'Tanpa batas waktu' : `${room.turnSeconds} detik per giliran`;

  const skillsOn = room.skillsEnabled !== false;
  el.lobbySkillsToggle.classList.toggle('is-on', skillsOn);
  el.lobbySkillsToggle.disabled = !isHost;
  el.lobbySkillsToggle.setAttribute('aria-pressed', String(skillsOn));
  el.lobbySkillsToggle.textContent = skillsOn ? 'Skill: Aktif' : 'Skill: Mati';
  el.lobbySkillsHint.textContent = skillsOn
    ? '3 skill acak (dari 12) dibagikan saat mulai'
    : 'Mode klasik tanpa skill';

  const joinedCount = joinedPlayers.length;
  el.lobbyStartBtn.hidden = !isHost;
  el.lobbyStartBtn.disabled = !isHost || joinedCount < 2;
  el.lobbyStartBtn.textContent =
    joinedCount >= 2 ? `Mulai (${joinedCount} Pemain)` : 'Mulai Duel';

  if (joinedCount < 2) {
    el.lobbyWaitNote.textContent = `Bagikan kode/link ke teman (${joinedCount}/${maxPlayers} pemain).`;
  } else if (isHost) {
    el.lobbyWaitNote.textContent = `${joinedCount}/${maxPlayers} pemain masuk. Bisa langsung mulai atau tunggu teman lain.`;
  } else {
    el.lobbyWaitNote.textContent = `${joinedCount}/${maxPlayers} pemain masuk. Menunggu Host memulai...`;
  }

  const memLiveGame = room.status === 'playing' || room.status === 'peeking';
  if (el.lobbySpectateBanner) el.lobbySpectateBanner.hidden = !memLiveGame;
  if (memLiveGame) {
    el.lobbyStartBtn.disabled = true;
    el.lobbyWaitNote.textContent = 'Pertandingan sedang berjalan. Anda bisa menonton sambil menunggu.';
  }
}

function renderOnlinePlay(room, playerIndex) {
  const isHost = playerIndex === 0;
  const me = room.players[playerIndex];
  const iSurrendered = Boolean(me?.surrendered);
  const iWaiting = Boolean(me?.waitingNextRound);
  const iOut = iSurrendered || iWaiting;

  renderInGameJoinRequests(
    el.memPlayJoinReqBar,
    isHost,
    room.joinRequests,
    (requestId, accept) => onlineClient.respondJoinRequest({ requestId, accept })
  );

  el.playModeInfo.textContent = `Room ${room.code} | ${room.players.length}P | ${room.cardCount} Kartu`;
  el.onlineConnInfo.hidden = false;
  const memSpectateMode = iOut && (room.status === 'playing' || room.status === 'peeking');
  el.playSurrenderBtn.hidden = room.status === 'finished' || (iOut && !memSpectateMode);
  el.playSurrenderBtn.textContent = memSpectateMode ? 'Kembali ke Lobi' : 'Menyerah';
  el.playSurrenderBtn.classList.toggle('btn-spectate-lobby', memSpectateMode);
  el.playSurrenderBtn.classList.toggle('btn-danger-quiet', !memSpectateMode);
  el.playSurrenderBtn.dataset.mode = memSpectateMode ? 'lobby' : 'surrender';
  el.playRestartBtn.hidden = room.status !== 'finished';
  el.playRestartBtn.textContent = 'Hasil & Main Lagi';

  el.hudSolo.hidden = true;
  el.hudDuel.hidden = false;

  renderMultiHudPlayers(room.players, room.currentTurn, playerIndex, room.status === 'playing');

  const isMyTurn = !iOut && room.currentTurn === playerIndex && room.status === 'playing';
  const activePlayer = room.players[room.currentTurn];

  let initialBarRatio = 0;
  let initialBarColor = BAR_COLORS.peek;

  if (room.status === 'peeking') {
    applyTurnSpotlight(el.turnSpotlight, el.duelStatusText, el.duelStreakText, {
      playerIndex: room.currentTurn,
      isWaiting: false,
      title: 'Hafalkan Kartu!',
      subtitle: `Giliran pertama: ${activePlayer?.name || 'Pemain 1'}`
    });
    initialBarRatio = room.peekDurationMs > 0 ? room.peekRemainingMs / room.peekDurationMs : 0;
    initialBarColor = BAR_COLORS.peek;
    startOnlineCountdown({
      kind: 'peek',
      remainingMs: room.peekRemainingMs,
      totalMs: room.peekDurationMs,
      currentTurn: room.currentTurn
    });
  } else if (
    room.status === 'playing' &&
    !room.resolving &&
    room.turnSeconds > 0 &&
    room.turnDurationMs > 0
  ) {
    applyTurnSpotlight(el.turnSpotlight, el.duelStatusText, el.duelStreakText, {
      playerIndex: room.currentTurn,
      isWaiting: !isMyTurn,
      title: isMyTurn
        ? `Giliran Anda Jalan! (P${playerIndex + 1})`
        : `Giliran Jalan: ${activePlayer?.name || 'Lawan'} (P${room.currentTurn + 1})`,
      subtitle: iWaiting
        ? 'Anda baru bergabung — menunggu ronde berikutnya untuk ikut bermain'
        : iSurrendered
          ? 'Anda sudah menyerah pada ronde ini'
          : isMyTurn
            ? room.streak > 0
              ? `Seri ${room.streak}x aktif, lanjut terus!`
              : 'Pilih 2 kartu atau pakai skill'
            : 'Menunggu langkah pemain aktif'
    });
    initialBarRatio = room.turnRemainingMs / room.turnDurationMs;
    initialBarColor = getPlayerAccent(room.currentTurn);
    startOnlineCountdown({
      kind: 'turn',
      remainingMs: room.turnRemainingMs,
      totalMs: room.turnDurationMs,
      currentTurn: room.currentTurn
    });
  } else {
    stopOnlineCountdown();
    el.peekPill.hidden = true;
    el.turnTimerPill.hidden = true;
    applyTurnSpotlight(el.turnSpotlight, el.duelStatusText, el.duelStreakText, {
      playerIndex: room.currentTurn,
      isWaiting: !isMyTurn,
      title: isMyTurn
        ? `Giliran Anda Jalan! (P${playerIndex + 1})`
        : `Giliran Jalan: ${activePlayer?.name || 'Lawan'} (P${room.currentTurn + 1})`,
      subtitle: iSurrendered
        ? 'Anda sudah menyerah pada ronde ini'
        : isMyTurn
          ? 'Pilih 2 kartu atau pakai skill'
          : 'Menunggu langkah pemain aktif'
    });
  }

  renderActiveBuffs({
    player: activePlayer,
    streak: room.streak,
    nextTurnPenaltySec: room.nextTurnPenaltySec
  });

  renderSkillDock({
    skillsEnabled: room.skillsEnabled !== false,
    ownerLabel: 'Skill Anda',
    skills: me?.skills || [],
    canUse: isMyTurn && !room.resolving
  });

  if (room.status === 'playing') {
    sound.syncTurnState(`mem:${room.code || 'room'}`, isMyTurn);
    if (lastObservedTurn !== -1 && lastObservedTurn !== room.currentTurn) {
      showTableCallout(
        isMyTurn
          ? 'Giliran Anda Jalan!'
          : `Giliran ${activePlayer?.name || 'Lawan'} (P${room.currentTurn + 1})`,
        { tone: `p${(room.currentTurn % 4) + 1}`, durationMs: 1200 }
      );
    }
    lastObservedTurn = room.currentTurn;
  } else {
    lastObservedTurn = -1;
  }

  if (room.lastEvent && room.lastEvent.id !== appState.lastOnlineEventId) {
    appState.lastOnlineEventId = room.lastEvent.id;
    if (room.lastEvent.type === 'peek_started') {
      showTableCallout('Intip & Hafalkan Posisi Kartu!', { tone: 'brass', durationMs: 1400 });
    } else if (room.lastEvent.type === 'card_flipped' && room.lastEvent.playerIndex !== playerIndex) {
      sound.playFlip();
    } else if (room.lastEvent.type === 'peek_ended') {
      sound.playFlip();
      showTableCallout('Waktu Intip Selesai, Mulai!', { tone: 'brass', durationMs: 1200 });
    } else if (room.lastEvent.type === 'match') {
      if (room.status === 'finished') sound.playWin();
      else sound.playMatch(room.lastEvent.streak);
      if (room.lastEvent.viaSkill && room.lastEvent.message) {
        showTableCallout(room.lastEvent.message, { tone: 'brass', durationMs: 1450 });
        showAlert(room.lastEvent.message, 'info', 2400);
      }
    } else if (room.lastEvent.type === 'mismatch') {
      sound.playMismatch();
    } else if (room.lastEvent.type === 'turn_timeout') {
      sound.playTimeout();
      const timedOutName = room.players[room.lastEvent.timedOutPlayer]?.name || 'Pemain';
      const nextName = room.players[room.currentTurn]?.name || 'Lawan';
      showTableCallout(`Waktu Habis! Giliran ${nextName}`, {
        tone: `p${(room.currentTurn % 4) + 1}`,
        durationMs: 1450
      });
      showAlert(`Waktu ${timedOutName} habis! Giliran berpindah ke ${nextName}.`, 'info', 2200);
    } else if (room.lastEvent.type === 'player_surrendered') {
      sound.playSurrender();
      const quitName = room.players[room.lastEvent.surrenderedPlayer]?.name || 'Pemain';
      showTableCallout(`${quitName} Menyerah`, { tone: 'warn', durationMs: 1450 });
      showAlert(`${quitName} menyerah! Permainan lanjut untuk pemain tersisa.`, 'info', 2600);
    } else if (room.lastEvent.type === 'surrender_end') {
      sound.playSurrender();
    } else if (room.lastEvent.type === 'skill_used') {
      sound.playSkill();
      if (room.lastEvent.message) {
        showTableCallout(room.lastEvent.message, { tone: 'brass', durationMs: 1500 });
        showAlert(room.lastEvent.message, 'info', 2400);
      }
    } else if (room.lastEvent.type === 'shield_saved') {
      sound.playSkill();
      const savedName = room.players[room.lastEvent.playerIndex]?.name || 'Pemain';
      showTableCallout('Tameng Melindungi Giliran!', { tone: 'brass', durationMs: 1400 });
      showAlert(`Tameng Giliran aktif! ${savedName} tetap lanjut bermain.`, 'info', 2400);
    }
  }

  board.setState({
    deck: room.deck,
    cardCount: room.cardCount,
    canInteract: isMyTurn && !room.resolving,
    mode: 'online',
    lastEvent: room.lastEvent,
    topBarRatio: initialBarRatio,
    topBarColor: initialBarColor,
    frameColor: room.status === 'playing' ? getPlayerAccent(room.currentTurn) : undefined,
    turnLabel:
      room.status === 'playing' && room.players[room.currentTurn]
        ? `P${room.currentTurn + 1}: ${room.players[room.currentTurn].name}`
        : ''
  });

  if (room.status === 'finished') {
    openOnlineResultModal(room, isHost);
  } else {
    el.resultModal.hidden = true;
  }
}

// =====================================================
// URUT KILAT RENDERING
// =====================================================
function renderSequencePlay(state) {
  const isOnline = state.mode === 'online';
  if (!isOnline) persistSeqLocalSnapshot();
  el.seqPlayMeta.textContent =
    state.mode === 'solo'
      ? `Solo | ${state.tileCount} Ubin`
      : `${state.players.length}P ${isOnline ? 'Online' : 'Lokal'} | ${state.tileCount} Ubin`;
  const room = isOnline ? appState.seqRoom : null;
  const me = state.players[state.yourIndex];
  el.seqSurrenderBtn.hidden = state.phase === 'finished' || Boolean(
    isOnline && (!me || me.surrendered || room?.isTournamentRoom || state.phase === 'waiting')
  );
  el.seqRestartBtn.hidden = isOnline;
  el.seqMenuBtn.textContent = isOnline ? 'Keluar Room' : 'Pengaturan';

  if (state.mode === 'solo') {
    el.seqHudSolo.hidden = false;
    el.seqHudMulti.hidden = true;
    el.seqSoloScore.textContent = String(state.players[0].score);
    el.seqSoloLen.textContent = String(state.sequenceLength);
    el.seqSoloRound.textContent = String(state.roundLevel);

    applyTurnSpotlight(el.seqTurnSpotlight, el.seqStatusTitle, el.seqStatusSub, {
      playerIndex: 0,
      isWaiting: state.phase !== 'input',
      title:
        state.phase === 'showing'
          ? 'Perhatikan Pola'
          : state.phase === 'input'
            ? 'Giliran Anda Ulangi Pola!'
            : 'Ronde Selesai',
      subtitle: state.statusNote
    });
  } else {
    el.seqHudSolo.hidden = true;
    el.seqHudMulti.hidden = false;
    el.seqHudMulti.innerHTML = state.players
      .map((p, idx) => {
        const isActive = !p.surrendered && idx === state.currentTurn;
        const activeClass = isActive ? ' is-active' : '';
        const surClass = p.surrendered ? ' is-surrendered' : '';
        const badge = p.surrendered
          ? '<span class="surrender-tag">Gugur</span>'
          : isActive && state.phase === 'input'
            ? '<span class="turn-live-tag">Jalan</span>'
            : `<span class="pairs-num">${p.lives} nyawa</span>`;
        return `
          <div class="score-pill is-p${idx + 1}${activeClass}${surClass}">
            <span class="player-badge">P${idx + 1}</span>
            <span class="player-name">${escapeHtml(p.name)}</span>
            <strong class="score-num">${p.score}</strong>
            ${badge}
          </div>
        `;
      })
      .join('');

    const activePlayer = state.players[state.currentTurn];
    const canPlay = state.phase === 'input' && (!isOnline || state.currentTurn === state.yourIndex);
    const syncNote = isOnline && appState.seqConnection !== 'connected'
      ? 'Menyambung ulang ke room…'
      : state.statusNote;
    applyTurnSpotlight(el.seqTurnSpotlight, el.seqStatusTitle, el.seqStatusSub, {
      playerIndex: state.currentTurn,
      isWaiting: !canPlay,
      title:
        state.phase === 'waiting' ? 'Menunggu Pertandingan'
          : state.phase === 'finished' ? 'Ronde Selesai'
            : state.phase === 'showing' ? `Perhatikan Pola · ${activePlayer?.name || ''}`
              : canPlay && isOnline ? 'Giliran Anda Ulangi Pola!'
                : `Giliran ${activePlayer?.name || 'Pemain'}`,
      subtitle: syncNote
    });
  }

  if (state.phase === 'finished') {
    openSequenceResultModal(state);
  } else {
    el.seqResultModal.hidden = true;
  }
}

function openSequenceResultModal(state) {
  const room = state.mode === 'online' ? appState.seqRoom : null;
  if (room?.isTournamentRoom && !room.isSealed) {
    el.seqResultModal.hidden = true;
    return;
  }
  el.surrenderModal.hidden = true;
  el.seqResultRematchBtn.hidden = Boolean(room && (!room.isHost || room.isTournamentRoom));
  el.seqResultRematchBtn.disabled = Boolean(room && room.players.filter((p) => p.connected).length < 2);
  el.seqResultCatalogBtn.textContent = room
    ? room.isTournamentRoom ? 'Kembali ke Turnamen' : room.isHost ? 'Kembali ke Lobi Room' : 'Keluar Room'
    : 'Kembali ke Lobi';
  if (state.mode === 'solo') {
    const p = state.players[0];
    el.seqResultTitle.textContent = state.endedBySurrender
      ? 'Anda Menyerah'
      : `Skor Akhir: ${p.score}`;
    el.seqResultSubtitle.textContent = state.endedBySurrender
      ? `Berhenti pada pola ${state.sequenceLength} langkah.`
      : `Berhasil menuntaskan ${p.cleared} ronde pola (${state.tileCount} ubin).`;

    const bestText = state.bestRecord
      ? `${state.bestRecord.score} poin (pola ${state.bestRecord.level})`
      : '-';

    el.seqResultSummary.innerHTML = `
      <div class="solo-score-hero${state.endedBySurrender ? ' is-surrendered' : ''}${state.isNewBest ? ' is-new-best' : ''}">
        <span class="solo-score-label">${state.isNewBest ? 'Rekor Pribadi Baru!' : 'Skor Anda'}</span>
        <strong class="solo-score-val">${p.score}</strong>
        <span class="solo-score-unit">poin</span>
      </div>
      <div class="solo-stat-grid">
        <div class="solo-stat"><span>Ronde Selesai</span><strong>${p.cleared}</strong></div>
        <div class="solo-stat"><span>Tempo</span><strong>${state.speedMode}</strong></div>
        <div class="solo-stat is-wide"><span>Rekor ${state.tileCount} Ubin</span><strong>${bestText}</strong></div>
      </div>
    `;
    setResultModeBadge('seq-result', 'Mode Solo', state.endedBySurrender);
  } else {
    const heading = describeWinnersHeading(state.players, state.winners, state.yourIndex ?? -1);
    el.seqResultTitle.textContent = heading.title;
    el.seqResultSubtitle.textContent = state.endedBySurrender
      ? 'Ronde berakhir karena lawan menyerah.'
      : `Mencapai pola sepanjang ${state.sequenceLength} langkah.`;

    const winnerSet = new Set(state.winners || []);
    const ranked = state.players
      .map((p, idx) => ({ ...p, originalIndex: idx }))
      .sort((a, b) => {
        if (Boolean(a.surrendered) !== Boolean(b.surrendered)) return a.surrendered ? 1 : -1;
        return b.score - a.score;
      });

    el.seqResultSummary.innerHTML = `<div class="podium-list">${buildPodiumHtml(ranked, winnerSet, (p) =>
      p.surrendered ? 'Gugur / Menyerah' : `${p.cleared} pola selesai`
    )}</div>`;
    setResultModeBadge('seq-result', room ? 'Online' : 'Main Bareng 1 Layar', false);
  }
  el.seqResultModal.hidden = false;
}

// =====================================================
// RESULT MODALS (MEJA MEMORI)
// =====================================================
function refreshResultControls(disabled = false) {
  syncCardControls(
    el.resultCardGrid,
    el.resultCardSlider,
    el.resultCardNumber,
    appState.rematchCardCount,
    disabled
  );
  syncPeekControls(
    el.resultPeekGrid,
    el.resultPeekSlider,
    el.resultPeekNumber,
    appState.rematchPeekSeconds,
    disabled
  );
  syncTurnControls(
    el.resultTurnGrid,
    el.resultTurnSlider,
    el.resultTurnNumber,
    appState.rematchTurnSeconds,
    disabled
  );
  el.resultGridHint.textContent = `${appState.rematchCardCount} kartu (${appState.rematchCardCount / 2} pasang)`;
  el.resultPeekHint.textContent = formatPeekLabel(appState.rematchPeekSeconds);
  el.resultTurnHint.textContent = formatTurnLabel(appState.rematchTurnSeconds);
  const pill = document.getElementById('result-drawer-pill');
  if (pill) {
    const peek = appState.rematchPeekSeconds;
    const turn = appState.rematchTurnSeconds;
    pill.textContent = `${appState.rematchCardCount} Kartu · Intip ${peek ? String(peek).replace('.', ',') + 'd' : 'Mati'} · Jawab ${turn ? turn + 'd' : 'Bebas'}`;
  }
}

function setResultModeBadge(prefix, label, surrendered = false) {
  const badge = document.getElementById(`${prefix}-mode-badge`);
  const banner = document.getElementById(`${prefix}-hero-banner`);
  if (badge) badge.textContent = label;
  if (banner) banner.classList.toggle('is-surrendered', Boolean(surrendered));
}

function buildPodiumHtml(ranked, winnerSet, subFn, scoreFn = null) {
  return ranked
    .map((p, rankIdx) => {
      const isWin = winnerSet.has(p.originalIndex);
      const pClass = ` is-p${p.originalIndex + 1}`;
      const stateClass = p.surrendered ? ' is-surrendered' : isWin ? ' is-champion' : '';
      const metric = typeof scoreFn === 'function' ? scoreFn(p) : { value: p.score, unit: 'poin' };
      return `
        <div class="podium-row${pClass}${stateClass}">
          <span class="podium-rank">${isWin && !p.surrendered ? '&#9733;' : rankIdx + 1}</span>
          <span class="podium-avatar">P${p.originalIndex + 1}</span>
          <span class="podium-name">
            <strong>${escapeHtml(p.name)}</strong>
            <small>${subFn(p)}</small>
          </span>
          <span class="podium-score">${metric.value}<small>${metric.unit}</small></span>
        </div>
      `;
    })
    .join('');
}

function buildMultiSummaryHtml(players, winnersList) {
  const winnerSet = new Set(winnersList || []);
  const ranked = players
    .map((p, idx) => ({ ...p, originalIndex: idx }))
    .sort((a, b) => {
      if (Boolean(a.surrendered) !== Boolean(b.surrendered)) {
        return a.surrendered ? 1 : -1;
      }
      return b.score - a.score || b.pairs - a.pairs;
    });

  return `<div class="podium-list">${buildPodiumHtml(ranked, winnerSet, (p) =>
    p.surrendered ? `Menyerah · ${p.pairs} pasang` : `${p.pairs} pasang · Seri maks ${p.maxStreak}x`
  )}</div>`;
}

function describeWinnersHeading(players, winners, selfIndex = -1) {
  if (!winners || winners.length === 0) {
    return { title: 'Ronde Selesai' };
  }
  if (winners.length === 1) {
    const idx = winners[0];
    const name = players[idx]?.name || `Pemain ${idx + 1}`;
    return { title: idx === selfIndex ? 'Anda Menang!' : `${name} Menang!` };
  }
  const names = winners.map((i) => players[i]?.name || `P${i + 1}`);
  return { title: `Seri: ${names.join(' & ')}` };
}

function openLocalResultModal(state) {
  appState.rematchCardCount = state.cardCount;
  appState.rematchPeekSeconds = state.peekSeconds;
  appState.rematchTurnSeconds = state.turnSeconds;
  refreshResultControls(false);

  el.resultCardConfig.hidden = false;
  el.resultCardConfig.open = false;
  el.resultOnlineNote.hidden = true;
  el.resultRematchBtn.disabled = false;
  el.resultRematchBtn.textContent = 'Main Lagi';
  setResultModeBadge('result', state.mode === 'solo' ? 'Mode Solo' : 'Main Bareng 1 Layar', state.endedBySurrender);

  if (state.mode === 'solo') {
    const p = state.players[0];
    if (state.endedBySurrender) {
      el.resultTitle.textContent = 'Anda Menyerah';
      el.resultSubtitle.textContent = `Menemukan ${p.pairs} dari ${state.cardCount / 2} pasangan. Seluruh kartu telah dibuka di meja.`;
    } else {
      el.resultTitle.textContent = state.isNewBest
        ? `Rekor Baru: ${p.score} Poin!`
        : `Skor Akhir: ${p.score}`;
      el.resultSubtitle.textContent = `Semua ${state.cardCount / 2} pasangan ditemukan dalam ${state.moves} langkah.`;
    }

    const bestText = state.bestRecord
      ? `${state.bestRecord.score} poin (${formatTime(state.bestRecord.elapsedSec)})`
      : '-';

    el.resultSummary.innerHTML = `
      <div class="solo-score-hero${state.endedBySurrender ? ' is-surrendered' : ''}${state.isNewBest ? ' is-new-best' : ''}">
        <span class="solo-score-label">${state.isNewBest ? 'Rekor Pribadi Baru!' : 'Skor Anda'}</span>
        <strong class="solo-score-val">${p.score}</strong>
        <span class="solo-score-unit">poin</span>
      </div>
      <div class="solo-stat-grid">
        <div class="solo-stat"><span>Waktu</span><strong>${formatTime(state.elapsedSec)}</strong></div>
        <div class="solo-stat"><span>Langkah</span><strong>${state.moves}</strong></div>
        <div class="solo-stat"><span>Seri Terbaik</span><strong>${p.maxStreak}x</strong></div>
        <div class="solo-stat"><span>Rekor ${state.cardCount} Kartu</span><strong>${bestText}</strong></div>
      </div>
    `;
  } else {
    const heading = describeWinnersHeading(state.players, state.winners, -1);
    el.resultTitle.textContent = heading.title;
    el.resultSubtitle.textContent = state.endedBySurrender
      ? `Ronde ${state.round} berakhir karena lawan menyerah. Seluruh sisa kartu telah dibuka.`
      : `Ronde ${state.round} selesai dalam ${state.moves} langkah.`;
    el.resultSummary.innerHTML = buildMultiSummaryHtml(state.players, state.winners);
  }

  el.surrenderModal.hidden = true;
  el.resultModal.hidden = false;
}

function openOnlineResultModal(room, isHost) {
  appState.rematchCardCount = room.cardCount;
  appState.rematchPeekSeconds = room.peekSeconds;
  appState.rematchTurnSeconds = room.turnSeconds;
  refreshResultControls(!isHost);

  const winners =
    Array.isArray(room.winners) && room.winners.length > 0
      ? room.winners
      : typeof room.winner === 'number'
        ? [room.winner]
        : [];
  const heading = describeWinnersHeading(room.players, winners, appState.playerIndex);
  el.resultTitle.textContent = heading.title;
  el.resultSubtitle.textContent = room.endedBySurrender
    ? `Ronde ${room.round} berakhir karena lawan menyerah. Seluruh sisa kartu telah dibuka.`
    : `Ronde ${room.round} selesai dalam ${room.moves} langkah.`;

  el.resultSummary.innerHTML = buildMultiSummaryHtml(room.players, winners);
  setResultModeBadge('result', 'Duel Online Room', room.endedBySurrender);
  el.resultCardConfig.open = false;

  const guests = room.players.slice(1);
  const readyGuests = guests.filter((g) => g.rematchReady).length;

  const isTrn = Boolean(room.isTournamentRoom);
  el.resultRematchBtn.hidden = isTrn;
  el.resultMenuBtn.textContent = isTrn ? 'Kembali ke Bagan' : isHost ? 'Kembali ke Lobi' : 'Keluar Room';
  el.resultOnlineNote.hidden = false;
  if (isTrn) {
    el.resultOnlineNote.textContent = 'Hasil pertandingan telah tercatat ke bagan turnamen.';
  } else if (isHost) {
    el.resultOnlineNote.textContent =
      readyGuests > 0
        ? `${readyGuests} dari ${guests.length} teman sudah siap bermain lagi.`
        : 'Atur jumlah kartu, intip, atau waktu jawab di atas, lalu mulai ronde baru tanpa refresh.';
    el.resultRematchBtn.textContent = 'Mulai Ronde Berikutnya';
    el.resultRematchBtn.disabled = false;
  } else {
    const me = room.players[appState.playerIndex];
    const ready = Boolean(me?.rematchReady);
    el.resultOnlineNote.textContent = ready
      ? 'Anda sudah menandai siap. Menunggu Host memulai ronde berikutnya.'
      : `Host memilih ${room.cardCount} kartu, intip ${formatPeekLabel(room.peekSeconds)}, jawab ${formatTurnLabel(room.turnSeconds)}.`;
    el.resultRematchBtn.textContent = ready ? 'Sudah Siap' : 'Siap Main Lagi';
    el.resultRematchBtn.disabled = ready;
  }

  el.surrenderModal.hidden = true;
  if (isTrn && !room.isSealed) {
    el.resultModal.hidden = true;
  } else {
    el.resultModal.hidden = false;
  }
}

async function copyText(text, btn, originalLabel) {
  try {
    await navigator.clipboard.writeText(text);
    sound.playCopy();
    triggerCopyMorph(btn, originalLabel, 1800);
  } catch {
    showAlert(`Salin manual: ${text}`, 'info');
  }
}

const inlineJoinWaiters = [];

function cancelAllInlineJoinWaits() {
  for (const w of inlineJoinWaiters) {
    w.stop(true);
  }
}

function createInlineJoinWaiter({ client, gameId, waitCardEl, detailEl, cancelBtnEl, onApproved }) {
  let pending = null;
  let timer = null;

  function sync() {
    if (!waitCardEl) return;
    if (!pending) {
      waitCardEl.hidden = true;
      return;
    }
    waitCardEl.hidden = false;
    if (detailEl) {
      detailEl.textContent = `Room ${pending.code} (Host ${pending.hostName || 'Host'}). Menunggu Host menekan ACC...`;
    }
  }

  function stop(cancelServer = false) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const prev = pending;
    pending = null;
    sync();
    if (cancelServer && prev) {
      client.cancelJoinRequest(prev).catch(() => {});
    }
  }

  function schedulePoll() {
    if (!pending) return;
    timer = setTimeout(async () => {
      if (!pending) return;
      const req = pending;
      try {
        const res = await client.getJoinRequestStatus(req);
        if (!pending || pending.requestId !== req.requestId) return;
        if (res.status === 'approved') {
          stop(false);
          onApproved?.();
          await client.applyApprovedJoin(res);
          return;
        }
        if (res.status === 'rejected' || res.status === 'expired') {
          stop(false);
          showAlert(res.message || 'Permintaan masuk ditolak oleh Host.');
          return;
        }
        schedulePoll();
      } catch (err) {
        if (!pending) return;
        if (err.statusCode === 404 || err.statusCode === 410) {
          stop(false);
          showAlert(err.message);
          return;
        }
        schedulePoll();
      }
    }, 1200);
  }

  cancelBtnEl?.addEventListener('click', () => stop(true));

  const api = {
    stop,
    async request(code, guestName) {
      stop(true);
      const res = await client.requestJoin({
        code,
        guestName,
        expectedGameId: gameId
      });
      pending = {
        code: res.code || code,
        requestId: res.requestId,
        requestToken: res.requestToken,
        hostName: res.hostName || 'Host'
      };
      sync();
      schedulePoll();
    }
  };
  inlineJoinWaiters.push(api);
  return api;
}

function shouldConvertJoinToRequest(err) {
  if (!err) return false;
  if (err.code === 'PRIVATE_ROOM_REQUIRES_APPROVAL' || err.code === 'ALREADY_STARTED') return true;
  if (err.statusCode === 403 && /Privat|persetujuan/i.test(err.message || '')) return true;
  if (err.statusCode === 409 && /berlangsung|sudah dimulai/i.test(err.message || '')) return true;
  return false;
}

const memInlineJoinWaiter = createInlineJoinWaiter({
  client: onlineClient,
  gameId: MEJA_MEMORI_GAME_ID,
  waitCardEl: el.memJoinWaitCard,
  detailEl: el.memJoinWaitDetail,
  cancelBtnEl: el.memJoinCancelBtn,
  onApproved: () => {
    appState.activeMode = 'online';
    appState.lastOnlineEventId = null;
  }
});

const seqInlineJoinWaiter = createInlineJoinWaiter({
  client: sequenceOnlineClient,
  gameId: URUT_KILAT_GAME_ID,
  waitCardEl: el.seqJoinWait,
  detailEl: el.seqJoinWaitDetail,
  cancelBtnEl: el.seqJoinCancel
});

const unoInlineJoinWaiter = createInlineJoinWaiter({
  client: unoOnlineClient,
  gameId: UNO_GAME_ID,
  waitCardEl: el.unoJoinWaitCard,
  detailEl: el.unoJoinWaitDetail,
  cancelBtnEl: el.unoJoinCancelBtn,
  onApproved: () => {
    appState.unoActiveMode = 'online';
    appState.unoLastEventId = 0;
  }
});

async function cleanupActiveSessions({ preserveProperty = false } = {}) {
  if (propertyModule && !preserveProperty) {
    propertyModule.client.leave();
    propertyModule.cleanup();
    propertyModule = null;
  }
  hideAlert();
  el.resultModal.hidden = true;
  el.seqResultModal.hidden = true;
  el.surrenderModal.hidden = true;
  stopOnlineCountdown();
  stopUnoCountdown();
  clearUnoAutoDraw();
  clearUnoBotEmoteTimer();
  closeUnoEmotePicker();
  resetUnoColorPickUI();
  voiceChat.reset({ notifyPeers: true });
  resetRoomChatState();
  tournamentModule?.clearActiveMatch?.();
  memServerBrowser.stop(true);
  unoServerBrowser.stop(true);
  seqServerBrowser.stop(true);
  cancelAllInlineJoinWaits?.();
  if (appState.activeMode === 'online' && onlineClient.code) {
    await onlineClient.leaveRoom();
    appState.room = null;
    appState.playerIndex = null;
    appState.lastOnlineEventId = null;
  }
  if (appState.unoActiveMode === 'online' && unoOnlineClient.code) {
    await unoOnlineClient.leaveRoom();
  }
  appState.seqRoom = null;
  if (sequenceOnlineClient.code) await sequenceOnlineClient.leaveRoom();
  unoLocalRunner.stop();
  clearAllLocalSnapshots();
  appState.unoLobbyOverride = false;
  appState.memLobbyOverride = false;
  appState.unoState = null;
  appState.unoLastEventId = 0;
  appState.unoActiveMode = 'solo';

  localEngine.destroy();
  sequenceGame.stop();
  await caturModule?.cleanup?.();
  await ludoModule?.cleanup?.();
  await snakesModule?.cleanup?.();
  await sambungKataModule?.cleanup?.();
  appState.lastLocalEventId = null;
  appState.activeMode = 'solo';

  if (window.location.search.includes('room=') || window.location.search.includes('game=')) {
    window.history.replaceState({ mejaView: appState.view }, '', window.location.pathname);
  }
}

async function returnToUnoSetup(options = {}) {
  await cleanupActiveSessions();
  setView('uno_setup', options);
}

async function returnToMemorySetup(options = {}) {
  await cleanupActiveSessions();
  setView('setup', options);
}

async function returnToHub(options = {}) {
  await cleanupActiveSessions();
  setView('hub', options);
}

async function returnToLanding(scrollHash = '', options = {}) {
  await cleanupActiveSessions();
  setView('landing', options);
  // Cleanup may briefly toggle a playing view; make the landing chrome
  // authoritative after the async transition completes.
  el.mainTopbar.hidden = false;
  // Native anchor navigation can run after the SPA transition and leave the
  // landing page partially scrolled. Always establish a deterministic origin.
  const isHome = !scrollHash || scrollHash === '#beranda-hero';
  if (isHome) {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: 'auto' }));
  }
  if (scrollHash) {
    const target = document.querySelector(scrollHash);
    if (target && !isHome) {
      requestAnimationFrame(() => target.scrollIntoView({ behavior: 'smooth' }));
    }
  }
}

function bindSliderGroup(gridEl, sliderEl, numberEl, dataAttr, normalizer, onCommit, onInputPreview) {
  gridEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    onCommit(normalizer(btn.dataset[dataAttr]));
  });

  sliderEl.addEventListener('input', () => {
    if (sliderEl.disabled) return;
    const val = normalizer(sliderEl.value);
    if (onInputPreview) onInputPreview(val);
    else onCommit(val);
  });

  sliderEl.addEventListener('change', () => {
    if (sliderEl.disabled) return;
    if (onInputPreview) onCommit(normalizer(sliderEl.value));
  });

  numberEl.addEventListener('change', () => {
    if (numberEl.disabled) return;
    onCommit(normalizer(numberEl.value));
  });
}

function setupLandingChoreography() {
  const onScroll = () => {
    el.mainTopbar.classList.toggle('is-scrolled', window.scrollY > 12);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  requestAnimationFrame(onScroll);

  const revealNodes = Array.from(document.querySelectorAll('[data-reveal]'));
  const reducedMotion = sound.isReducedMotionPreferred();
  if (reducedMotion || typeof IntersectionObserver !== 'function') {
    revealNodes.forEach((node) => node.classList.add('is-visible'));
    return;
  }

  document.documentElement.classList.add('js-reveal-ready');

  const markSettled = (node, delayMs) => {
    if (node._revealSettleTimer) {
      clearTimeout(node._revealSettleTimer);
      node._revealSettleTimer = null;
    }
    const settle = (e) => {
      if (e && e.target !== node) return;
      if (node.classList.contains('is-visible')) {
        node.classList.add('is-revealed');
      }
      if (node._revealSettleTimer) {
        clearTimeout(node._revealSettleTimer);
        node._revealSettleTimer = null;
      }
    };
    node.addEventListener('animationend', settle, { once: true });
    node._revealSettleTimer = setTimeout(settle, 460 + delayMs);
  };

  // Enter observer triggers boing-boing as element enters viewport
  const enterObserver = new IntersectionObserver(
    (entries) => {
      let batchIdx = 0;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const node = entry.target;
        if (!node.classList.contains('is-visible')) {
          const delayMs = Math.min(batchIdx * 35, 90);
          node.classList.remove('is-revealed');
          node.style.setProperty('--reveal-delay', `${delayMs}ms`);
          node.classList.add('is-visible');
          markSettled(node, delayMs);
          batchIdx += 1;
        }
      }
    },
    { threshold: 0.05, rootMargin: '0px 0px -18px 0px' }
  );

  // Reset observer only resets once element is >= 60px completely off-screen (hysteresis prevents edge blinking)
  const resetObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) continue;
        const node = entry.target;
        if (node._revealSettleTimer) {
          clearTimeout(node._revealSettleTimer);
          node._revealSettleTimer = null;
        }
        node.classList.remove('is-visible', 'is-revealed');
        node.style.removeProperty('--reveal-delay');
      }
    },
    { threshold: 0, rootMargin: '60px 0px 60px 0px' }
  );

  revealNodes.forEach((node) => {
    enterObserver.observe(node);
    resetObserver.observe(node);
  });
}

function setRulesTab(tab) {
  el.rulesModal.querySelectorAll('.rules-tab').forEach((btn) => {
    const active = btn.dataset.rulesTab === tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  el.rulesModal.querySelectorAll('[data-rules-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.rulesPanel !== tab;
  });
  const scroller = el.rulesModal.querySelector('.rules-body-scroll');
  if (scroller) scroller.scrollTop = 0;
  renderAllRuleVisuals(el.rulesModal);
}

function openRulesModal(requestedTab) {
  let tab = typeof requestedTab === 'string' ? requestedTab : '';
  if (!tab) {
    if (appState.view === 'uno_play' || appState.view === 'uno_setup' || appState.view === 'uno_lobby') {
      const variant = appState.unoState?.config?.variant || appState.unoVariant;
      tab = variant === 'no_mercy' ? 'uno-mercy' : 'uno-klasik';
    } else if (appState.view === 'seq_play' || appState.view === 'seq_setup' || appState.view === 'seq_lobby') {
      tab = 'urut';
    } else if (appState.view === 'catur_play' || appState.view === 'catur_setup' || appState.view === 'catur_lobby') {
      tab = 'catur';
    } else if (appState.view === 'ludo_play' || appState.view === 'ludo_setup' || appState.view === 'ludo_lobby') {
      tab = 'ludo';
    } else if (appState.view === 'snakes_play' || appState.view === 'snakes_setup' || appState.view === 'snakes_lobby') {
      tab = 'snakes';
    } else if (appState.view === 'sambung_play' || appState.view === 'sambung_setup' || appState.view === 'sambung_lobby') {
      tab = 'sambung-kata';
    } else {
      tab = 'memori';
    }
  }
  if (el.globalSfxVolume) {
    el.globalSfxVolume.value = String(Math.round((sound.sfxVolume ?? 1) * 100));
  }
  if (el.globalReducedMotion) {
    el.globalReducedMotion.checked = sound.isReducedMotionPreferred();
  }
  setRulesTab(tab);
  el.rulesModal.hidden = false;
  renderAllRuleVisuals(el.rulesModal);
  el.footerRulesBtn?.setAttribute('aria-expanded', 'true');
}

function setFeedbackTab(tab = 'send') {
  const isOwner = tab === 'owner';
  el.feedbackModal?.querySelectorAll('[data-feedback-tab]').forEach((btn) => {
    const active = btn.dataset.feedbackTab === (isOwner ? 'owner' : 'send');
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  if (el.feedbackSendPanel) el.feedbackSendPanel.hidden = isOwner;
  if (el.feedbackOwnerPanel) el.feedbackOwnerPanel.hidden = !isOwner;
}

function setFeedbackStatus(elTarget, message, isError = false) {
  if (!elTarget) return;
  if (!message) {
    elTarget.hidden = true;
    elTarget.textContent = '';
    elTarget.classList.remove('is-error');
    return;
  }
  elTarget.textContent = message;
  elTarget.classList.toggle('is-error', Boolean(isError));
  elTarget.hidden = false;
}

function setFeedbackDropdownInstanceOpen(wrap, open) {
  if (!wrap) return;
  const btn = wrap.querySelector('.feedback-dropdown-trigger');
  const menu = wrap.querySelector('.feedback-dropdown-menu');
  if (!btn || !menu) return;
  const next = Boolean(open);
  wrap.classList.toggle('is-open', next);
  btn.setAttribute('aria-expanded', String(next));
  menu.hidden = !next;
}

function closeAllFeedbackDropdowns(exceptWrap = null) {
  if (!el.feedbackModal) return;
  el.feedbackModal.querySelectorAll('.feedback-dropdown').forEach((wrap) => {
    if (wrap !== exceptWrap) {
      setFeedbackDropdownInstanceOpen(wrap, false);
    }
  });
}

function syncFeedbackDropdownSelection(wrap, value, { dispatchChange = false } = {}) {
  if (!wrap) return;
  const nativeSelect = wrap.querySelector('.feedback-select-native');
  const menu = wrap.querySelector('.feedback-dropdown-menu');
  const currentEl = wrap.querySelector('.feedback-dropdown-value');
  const triggerDot = wrap.querySelector('.feedback-dropdown-trigger .feedback-opt-dot');
  const opts = menu ? Array.from(menu.querySelectorAll('.feedback-dropdown-option')) : [];
  const chosen = opts.find((opt) => (opt.dataset.value ?? '') === String(value ?? '')) || opts[0];
  if (!chosen) return;

  const chosenVal = chosen.dataset.value ?? '';
  const prevVal = nativeSelect ? nativeSelect.value : chosenVal;
  if (nativeSelect) nativeSelect.value = chosenVal;

  opts.forEach((opt) => {
    const selected = opt === chosen;
    opt.classList.toggle('is-selected', selected);
    opt.setAttribute('aria-selected', String(selected));
  });

  if (currentEl) {
    currentEl.textContent = chosen.querySelector('strong')?.textContent || chosen.textContent.trim();
  }
  const optDot = chosen.querySelector('.feedback-opt-dot');
  if (triggerDot && optDot) {
    triggerDot.className = optDot.className;
  }
  if (dispatchChange && nativeSelect && prevVal !== chosenVal) {
    nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function setFeedbackDropdownOpen(open) {
  const wrap = document.getElementById('feedback-dropdown');
  if (!wrap) return;
  if (open) closeAllFeedbackDropdowns(wrap);
  setFeedbackDropdownInstanceOpen(wrap, open);
}

function selectFeedbackCategory(value) {
  const wrap = document.getElementById('feedback-dropdown');
  syncFeedbackDropdownSelection(wrap, String(value || 'saran'), { dispatchChange: false });
}

function formatLocalYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function applyFeedbackExportRangePreset(preset) {
  const now = new Date();
  if (el.fbExportTo) {
    el.fbExportTo.value = preset === 'all' ? '' : formatLocalYmd(now);
  }
  if (el.fbExportFrom) {
    if (preset === 'all') {
      el.fbExportFrom.value = '';
    } else {
      const days = preset === '90d' ? 90 : 30;
      const fromDt = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      el.fbExportFrom.value = formatLocalYmd(fromDt);
    }
  }
  document.querySelectorAll('[data-fb-range]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.fbRange === preset);
  });
}

function openFeedbackModal(tab = 'send') {
  if (!el.feedbackModal) return;
  setFeedbackTab(tab);
  closeAllFeedbackDropdowns();
  if (el.fbExportFrom && el.fbExportTo && !el.fbExportFrom.value && !el.fbExportTo.value) {
    applyFeedbackExportRangePreset('30d');
  }
  setFeedbackStatus(el.feedbackStatusMsg, '');
  setFeedbackStatus(el.feedbackOwnerStatus, '');
  el.feedbackModal.hidden = false;
}

function closeFeedbackModal() {
  if (!el.feedbackModal) return;
  closeAllFeedbackDropdowns();
  el.feedbackModal.hidden = true;
}

let lastOwnerFeedbackItems = [];
let lastOwnerFeedbackSummary = null;

const CATEGORY_LABELS = {
  saran: 'Saran Fitur',
  ui: 'Tampilan / UI',
  bug: 'Lapor Bug',
  lainnya: 'Lainnya'
};

const SOURCE_TYPE_LABELS = {
  winner_claim: 'Klaim Pemenang',
  participant_post_match: 'Masukan Cepat',
  participant_survey: 'Survei Akhir',
  problem_report: 'Laporan Masalah',
  general: 'Masukan Umum'
};

function sanitizeCsvCell(raw) {
  let str = String(raw ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function exportOwnerFeedbackCsv(items = [], rangeTag = '') {
  const headers = [
    'id',
    'createdAt',
    'category',
    'sourceType',
    'sourceLabel',
    'claimKind',
    'tournamentCode',
    'gameName',
    'matchId',
    'displayName',
    'rating',
    'topik',
    'jawabanUtama',
    'adaBug',
    'detailBug',
    'saranLain',
    'lowQuality',
    'rewardEligible',
    'dibaca',
    'techBrowser',
    'techViewport',
    'techAppVersion'
  ];
  const rows = [headers.join(',')];
  for (const item of items) {
    const dt = item.createdAt ? new Date(Number(item.createdAt)).toISOString() : '';
    const tech = item.konteksTeknis || {};
    const catKey = item.category || 'saran';
    const vals = [
      item.id || '',
      dt,
      CATEGORY_LABELS[catKey] || catKey,
      item.sourceType || 'general',
      item.sourceLabel || '',
      item.claimKind || '',
      item.tournamentCode || '',
      item.gameName || '',
      item.matchId || '',
      item.displayName || item.name || 'Anonim',
      Number.isInteger(item.rating) ? String(item.rating) : '',
      item.topik || '',
      item.jawabanUtama || item.message || '',
      typeof item.adaBug === 'boolean' ? (item.adaBug ? 'Ya' : 'Tidak') : '',
      item.detailBug || '',
      item.saranLain || '',
      item.lowQuality ? 'Ya' : 'Tidak',
      item.rewardEligible ? 'Ya' : 'Tidak',
      item.dibaca ? 'Sudah' : 'Belum',
      tech.browserFamily || '',
      tech.viewport || '',
      tech.appVersion || ''
    ];
    rows.push(vals.map(sanitizeCsvCell).join(','));
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const suffix = rangeTag || new Date().toISOString().slice(0, 10);
  a.download = `mejamain-masukan-${suffix}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function renderOwnerFeedbackSummary(summary) {
  if (!el.feedbackOwnerSummary) return;
  lastOwnerFeedbackSummary = summary || null;
  el.feedbackOwnerSummary.textContent = '';
  if (!summary) {
    el.feedbackOwnerSummary.hidden = true;
    return;
  }
  el.feedbackOwnerSummary.hidden = false;
  const grid = document.createElement('div');
  grid.className = 'feedback-summary-grid';

  const makeStat = (label, valueText, subText) => {
    const box = document.createElement('div');
    box.className = 'feedback-summary-stat';
    const lbl = document.createElement('span');
    lbl.className = 'feedback-summary-label';
    lbl.textContent = label;
    const val = document.createElement('strong');
    val.className = 'feedback-summary-val';
    val.textContent = valueText;
    const sub = document.createElement('small');
    sub.className = 'feedback-summary-sub';
    sub.textContent = subText;
    box.append(lbl, val, sub);
    return box;
  };

  const wAvg = summary.winnerAvgRating !== null && summary.winnerAvgRating !== undefined ? `${summary.winnerAvgRating} / 5` : '-';
  const oAvg = summary.otherAvgRating !== null && summary.otherAvgRating !== undefined ? `${summary.otherAvgRating} / 5` : '-';
  const readCount = Math.max(0, Number(summary.totalCount || 0) - Number(summary.unreadCount || 0));
  grid.append(
    makeStat('Rata-rata Pemenang', wAvg, `${summary.winnerCount || 0} rating pemenang`),
    makeStat('Rata-rata Peserta Lain', oAvg, `${summary.otherCount || 0} rating peserta`),
    makeStat(
      '30 Hari Aktif',
      String(summary.totalCount || 0),
      `${summary.unreadCount || 0} belum dibaca · ${readCount} sudah`
    )
  );

  const note = document.createElement('p');
  note.className = 'feedback-summary-note';
  note.textContent = 'Tampilan web menampilkan masukan 30 hari terakhir; saran lebih lama tetap tersimpan sebagai arsip.';
  el.feedbackOwnerSummary.append(grid, note);

  if (el.fbRetentionNote) {
    const archived = Number(summary.archivedCount || 0);
    el.fbRetentionNote.textContent =
      archived > 0
        ? `${archived} saran >30 hari disembunyikan dari web, siap diunduh di bawah.`
        : 'Pilih rentang tanggal (atau Semua) untuk unduh arsip CSV kapan saja.';
  }
}

function buildOwnerFilterParams({ includeArchived = false, from = '', to = '' } = {}) {
  const qs = new URLSearchParams();
  if (el.fbFilterCategory?.value) qs.set('category', el.fbFilterCategory.value);
  if (el.fbFilterSource?.value) qs.set('sourceType', el.fbFilterSource.value);
  if (el.fbFilterCode?.value?.trim()) qs.set('tournamentCode', el.fbFilterCode.value.trim().toUpperCase());
  if (el.fbFilterRating?.value) qs.set('rating', el.fbFilterRating.value);
  if (el.fbFilterBug?.value) qs.set('adaBug', el.fbFilterBug.value);
  if (el.fbFilterUnread?.checked) qs.set('unreadOnly', 'true');
  if (el.fbFilterLowq?.checked) qs.set('lowQualityOnly', 'true');
  if (includeArchived) qs.set('includeArchived', 'true');
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  return qs;
}

function renderOwnerFeedbackList(items = []) {
  if (!el.feedbackOwnerList) return;
  lastOwnerFeedbackItems = Array.isArray(items) ? items : [];
  el.feedbackOwnerList.textContent = '';
  if (lastOwnerFeedbackItems.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'modal-subtitle';
    empty.textContent = 'Belum ada masukan dalam 30 hari terakhir yang cocok dengan filter.';
    el.feedbackOwnerList.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const item of lastOwnerFeedbackItems) {
    const card = document.createElement('div');
    card.className = `feedback-owner-item${item.dibaca ? ' is-read' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'feedback-owner-meta';
    const senderWrap = document.createElement('div');
    senderWrap.className = 'feedback-owner-sender';

    const statusPill = document.createElement('span');
    statusPill.className = `feedback-status-pill ${item.dibaca ? 'is-read' : 'is-unread'}`;
    statusPill.textContent = item.dibaca ? '✓ Sudah Dibaca' : '● Belum Dibaca';

    const left = document.createElement('strong');
    const dt = new Date(Number(item.createdAt) || Date.now());
    const srcLabel = item.sourceLabel || SOURCE_TYPE_LABELS[item.sourceType] || item.sourceType || 'Masukan';
    const senderName = item.displayName || item.name || 'Anonim';
    left.textContent = `${srcLabel} · ${senderName} · ${dt.toLocaleString('id-ID')}`;
    senderWrap.append(statusPill, left);

    const actions = document.createElement('div');
    actions.className = 'feedback-owner-actions';

    const readBtn = document.createElement('button');
    readBtn.type = 'button';
    const syncReadBtnState = (isRead) => {
      card.classList.toggle('is-read', isRead);
      statusPill.className = `feedback-status-pill ${isRead ? 'is-read' : 'is-unread'}`;
      statusPill.textContent = isRead ? '✓ Sudah Dibaca' : '● Belum Dibaca';
      readBtn.className = `btn ${isRead ? 'btn-linen-outline' : 'btn-forest'} btn-compact trn-touch-min`;
      readBtn.textContent = isRead ? 'Tandai Belum Dibaca' : '✓ Tandai Dibaca';
    };
    syncReadBtnState(Boolean(item.dibaca));

    readBtn.addEventListener('click', async () => {
      const key = el.feedbackAdminKeyInput?.value?.trim() || '';
      if (!key) return;
      const nextRead = !item.dibaca;
      try {
        const res = await fetch('/api/feedback/admin/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Key': key },
          body: JSON.stringify({ id: item.id, dibaca: nextRead })
        });
        if (res.ok) {
          item.dibaca = nextRead;
          syncReadBtnState(nextRead);
          if (lastOwnerFeedbackSummary) {
            const delta = nextRead ? -1 : 1;
            lastOwnerFeedbackSummary.unreadCount = Math.max(
              0,
              Number(lastOwnerFeedbackSummary.unreadCount || 0) + delta
            );
            renderOwnerFeedbackSummary(lastOwnerFeedbackSummary);
          }
        }
      } catch {
        // Ignore transient failure
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger-quiet btn-compact trn-touch-min';
    delBtn.textContent = 'Hapus';
    delBtn.addEventListener('click', async () => {
      const key = el.feedbackAdminKeyInput?.value?.trim() || '';
      if (!key) return;
      try {
        const res = await fetch('/api/feedback/admin/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Key': key },
          body: JSON.stringify({ id: item.id })
        });
        if (res.ok) {
          card.remove();
          if (lastOwnerFeedbackSummary) {
            lastOwnerFeedbackSummary.totalCount = Math.max(0, Number(lastOwnerFeedbackSummary.totalCount || 0) - 1);
            if (!item.dibaca) {
              lastOwnerFeedbackSummary.unreadCount = Math.max(0, Number(lastOwnerFeedbackSummary.unreadCount || 0) - 1);
            }
            renderOwnerFeedbackSummary(lastOwnerFeedbackSummary);
          }
        }
      } catch {
        // Ignore transient failure
      }
    });

    actions.append(readBtn, delBtn);
    meta.append(senderWrap, actions);

    const badges = document.createElement('div');
    badges.className = 'feedback-owner-badges';
    const addBadge = (text, cls = '') => {
      const b = document.createElement('span');
      b.className = `feedback-owner-badge ${cls}`.trim();
      b.textContent = text;
      badges.appendChild(b);
    };
    const catKey = item.category || 'saran';
    addBadge(CATEGORY_LABELS[catKey] || 'Saran Fitur', `is-cat-${catKey}`);
    addBadge(SOURCE_TYPE_LABELS[item.sourceType] || 'Umum');
    if (item.claimKind === 'winner_original') addBadge('Juara Asli');
    if (item.claimKind === 'runner_up_transfer') addBadge('Pengalihan Juara 2');
    if (Number.isInteger(item.rating)) addBadge(`Rating: ${item.rating}/5`);
    if (item.topik) addBadge(item.topik);
    if (item.adaBug === true) addBadge('Ada Bug / Lag', 'is-bug');
    if (item.lowQuality) addBadge('lowQuality (Pendek/Berulang)', 'is-warn');
    if (item.matchId) addBadge(`Match: ${item.matchId}`);

    const body = document.createElement('p');
    body.className = 'feedback-owner-msg';
    body.textContent = item.jawabanUtama || item.message || '';

    card.append(meta, badges, body);

    if (item.detailBug) {
      const bugP = document.createElement('p');
      bugP.className = 'feedback-owner-submsg';
      bugP.textContent = `Detail bug: ${item.detailBug}`;
      card.appendChild(bugP);
    }
    if (item.saranLain) {
      const otherP = document.createElement('p');
      otherP.className = 'feedback-owner-submsg';
      otherP.textContent = `Saran lain: ${item.saranLain}`;
      card.appendChild(otherP);
    }
    if (item.konteksTeknis) {
      const tech = item.konteksTeknis;
      const techP = document.createElement('p');
      techP.className = 'feedback-owner-tech';
      techP.textContent = `Teknis: ${tech.browserFamily || '-'} | ${tech.viewport || '-'} | v${tech.appVersion || '-'} | ${tech.timestamp || '-'}`;
      card.appendChild(techP);
    }

    frag.appendChild(card);
  }
  el.feedbackOwnerList.appendChild(frag);
}

async function loadOwnerFeedback() {
  const key = el.feedbackAdminKeyInput?.value?.trim() || '';
  if (!key) {
    setFeedbackStatus(el.feedbackOwnerStatus, 'Masukkan kunci admin terlebih dahulu.', true);
    return;
  }
  if (el.feedbackAdminLoadBtn) el.feedbackAdminLoadBtn.disabled = true;
  setFeedbackStatus(el.feedbackOwnerStatus, '');
  try {
    const qs = buildOwnerFilterParams({ includeArchived: false });
    const queryStr = qs.toString();
    const res = await fetch(`/api/feedback/admin${queryStr ? `?${queryStr}` : ''}`, {
      headers: { 'X-Admin-Key': key }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedbackStatus(el.feedbackOwnerStatus, data.error || 'Gagal memuat masukan.', true);
      return;
    }
    if (el.feedbackOwnerFilters) el.feedbackOwnerFilters.hidden = false;
    renderOwnerFeedbackSummary(data.summary || null);
    setFeedbackStatus(el.feedbackOwnerStatus, `Berhasil memuat ${data.total || 0} masukan (30 hari terakhir).`);
    renderOwnerFeedbackList(data.items || []);
  } catch {
    setFeedbackStatus(el.feedbackOwnerStatus, 'Gagal terhubung ke server.', true);
  } finally {
    if (el.feedbackAdminLoadBtn) el.feedbackAdminLoadBtn.disabled = false;
  }
}

async function downloadOwnerFeedbackCsv() {
  const key = el.feedbackAdminKeyInput?.value?.trim() || '';
  if (!key) {
    setFeedbackStatus(el.feedbackOwnerStatus, 'Masukkan kunci admin terlebih dahulu.', true);
    return;
  }
  const from = el.fbExportFrom?.value || '';
  const to = el.fbExportTo?.value || '';
  if (from && to && from > to) {
    setFeedbackStatus(el.feedbackOwnerStatus, 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.', true);
    return;
  }
  if (el.feedbackExportCsvBtn) el.feedbackExportCsvBtn.disabled = true;
  try {
    const qs = buildOwnerFilterParams({ includeArchived: true, from, to });
    const res = await fetch(`/api/feedback/admin?${qs.toString()}`, {
      headers: { 'X-Admin-Key': key }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedbackStatus(el.feedbackOwnerStatus, data.error || 'Gagal mengunduh CSV masukan.', true);
      return;
    }
    const items = Array.isArray(data.items) ? data.items : [];
    const rangeTag = from || to ? `${from || 'awal'}_sd_${to || 'akhir'}` : 'semua';
    exportOwnerFeedbackCsv(items, rangeTag);
    const rangeDesc = from || to ? `${from || 'awal'} s/d ${to || 'sekarang'}` : 'semua waktu';
    setFeedbackStatus(el.feedbackOwnerStatus, `Berhasil mengunduh ${items.length} masukan CSV (${rangeDesc}).`);
  } catch {
    setFeedbackStatus(el.feedbackOwnerStatus, 'Gagal terhubung ke server saat mengunduh CSV.', true);
  } finally {
    if (el.feedbackExportCsvBtn) el.feedbackExportCsvBtn.disabled = false;
  }
}

function closeRulesModal() {
  el.rulesModal.hidden = true;
  el.footerRulesBtn?.setAttribute('aria-expanded', 'false');
}

function restartUnoSoloMatch() {
  if (appState.unoActiveMode === 'online') return;
  appState.unoLastEventId = 0;
  unoLocalRunner.restart();
}

function isOnlineHostExit(target) {
  if (target === 'uno_exit') {
    return (
      appState.unoActiveMode === 'online' &&
      Boolean(appState.unoState && appState.unoState.hostPlayerId === appState.unoState.viewerPlayerId)
    );
  }
  if (target === 'memory_exit') {
    return appState.activeMode === 'online' && Boolean(appState.room) && appState.playerIndex === 0;
  }
  if (target === 'catur_exit') return Boolean(caturModule?.isOnlineHost?.());
  if (target === 'ludo_exit') return Boolean(ludoModule?.isOnlineHost?.());
  if (target === 'snakes_exit') return Boolean(snakesModule?.isOnlineHost?.());
  if (target === 'sambung_exit') return Boolean(sambungKataModule?.isOnlineHost?.());
  return false;
}

function openSurrenderModal(target = 'memory') {
  appState.surrenderTarget = target;
  if (el.surrenderConfirmBtn) {
    el.surrenderConfirmBtn.textContent = 'Ya, Menyerah';
  }

  if (target === 'uno_restart') {
    if (appState.unoActiveMode === 'online') return;
    const state = appState.unoState;
    if (!state || state.status === 'GAME_OVER') {
      restartUnoSoloMatch();
      return;
    }
    el.surrenderTitle.textContent = 'Yakin mau main ulang?';
    el.surrenderDesc.textContent =
      'Permainan UNO yang sedang berjalan akan direset dan ronde baru dimulai dari awal.';
    if (el.surrenderConfirmBtn) {
      el.surrenderConfirmBtn.textContent = 'Ya, Main Ulang';
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'uno_exit') {
    const state = appState.unoState;
    const hostReturn = isOnlineHostExit('uno_exit');
    const isFinished = !state || state.status === 'GAME_OVER';
    if (isFinished) {
      if (hostReturn) {
        unoOnlineClient.returnToLobby().catch((err) => showAlert(err.message));
        return;
      }
      returnToUnoSetup();
      return;
    }
    if (hostReturn) {
      el.surrenderTitle.textContent = 'Kembali ke Lobi Room?';
      el.surrenderDesc.textContent =
        'Permainan yang sedang berjalan akan dihentikan dan semua pemain otomatis kembali ke lobi room (tanpa perlu membuat room baru).';
      if (el.surrenderConfirmBtn) {
        el.surrenderConfirmBtn.textContent = 'Ya, Kembali ke Lobi';
      }
      el.surrenderModal.hidden = false;
      return;
    }
    el.surrenderTitle.textContent = 'Yakin mau keluar ke Menu?';
    el.surrenderDesc.textContent =
      appState.unoActiveMode === 'online'
        ? 'Anda akan keluar dari room UNO saat ini, terhitung menyerah, dan nama Anda otomatis dihapus dari room.'
        : 'Permainan UNO yang sedang berjalan akan dihentikan dan Anda akan kembali ke menu.';
    if (el.surrenderConfirmBtn) {
      el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'memory_exit') {
    const hostReturn = isOnlineHostExit('memory_exit');
    const isFinished =
      appState.activeMode === 'online'
        ? !appState.room || (appState.room.status !== 'playing' && appState.room.status !== 'peeking')
        : !localEngine.getState() ||
          (localEngine.getState().status !== 'playing' && localEngine.getState().status !== 'peeking');
    if (isFinished) {
      if (hostReturn) {
        onlineClient.returnToLobby().catch((err) => showAlert(err.message));
        return;
      }
      returnToMemorySetup();
      return;
    }
    if (hostReturn) {
      el.surrenderTitle.textContent = 'Kembali ke Lobi Room?';
      el.surrenderDesc.textContent =
        'Permainan yang sedang berjalan akan dihentikan dan semua pemain otomatis kembali ke lobi room (tanpa perlu membuat room baru).';
      if (el.surrenderConfirmBtn) {
        el.surrenderConfirmBtn.textContent = 'Ya, Kembali ke Lobi';
      }
      el.surrenderModal.hidden = false;
      return;
    }
    el.surrenderTitle.textContent = 'Yakin mau keluar dari permainan?';
    el.surrenderDesc.textContent =
      appState.activeMode === 'online'
        ? 'Anda akan keluar dari room Meja Memori saat ini dan otomatis meninggalkan kursi.'
        : 'Permainan Meja Memori yang sedang berjalan akan dihentikan dan Anda kembali ke menu.';
    if (el.surrenderConfirmBtn) {
      el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'seq_exit') {
    if (appState.seqRoom) {
      el.surrenderTitle.textContent = 'Keluar dari Room Urut Kilat?';
      el.surrenderDesc.textContent = 'Anda akan meninggalkan kursi di room ini.';
      el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
      el.surrenderModal.hidden = false;
      return;
    }
    const seqState = sequenceGame.getState();
    if (!seqState || seqState.phase === 'idle' || seqState.phase === 'finished') {
      sequenceGame.stop();
      setView('seq_setup');
      return;
    }
    el.surrenderTitle.textContent = 'Keluar dari Urut Kilat?';
    el.surrenderDesc.textContent = 'Permainan Urut Kilat yang sedang berjalan akan dihentikan dan kembali ke menu.';
    if (el.surrenderConfirmBtn) {
      el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'catur') {
    if (!caturModule?.isGamePlaying()) return;
    el.surrenderTitle.textContent = 'Menyerah dari Catur Kayu?';
    el.surrenderDesc.textContent = 'Anda akan mengakui kekalahan dan partai Catur Kayu ini langsung berakhir.';
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'catur_exit') {
    const hostReturn = isOnlineHostExit('catur_exit');
    if (!caturModule?.isGamePlaying()) {
      if (hostReturn) {
        caturModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        return;
      }
      caturModule?.exitToMenu();
      return;
    }
    if (hostReturn) {
      el.surrenderTitle.textContent = 'Kembali ke Lobi Room?';
      el.surrenderDesc.textContent =
        'Permainan yang sedang berjalan akan dihentikan dan semua pemain otomatis kembali ke lobi room (tanpa perlu membuat room baru).';
      if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Kembali ke Lobi';
      el.surrenderModal.hidden = false;
      return;
    }
    el.surrenderTitle.textContent = 'Keluar dari Catur Kayu?';
    el.surrenderDesc.textContent = 'Partai Catur yang sedang berjalan akan dihentikan dan Anda kembali ke menu Catur.';
    if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'ludo_exit') {
    const hostReturn = isOnlineHostExit('ludo_exit');
    if (!ludoModule?.isGamePlaying()) {
      if (hostReturn) {
        ludoModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        return;
      }
      ludoModule?.exitToMenu();
      return;
    }
    if (hostReturn) {
      el.surrenderTitle.textContent = 'Kembali ke Lobi Room?';
      el.surrenderDesc.textContent =
        'Permainan yang sedang berjalan akan dihentikan dan semua pemain otomatis kembali ke lobi room (tanpa perlu membuat room baru).';
      if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Kembali ke Lobi';
      el.surrenderModal.hidden = false;
      return;
    }
    el.surrenderTitle.textContent = 'Keluar dari Ludo Kayu?';
    el.surrenderDesc.textContent = 'Permainan Ludo yang sedang berjalan akan ditinggalkan dan Anda kembali ke menu Ludo.';
    if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'snakes') {
    const info = snakesModule?.getSurrenderInfo?.();
    if (!info) return;
    if (info.mode === 'solo') {
      el.surrenderTitle.textContent = 'Menyerah dari Ular Tangga?';
      el.surrenderDesc.textContent = 'Anda akan mengakui kekalahan dan permainan Ular Tangga langsung berakhir.';
    } else if (info.mode === 'online') {
      el.surrenderTitle.textContent = 'Menyerah dari Ular Tangga?';
      el.surrenderDesc.textContent =
        info.activeCount <= 2
          ? 'Anda akan dinyatakan kalah dan pemain tersisa langsung menang.'
          : 'Anda akan gugur dari ronde ini dan pemain tersisa melanjutkan permainan.';
    } else {
      el.surrenderTitle.textContent = `${info.actorName} yakin ingin menyerah?`;
      el.surrenderDesc.textContent =
        info.activeCount <= 2
          ? `${info.actorName} akan dinyatakan kalah dan pemain tersisa langsung menang.`
          : `${info.actorName} akan keluar dari giliran permainan ini dan pemain tersisa melanjutkan permainan.`;
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'snakes_exit') {
    const hostReturn = isOnlineHostExit('snakes_exit');
    if (!snakesModule?.isGamePlaying()) {
      if (hostReturn) {
        snakesModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        return;
      }
      snakesModule?.exitToMenu();
      return;
    }
    if (hostReturn) {
      el.surrenderTitle.textContent = 'Kembali ke Lobi Room?';
      el.surrenderDesc.textContent =
        'Permainan yang sedang berjalan akan dihentikan dan semua pemain otomatis kembali ke lobi room (tanpa perlu membuat room baru).';
      if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Kembali ke Lobi';
      el.surrenderModal.hidden = false;
      return;
    }
    el.surrenderTitle.textContent = 'Keluar dari Ular Tangga?';
    el.surrenderDesc.textContent = 'Permainan Ular Tangga yang sedang berjalan akan ditinggalkan dan Anda kembali ke menu.';
    if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'sambung') {
    const info = sambungKataModule?.getSurrenderInfo?.();
    if (!info) return;
    if (info.mode === 'solo') {
      el.surrenderTitle.textContent = 'Menyerah dari Sambung Kata?';
      el.surrenderDesc.textContent = 'Anda akan mengakui kekalahan dan permainan Sambung Kata langsung berakhir.';
    } else if (info.mode === 'online') {
      el.surrenderTitle.textContent = 'Menyerah dari Sambung Kata?';
      el.surrenderDesc.textContent =
        info.activeCount <= 2
          ? 'Anda akan dinyatakan kalah dan pemain tersisa langsung menang.'
          : 'Anda akan gugur dari ronde ini dan pemain tersisa melanjutkan permainan.';
    } else {
      el.surrenderTitle.textContent = `${info.actorName} yakin ingin menyerah?`;
      el.surrenderDesc.textContent =
        info.activeCount <= 2
          ? `${info.actorName} akan dinyatakan kalah dan pemain tersisa langsung menang.`
          : `${info.actorName} akan gugur dan pemain tersisa melanjutkan permainan.`;
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'sambung_exit') {
    const hostReturn = isOnlineHostExit('sambung_exit');
    if (!sambungKataModule?.isGamePlaying()) {
      if (hostReturn) {
        sambungKataModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        return;
      }
      sambungKataModule?.exitToMenu();
      return;
    }
    if (hostReturn) {
      el.surrenderTitle.textContent = 'Kembali ke Lobi Room?';
      el.surrenderDesc.textContent =
        'Permainan yang sedang berjalan akan dihentikan dan semua pemain otomatis kembali ke lobi room (tanpa perlu membuat room baru).';
      if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Kembali ke Lobi';
      el.surrenderModal.hidden = false;
      return;
    }
    el.surrenderTitle.textContent = 'Keluar dari Sambung Kata?';
    el.surrenderDesc.textContent = 'Permainan Sambung Kata yang sedang berjalan akan ditinggalkan dan Anda kembali ke menu.';
    if (el.surrenderConfirmBtn) el.surrenderConfirmBtn.textContent = 'Ya, Keluar';
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'uno') {
    const state = appState.unoState;
    if (!state || state.status === 'ROUND_OVER' || state.status === 'GAME_OVER') return;
    el.surrenderTitle.textContent = 'Menyerah dari UNO?';
    el.surrenderDesc.textContent =
      appState.unoActiveMode === 'online'
        ? 'Kartu Anda akan dikocok kembali ke dek dan pemain tersisa melanjutkan permainan (atau menang bila tersisa 1 orang).'
        : 'Permainan UNO melawan Bot akan dihentikan pada ronde ini.';
    el.surrenderModal.hidden = false;
    return;
  }

  if (target === 'sequence') {
    if (appState.seqRoom) {
      el.surrenderTitle.textContent = 'Menyerah dari Urut Kilat?';
      el.surrenderDesc.textContent = 'Anda akan gugur dari ronde ini.';
      el.surrenderModal.hidden = false;
      return;
    }
    const state = sequenceGame.getState();
    if (state.phase === 'idle' || state.phase === 'finished') return;
    if (state.mode === 'solo') {
      el.surrenderTitle.textContent = 'Menyerah dari Urut Kilat?';
      el.surrenderDesc.textContent = 'Permainan akan langsung dihentikan tanpa menyimpan rekor baru.';
    } else {
      const actor = state.players[state.currentTurn];
      el.surrenderTitle.textContent = `${actor.name} (P${state.currentTurn + 1}) menyerah?`;
      el.surrenderDesc.textContent = `${actor.name} akan gugur dari ronde Urut Kilat ini.`;
    }
    el.surrenderModal.hidden = false;
    return;
  }

  if (appState.activeMode === 'online') {
    const room = appState.room;
    if (!room || (room.status !== 'playing' && room.status !== 'peeking')) return;
    const me = room.players[appState.playerIndex];
    if (!me || me.surrendered) return;
    const activeCount = room.players.filter((p) => !p.surrendered).length;
    el.surrenderTitle.textContent = 'Yakin ingin menyerah?';
    el.surrenderDesc.textContent =
      activeCount <= 2
        ? 'Jika Anda menyerah, lawan yang tersisa akan langsung dinyatakan menang dan seluruh sisa kartu dibuka.'
        : 'Anda akan keluar dari giliran ronde ini dan tidak bisa menang di ronde ini. Pemain lain tetap melanjutkan permainan.';
    el.surrenderModal.hidden = false;
    return;
  }

  const state = localEngine.getState();
  if (!state || (state.status !== 'playing' && state.status !== 'peeking')) return;

  if (state.mode === 'solo') {
    el.surrenderTitle.textContent = 'Menyerah dari permainan Solo?';
    el.surrenderDesc.textContent =
      'Seluruh sisa kartu akan dibuka agar Anda bisa melihat semua pasangan, dan ronde ini tidak dihitung sebagai rekor.';
  } else {
    const actor = state.players[state.currentTurn];
    const activeCount = state.players.filter((p) => !p.surrendered).length;
    el.surrenderTitle.textContent = `${actor.name} (P${state.currentTurn + 1}) menyerah?`;
    el.surrenderDesc.textContent =
      activeCount <= 2
        ? `${actor.name} akan dinyatakan kalah dan pemain tersisa langsung menang.`
        : `${actor.name} keluar dari giliran ronde ini, lalu permainan berlanjut untuk ${activeCount - 1} pemain tersisa.`;
  }
  el.surrenderModal.hidden = false;
}

function closeSurrenderModal() {
  el.surrenderModal.hidden = true;
}

function startSequenceFromSetup() {
  hideAlert();
  setView('seq_play');
  sequenceGame.start({
    mode: appState.seqMode,
    tileCount: appState.seqTileCount,
    speedMode: appState.seqSpeedMode,
    playerCount: appState.seqPlayerCount,
    playerNames: [
      el.seqP1Name.value,
      el.seqP2Name.value,
      el.seqP3Name.value,
      el.seqP4Name.value
    ]
  });
}

function init() {
  const initialHistoryView = window.history.state?.mejaView;
  initializeSharedUi();
  initLiquidGlassHoverGroups();
  initSetupModeTabBoing();
  initMicroMotion({ sound, appShell: el.appShell, topbar: el.mainTopbar });
  for (const sheetId of ['main-stylesheet', 'gfonts-stylesheet']) {
    const link = document.getElementById(sheetId);
    if (!link || link.media === 'all') continue;
    const activateSheet = () => {
      if (link.media === 'all') return;
      if (sheetId === 'main-stylesheet') {
        document.documentElement.classList.add('is-css-swapping');
        link.media = 'all';
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            document.documentElement.classList.remove('is-css-swapping');
          });
        });
      } else {
        link.media = 'all';
      }
    };
    if (link.sheet) {
      activateSheet();
    } else {
      link.addEventListener('load', activateSheet, { once: true });
    }
  }
  sound.initAutoBgm();
  updateSoundLabels();

  const syncReducedMotion = () => {
    const active = sound.isReducedMotionPreferred();
    const gameplayOff = sound.isGameplayMotionDisabled();
    document.body.classList.toggle('is-reduced-motion', active);
    board.setReducedMotion?.(gameplayOff);
    unoCanvas.setReducedMotion?.(gameplayOff);
    if (el.globalReducedMotion) el.globalReducedMotion.checked = active;
  };
  syncReducedMotion();
  if (el.globalSfxVolume) {
    el.globalSfxVolume.value = String(Math.round((sound.sfxVolume ?? 1) * 100));
    el.globalSfxVolume.addEventListener('input', () => {
      sound.setSfxVolume(Number(el.globalSfxVolume.value) / 100);
    });
  }
  el.globalReducedMotion?.addEventListener('change', () => {
    sound.setReducedMotion(Boolean(el.globalReducedMotion.checked));
    syncReducedMotion();
  });

  const closeSoundDropdown = () => {
    if (!el.soundSettings) return;
    if (el.soundSettings.open && el.soundSettings.classList.contains('is-navbar-dropdown')) {
      el.soundSettings.close();
    }
    el.soundSettings.classList.remove('is-navbar-dropdown');
    el.soundSettings.style.top = '';
    el.soundSettings.style.left = '';
    el.soundSettings.style.right = '';
    el.soundToggleBtn?.setAttribute('aria-expanded', 'false');
  };

  const positionSoundDropdown = () => {
    if (!el.soundSettings || !el.soundToggleBtn) return;
    const rect = el.soundToggleBtn.getBoundingClientRect();
    const top = Math.max(8, Math.round(rect.bottom + 8));
    const right = Math.max(12, Math.round(window.innerWidth - rect.right));
    el.soundSettings.style.top = `${top}px`;
    el.soundSettings.style.right = `${right}px`;
    el.soundSettings.style.left = 'auto';
  };

  const toggleNavbarSoundDropdown = (e) => {
    e?.stopPropagation?.();
    const joinMenu = document.getElementById('join-room-menu');
    if (joinMenu && !joinMenu.hidden) {
      joinMenu.hidden = true;
      el.headerJoinRoomBtn?.setAttribute('aria-expanded', 'false');
    }
    if (el.soundSettings.open && el.soundSettings.classList.contains('is-navbar-dropdown')) {
      closeSoundDropdown();
      return;
    }
    if (el.soundSettings.open) {
      el.soundSettings.close();
    }
    updateSoundLabels();
    syncRoomVoiceUI();
    el.soundMicError.hidden = true;
    el.soundSettings.classList.add('is-navbar-dropdown');
    positionSoundDropdown();
    el.soundSettings.show();
    el.soundToggleBtn?.setAttribute('aria-expanded', 'true');
  };

  const toggleSound = () => {
    if (el.soundSettings.open && el.soundSettings.classList.contains('is-navbar-dropdown')) {
      closeSoundDropdown();
    } else {
      el.soundSettings.classList.remove('is-navbar-dropdown');
      el.soundSettings.style.top = '';
      el.soundSettings.style.left = '';
      el.soundSettings.style.right = '';
    }
    updateSoundLabels();
    syncRoomVoiceUI();
    el.soundMicError.hidden = true;
    if (!el.soundSettings.open) el.soundSettings.showModal();
  };

  el.soundSettings?.addEventListener('close', () => {
    el.soundSettings.classList.remove('is-navbar-dropdown');
    el.soundSettings.style.top = '';
    el.soundSettings.style.left = '';
    el.soundSettings.style.right = '';
    el.soundToggleBtn?.setAttribute('aria-expanded', 'false');
  });

  document.addEventListener('click', (e) => {
    if (!el.soundSettings?.open || !el.soundSettings.classList.contains('is-navbar-dropdown')) return;
    if (!e.target.closest('#sound-settings, #sound-toggle-btn')) {
      closeSoundDropdown();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.soundSettings?.open && el.soundSettings.classList.contains('is-navbar-dropdown')) {
      closeSoundDropdown();
      el.soundToggleBtn?.focus();
    }
  });

  window.addEventListener('resize', () => {
    if (el.soundSettings?.open && el.soundSettings.classList.contains('is-navbar-dropdown')) {
      positionSoundDropdown();
    }
  });

  window.addEventListener(
    'scroll',
    () => {
      if (el.soundSettings?.open && el.soundSettings.classList.contains('is-navbar-dropdown')) {
        positionSoundDropdown();
      }
    },
    { passive: true }
  );
  document.getElementById('room-chat-sound-btn').addEventListener('click', toggleSound);
  el.roomChatVoiceBtn.addEventListener('click', () => voiceChat.toggleMic());
  el.roomChatSpeakerBtn.addEventListener('click', () => {
    voiceChat.setPeerAudioEnabled(!voiceChat.getState().peerAudioEnabled);
  });
  el.soundMic.addEventListener('change', () => {
    el.soundMicError.hidden = true;
    el.soundMicError.textContent = '';
    voiceChat.toggleMic();
    syncRoomVoiceUI();
  });
  el.soundPeers.addEventListener('change', () => voiceChat.setPeerAudioEnabled(el.soundPeers.checked));
  el.soundMusic.addEventListener('change', () => sound.setMusicMuted(!el.soundMusic.checked));
  el.soundEffects.addEventListener('change', () => sound.setMuted(!el.soundEffects.checked));

  const sharedBoardCtx = {
    sound,
    setView: (viewName, options = {}) => {
      if (viewName === 'hub' && !options.fromPopState) {
        goBackOrTo('hub', () => setView('hub', options));
        return;
      }
      setView(viewName, options);
    },
    navigateWithTransition,
    showAlert,
    sanitizeName: (raw, fallback) => sanitizeInputText(raw, PLAYER_NAME_MAX) || fallback,
    syncRoomChatUI: () => {
      const pairs = [
        { mod: caturModule, id: CATUR_GAME_ID, prefix: 'catur_' },
        { mod: ludoModule, id: LUDO_GAME_ID, prefix: 'ludo_' },
        { mod: snakesModule, id: SNAKES_GAME_ID, prefix: 'snakes_' },
        { mod: sambungKataModule, id: SAMBUNG_KATA_GAME_ID, prefix: 'sambung_' }
      ];
      const active = pairs.find((p) => {
        const rm = p.mod?.getOnlineRoom();
        return rm?.code && (appState.view.startsWith(p.prefix) || p.mod?.onlineClient?.code === rm.code);
      });
      if (active) {
        syncRoomChatFromRoom(active.mod.getOnlineRoom(), active.id);
        return;
      }
      if ((appState.view === 'property' || appState.view === 'property_play') && propertyModule?.client?.room?.code) {
        syncRoomChatFromRoom(propertyModule.client.room, 'meja-properti');
        return;
      }
      syncRoomChatUI();
    },
    openRulesModal,
    openSurrenderModal,
    toggleRoomChat: () => setRoomChatOpen(!roomChatState.open, { focusInput: !isMobileTouchViewport() }),
    toggleSound,
    onLocalGameStart: () => clearAllLocalSnapshots(),
    onIncomingRoomChat: (gameName, code, msg) => {
      const gameIdMap = {
        'Catur Kayu': CATUR_GAME_ID,
        'Ludo Kayu': LUDO_GAME_ID,
        'Ular Tangga Klasik': SNAKES_GAME_ID,
        'Sambung Kata': SAMBUNG_KATA_GAME_ID,
        'Meja Properti': 'meja-properti'
      };
      handleIncomingRoomChat(msg, gameIdMap[gameName] || gameName, code);
    },
    onIncomingRoomVoice: (payload) => {
      voiceChat.handleSignal(payload);
    },
    onIncomingRoomEmote: handleIncomingRoomEmote
  };
  boardCtxRef = sharedBoardCtx;

  refreshSetupDisplays();
  refreshSeqSetupDisplays();
  refreshUnoSetupDisplays();
  switchSetupMode('solo');
  switchUnoSetupMode('solo');
  applyHubFilter('all');

  // Landing, Hub & Global Navigation
  el.brandHomeBtn.addEventListener('click', () => returnToLanding());
  el.hubBackHomeBtn.addEventListener('click', () => {
    const prev = getPreviousTrailEntry();
    if (prev?.view === 'tournament' || prev?.view === 'landing') {
      navigateBack({ fallbackAction: () => returnToLanding() });
      return;
    }
    returnToLanding();
  });

  el.siteNav.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    e.preventDefault();
    el.siteNav.querySelectorAll('.nav-link').forEach((n) => n.classList.toggle('is-active', n === link));
    if (appState.view !== 'landing') {
      returnToLanding(link.getAttribute('href'));
    } else if (link.getAttribute('href') === '#beranda-hero') {
      returnToLanding('#beranda-hero');
    } else {
      document.querySelector(link.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  const openGameHub = async () => {
    await cleanupActiveSessions();
    applyHubFilter('all');
    setView('hub');
  };
  el.navQuickMemoryBtn.addEventListener('click', openGameHub);
  el.heroOpenMemoryBtn.addEventListener('click', openGameHub);

  const fetchTournamentMatchTicket = async (tournamentCode, matchId, playerToken) => {
    const res = await fetch(
      `/api/tournaments/${encodeURIComponent(tournamentCode)}/matches/${encodeURIComponent(matchId)}/ticket`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Player-Token': playerToken || ''
        },
        body: JSON.stringify({})
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error || 'Gagal mendapatkan tiket masuk meja turnamen.');
      err.code = data?.code || 'HTTP_ERROR';
      throw err;
    }
    return data;
  };

  const resolveTournamentClient = async (gameId) => {
    if (gameId === 'urut-kilat') return sequenceOnlineClient;
    if (gameId === MEJA_MEMORI_GAME_ID) {
      appState.activeMode = 'online';
      appState.lastOnlineEventId = null;
      return onlineClient;
    }
    if (gameId === UNO_GAME_ID) {
      appState.unoActiveMode = 'online';
      appState.unoLastEventId = 0;
      return unoOnlineClient;
    }
    if (gameId === CATUR_GAME_ID) {
      const mod = await ensureCaturModule();
      if (!mod?.onlineClient) throw new Error('Modul Catur belum siap.');
      return mod.onlineClient;
    }
    if (gameId === LUDO_GAME_ID) {
      const mod = await ensureLudoModule();
      if (!mod?.onlineClient) throw new Error('Modul Ludo belum siap.');
      return mod.onlineClient;
    }
    if (gameId === SNAKES_GAME_ID) {
      const mod = await ensureSnakesModule();
      if (!mod?.onlineClient) throw new Error('Modul Ular Tangga belum siap.');
      return mod.onlineClient;
    }
    if (gameId === SAMBUNG_KATA_GAME_ID) {
      const mod = await ensureSambungKataModule();
      if (!mod?.onlineClient) throw new Error('Modul Sambung Kata belum siap.');
      return mod.onlineClient;
    }
    throw new Error('Game turnamen tidak dikenali.');
  };

  globalServerBrowser = mountServerBrowser({
    root: document.getElementById('view-servers'),
    isPropertyReady: () => propertyReady,
    onBack: () => returnToHub(),
    onError: message => showAlert(message),
    joinRoom: async (room, name) => {
      if (cancelGlobalJoin) throw new Error('Batalkan permintaan sebelumnya dahulu.');
      await cleanupActiveSessions();
      if (room.gameId === 'meja-properti') {
        await openPropertyTable();
        if (propertyModule?.client) await propertyModule.client.join(room.code, name, true);
        return;
      }
      const client = await resolveTournamentClient(room.gameId);
      const args = { code: room.code, guestName: name, expectedGameId: room.gameId, viaDirectory: true };
      if (room.visibility !== 'private' && room.status === 'lobby') {
        try { await client.joinRoom(args); return; }
        catch (error) { if (!shouldConvertJoinToRequest(error)) throw error; }
      }
      const request = await client.requestJoin(args);
      const panel = document.getElementById('global-server-wait');
      panel.hidden = false;
      panel.querySelector('span').textContent = `Room ${room.code}: menunggu persetujuan host…`;
      let cancelled = false;
      cancelGlobalJoin = () => {
        cancelled = true; panel.hidden = true;
        client.cancelJoinRequest(request).catch(() => {});
        cancelGlobalJoin = null;
      };
      try {
        while (!cancelled) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          if (cancelled) return;
          const result = client.checkJoinRequest
            ? await client.checkJoinRequest(request)
            : await client.getJoinRequestStatus(request);
          if (cancelled) return;
          if (result.status === 'approved') {
            cancelGlobalJoin = null; panel.hidden = true;
            if (client.applyApprovedJoin) await client.applyApprovedJoin(result);
            return;
          }
          if (result.status !== 'pending') throw new Error(result.message || 'Permintaan ditolak atau kedaluwarsa.');
        }
      } finally {
        if (cancelGlobalJoin) cancelGlobalJoin();
        panel.hidden = true;
      }
    }
  });
  document.getElementById('global-server-cancel').addEventListener('click', () => cancelGlobalJoin?.());
  document.querySelectorAll('[data-open-servers]').forEach(button => button.addEventListener('click', async () => {
    closeMobileNavDrawer({ restoreFocus: false });
    closeJoinMenu();
    if (hasActiveUnfinishedGame() && !window.confirm('Keluar dari permainan untuk mencari server lain?')) return;
    await cleanupActiveSessions();
    setView('servers');
  }));

  const launchTournamentMatchRoom = async ({
    gameId,
    tournamentCode,
    matchId,
    roomCode,
    playerToken = '',
    isSpectator = false,
    playerName,
    maxPlayers,
    isCreate
  }) => {
    await cleanupActiveSessions();
    const client = await resolveTournamentClient(gameId);

    if (tournamentCode && matchId && typeof client.joinTournamentRoom === 'function') {
      const transport = await detectBackendTransport();
      if (isSpectator || !playerToken) {
        if (!roomCode) throw new Error('Meja pertandingan belum tersedia untuk ditonton.');
        if (transport !== 'ws') throw new Error('Tonton pertandingan tersedia di server WebSocket.');
        return client.spectateTournamentRoom({ code: roomCode });
      }
      const firstTicket = await fetchTournamentMatchTicket(tournamentCode, matchId, playerToken);
      const targetCode = firstTicket.roomCode || roomCode;
      if (transport !== 'ws') {
        const response = await fetch(`/api/tournament-rooms/${encodeURIComponent(targetCode)}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket: firstTicket.ticket })
        });
        const seat = await response.json();
        if (!response.ok) throw new Error(seat.error || 'Gagal masuk ke meja turnamen.');
        return client.joinRoom({ ...seat, expectedGameId: gameId });
      }
      try {
        return await client.joinTournamentRoom({
          code: targetCode,
          ticket: firstTicket.ticket,
          takeOver: false
        });
      } catch (err) {
        if (err?.code === 'SESSION_ACTIVE_ELSEWHERE' && window.confirm(err.message)) {
          const retryTicket = await fetchTournamentMatchTicket(tournamentCode, matchId, playerToken);
          return client.joinTournamentRoom({
            code: retryTicket.roomCode || targetCode,
            ticket: retryTicket.ticket,
            takeOver: true
          });
        }
        throw err;
      }
    }

    const cleanName = sanitizeInputText(playerName || 'Pemain', 24) || 'Pemain';
    if (isCreate && gameId === MEJA_MEMORI_GAME_ID) {
      return client.createRoom({
        hostName: cleanName,
        cardCount: appState.selectedCardCount || DEFAULT_CARD_COUNT,
        peekSeconds: appState.selectedPeekSeconds ?? DEFAULT_PEEK_SECONDS,
        turnSeconds: appState.selectedTurnSeconds ?? DEFAULT_TURN_SECONDS,
        maxPlayers: normalizeMaxPlayers(maxPlayers || 2),
        skillsEnabled: Boolean(appState.skillsEnabled),
        visibility: 'public'
      });
    }
    return client.joinRoom({ code: roomCode, guestName: cleanName, expectedGameId: gameId });
  };

  tournamentBridgeRef = {
    setView,
    navigateWithTransition,
    showAlert,
    launchTournamentMatchRoom,
    launchMatchRoom: launchTournamentMatchRoom,
    playClickSound: () => sound.playWoodClick?.(),
    navigateBack,
    pushSubHistory,
    replaceSubHistory,
    getPreviousViewLabel
  };

  const openTournamentArena = async () => {
    await cleanupActiveSessions();
    const mod = await ensureTournamentModule();
    mod?.openHome();
  };
  el.navTournamentBtn?.addEventListener('click', openTournamentArena);

  el.hubFilterBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    applyHubFilter(btn.dataset.filter);
  });

  if (el.hubCarouselPrevBtn) {
    el.hubCarouselPrevBtn.addEventListener('click', () => scrollHubCarouselBy(-1));
  }
  if (el.hubCarouselNextBtn) {
    el.hubCarouselNextBtn.addEventListener('click', () => scrollHubCarouselBy(1));
  }
  if (el.hubGamesGrid) {
    let hubScrollRaf = 0;
    el.hubGamesGrid.addEventListener('scroll', () => {
      if (hubScrollRaf) return;
      hubScrollRaf = requestAnimationFrame(() => {
        hubScrollRaf = 0;
        syncHubCarouselControls();
      });
    }, { passive: true });
    el.hubGamesGrid.addEventListener(
      'wheel',
      (e) => {
        if (el.hubGamesGrid.scrollWidth <= el.hubGamesGrid.clientWidth + 4) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          el.hubGamesGrid.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false }
    );

    let dragStartX = 0;
    let dragStartScroll = 0;
    let isPointerDragging = false;
    let suppressNextClick = false;
    el.hubGamesGrid.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button, a, input')) return;
      if (el.hubGamesGrid.scrollWidth <= el.hubGamesGrid.clientWidth + 4) return;
      isPointerDragging = true;
      suppressNextClick = false;
      dragStartX = e.clientX;
      dragStartScroll = el.hubGamesGrid.scrollLeft;
    });
    window.addEventListener('mousemove', (e) => {
      if (!isPointerDragging) return;
      const dx = e.clientX - dragStartX;
      if (Math.abs(dx) > 6) {
        suppressNextClick = true;
        el.hubGamesGrid.scrollLeft = dragStartScroll - dx;
      }
    });
    window.addEventListener('mouseup', () => {
      isPointerDragging = false;
    });
    el.hubGamesGrid.addEventListener(
      'click',
      (e) => {
        if (suppressNextClick) {
          suppressNextClick = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
    window.addEventListener('resize', syncHubCarouselControls);
  }

  const openMemoryLobbySolo = async () => {
    await cleanupActiveSessions();
    navigateWithTransition('Menyiapkan Lobi Meja Memori...', () => {
      switchSetupMode('solo');
      setView('setup');
    });
  };
  el.catalogPlayMemoryBtn.addEventListener('click', openMemoryLobbySolo);
  el.hubPlayMemoryBtn.addEventListener('click', openMemoryLobbySolo);

  const openMemoryCreateRoom = async () => {
    await cleanupActiveSessions();
    navigateWithTransition('Menyiapkan Pembuatan Room...', () => {
      switchSetupMode('online_create');
      setView('setup');
      requestAnimationFrame(() => el.inputHostName.focus());
    });
  };
  el.hubCreateMemoryBtn.addEventListener('click', openMemoryCreateRoom);

  const openMemoryJoinRoom = async () => {
    await cleanupActiveSessions();
    navigateWithTransition('Membuka Halaman Masuk Room...', () => {
      switchSetupMode('online_join');
      setView('setup');
      requestAnimationFrame(() => el.inputRoomCode.focus());
    });
  };
  el.headerJoinRoomBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeSoundDropdown();
    const menu = document.getElementById('join-room-menu');
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    el.headerJoinRoomBtn.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) {
      requestAnimationFrame(() => document.getElementById('join-menu-memory-btn')?.focus());
    }
  });
  const closeJoinMenu = () => {
    const menu = document.getElementById('join-room-menu');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    el.headerJoinRoomBtn.setAttribute('aria-expanded', 'false');
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#join-room-dropdown')) closeJoinMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeJoinMenu();
  });
  document.getElementById('join-menu-memory-btn').addEventListener('click', () => {
    closeJoinMenu();
    openMemoryJoinRoom();
  });
  const openUnoLobby = async (mode = 'solo') => {
    await cleanupActiveSessions();
    navigateWithTransition('Menyiapkan Meja UNO Klasik...', () => {
      switchUnoSetupMode(mode);
      refreshUnoSetupDisplays();
      setView('uno_setup');
      if (mode === 'online_create') requestAnimationFrame(() => el.unoInputHostName.focus());
      else if (mode === 'online_join') requestAnimationFrame(() => el.unoInputRoomCode.focus());
    });
  };
  document.getElementById('join-menu-uno-btn').addEventListener('click', () => {
    closeJoinMenu();
    openUnoLobby('online_join');
  });
  const openCaturLobby = async (mode = 'solo') => {
    await cleanupActiveSessions();
    const mod = await ensureCaturModule();
    navigateWithTransition('Menyiapkan Papan Catur Kayu...', () => {
      mod?.openSetup(mode);
    });
  };
  const openLudoLobby = async (mode = 'solo') => {
    await cleanupActiveSessions();
    const mod = await ensureLudoModule();
    navigateWithTransition('Menyiapkan Meja Ludo Kayu...', () => {
      mod?.openSetup(mode);
    });
  };
  const openSnakesLobby = async (mode = 'solo') => {
    await cleanupActiveSessions();
    const mod = await ensureSnakesModule();
    navigateWithTransition('Menyiapkan Papan Ular Tangga...', () => {
      mod?.openSetup(mode);
    });
  };
  const openSambungKataLobby = async (mode = 'solo') => {
    await cleanupActiveSessions();
    const mod = await ensureSambungKataModule();
    navigateWithTransition('Menyiapkan Meja Sambung Kata...', () => {
      mod?.openSetup(mode);
    });
  };
  document.getElementById('join-menu-catur-btn')?.addEventListener('click', () => {
    closeJoinMenu();
    openCaturLobby('online_join');
  });
  document.getElementById('join-menu-ludo-btn')?.addEventListener('click', () => {
    closeJoinMenu();
    openLudoLobby('online_join');
  });
  document.getElementById('join-menu-snakes-btn')?.addEventListener('click', () => {
    closeJoinMenu();
    openSnakesLobby('online_join');
  });
  document.getElementById('join-menu-sambung-btn')?.addEventListener('click', () => {
    closeJoinMenu();
    openSambungKataLobby('online_join');
  });

  el.catalogPlayCaturBtn?.addEventListener('click', () => openCaturLobby('solo'));
  el.catalogJoinCaturBtn?.addEventListener('click', () => openCaturLobby('online_join'));
  el.hubPlayCaturBtn?.addEventListener('click', () => openCaturLobby('solo'));
  el.hubCreateCaturBtn?.addEventListener('click', () => openCaturLobby('online_create'));
  el.hubJoinCaturBtn?.addEventListener('click', () => openCaturLobby('online_join'));

  el.catalogPlayLudoBtn?.addEventListener('click', () => openLudoLobby('solo'));
  el.catalogJoinLudoBtn?.addEventListener('click', () => openLudoLobby('online_join'));
  el.hubPlayLudoBtn?.addEventListener('click', () => openLudoLobby('solo'));
  el.hubCreateLudoBtn?.addEventListener('click', () => openLudoLobby('online_create'));
  el.hubJoinLudoBtn?.addEventListener('click', () => openLudoLobby('online_join'));

  el.catalogPlaySnakesBtn?.addEventListener('click', () => openSnakesLobby('solo'));
  el.catalogJoinSnakesBtn?.addEventListener('click', () => openSnakesLobby('online_join'));
  el.hubPlaySnakesBtn?.addEventListener('click', () => openSnakesLobby('solo'));
  el.hubCreateSnakesBtn?.addEventListener('click', () => openSnakesLobby('online_create'));
  el.hubJoinSnakesBtn?.addEventListener('click', () => openSnakesLobby('online_join'));

  el.catalogPlaySambungBtn?.addEventListener('click', () => openSambungKataLobby('solo'));
  el.catalogJoinSambungBtn?.addEventListener('click', () => openSambungKataLobby('online_join'));
  el.hubPlaySambungBtn?.addEventListener('click', () => openSambungKataLobby('solo'));
  el.hubCreateSambungBtn?.addEventListener('click', () => openSambungKataLobby('online_create'));
  el.hubJoinSambungBtn?.addEventListener('click', () => openSambungKataLobby('online_join'));
  el.catalogPlayUnoBtn.addEventListener('click', () => {
    appState.unoVariant = 'classic';
    openUnoLobby('solo');
  });
  el.catalogJoinUnoBtn.addEventListener('click', () => {
    appState.unoVariant = 'classic';
    openUnoLobby('online_join');
  });
  el.hubPlayUnoBtn.addEventListener('click', () => openUnoLobby('solo'));
  el.hubCreateUnoBtn.addEventListener('click', () => openUnoLobby('online_create'));
  el.hubJoinUnoBtn.addEventListener('click', () => openUnoLobby('online_join'));
  el.unoBackHubBtn.addEventListener('click', () => goBackOrTo('hub', () => returnToHub()));

  el.catalogJoinRoomBtn.addEventListener('click', openMemoryJoinRoom);
  el.hubJoinMemoryBtn.addEventListener('click', openMemoryJoinRoom);

  el.switchToJoinRoomBtn.addEventListener('click', () => {
    hideAlert();
    switchSetupMode('online_join');
    requestAnimationFrame(() => el.inputRoomCode.focus());
  });

  el.switchToCreateRoomBtn.addEventListener('click', () => {
    hideAlert();
    switchSetupMode('online_create');
    requestAnimationFrame(() => el.inputHostName.focus());
  });

  const openSequenceDesk = async () => {
    await cleanupActiveSessions();
    navigateWithTransition('Menyiapkan Lobi Urut Kilat...', () => {
      setView('seq_setup');
    });
  };
  el.catalogPlaySequenceBtn?.addEventListener('click', openSequenceDesk);
  el.hubPlaySequenceBtn?.addEventListener('click', openSequenceDesk);

  // Quick Launcher, Horizontal Carousel & Two-Track Landing Flows
  el.catalogOpenHubBtn?.addEventListener('click', openGameHub);
  el.flowLocalBtn?.addEventListener('click', openGameHub);
  el.flowOnlineBtn?.addEventListener('click', async () => {
    await cleanupActiveSessions();
    navigateWithTransition('Membuka Room Online...', () => {
      applyHubFilter('online');
      setView('hub');
    });
  });

  el.catalogPlayNoMercyBtn?.addEventListener('click', async () => {
    appState.unoVariant = 'no_mercy';
    appState.unoInitialHandSize = 7;
    await openUnoLobby('solo');
  });
  el.catalogJoinNoMercyBtn?.addEventListener('click', async () => {
    appState.unoVariant = 'no_mercy';
    await openUnoLobby('online_join');
  });

  if (el.popularCarouselTrack && el.popularCarouselDots) {
    const syncPopularDots = () => {
      const cards = el.popularCarouselTrack.querySelectorAll('.pop-game-card');
      if (!cards.length) return;
      const firstCard = cards[0];
      const step = (firstCard.offsetWidth || 220) + 12;
      const idx = Math.max(0, Math.min(cards.length - 1, Math.round(el.popularCarouselTrack.scrollLeft / step)));
      el.popularCarouselDots.querySelectorAll('.pop-dot').forEach((dot, i) => {
        dot.classList.toggle('is-active', i === idx);
      });
    };
    el.popularCarouselTrack.addEventListener('scroll', syncPopularDots, { passive: true });
    el.popularCarouselDots.addEventListener('click', (e) => {
      const dot = e.target.closest('.pop-dot');
      if (!dot) return;
      const slideIdx = Number(dot.dataset.slide) || 0;
      const cards = el.popularCarouselTrack.querySelectorAll('.pop-game-card');
      const targetCard = cards[slideIdx];
      if (targetCard && typeof targetCard.scrollIntoView === 'function') {
        targetCard.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
      }
    });
  }

  el.setupBackLandingBtn.addEventListener('click', () => goBackOrTo('hub', () => returnToHub()));
  el.seqBackLandingBtn.addEventListener('click', () => goBackOrTo('hub', () => returnToHub()));

  // Sound & Rules
  el.soundToggleBtn.addEventListener('click', toggleNavbarSoundDropdown);
  el.playSoundBtn.addEventListener('click', toggleSound);
  el.unoSoundBtn.addEventListener('click', toggleSound);
  if (el.mobileNavSoundBtn) el.mobileNavSoundBtn.addEventListener('click', toggleSound);

  // Mobile Hamburger Nav Drawer + In-Game Play Hamburger Menus + Auto-Landscape Play
  const isMobilePlayEnvironment = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isCoarse = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    return vw < 980 || (isCoarse && Math.min(vw, vh) <= 540);
  };

  let requestedAutoFullscreen = false;
  const syncFullscreenButtons = () => {
    const isFs = Boolean(document.fullscreenElement);
    const label = isFs ? 'Keluar Layar Penuh' : 'Layar Penuh';
    [el.memFullscreenBtn, el.seqFullscreenBtn, el.unoFullscreenBtn].forEach((btn) => {
      if (btn) btn.textContent = label;
    });
  };

  const syncActivePlayCanvasSize = () => {
    if (document.body.classList.contains('is-keyboard-typing')) return;
    if (appState.view === 'play') {
      requestAnimationFrame(() => board.forceResize());
    } else if (appState.view === 'seq_play') {
      requestAnimationFrame(() => sequenceGame.forceResize());
    } else if (appState.view === 'uno_play') {
      requestAnimationFrame(() => unoCanvas.forceResize());
    }
  };

  let settledResizeTimers = [];
  const syncViewportMetrics = () => {
    if (document.body.classList.contains('is-keyboard-typing')) return;
    const vv = window.visualViewport;
    const isFullscreen = Boolean(document.fullscreenElement);
    const heightCandidates = [vv?.height, window.innerHeight];
    const widthCandidates = [vv?.width, window.innerWidth];
    if (isFullscreen) {
      heightCandidates.push(document.documentElement.clientHeight);
      widthCandidates.push(document.documentElement.clientWidth);
    }
    const validHeights = heightCandidates.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
    const validWidths = widthCandidates.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
    const h = validHeights.length > 0 ? Math.round(Math.min(...validHeights)) : 0;
    const w = validWidths.length > 0 ? Math.round(Math.min(...validWidths)) : 0;
    if (h > 0) document.documentElement.style.setProperty('--app-vh', `${h}px`);
    if (w > 0) document.documentElement.style.setProperty('--app-vw', `${w}px`);
    if (el.appShell.classList.contains('is-playing') && (window.scrollY !== 0 || window.scrollX !== 0)) {
      window.scrollTo(0, 0);
    }
  };

  const scheduleSettledPlayCanvasResize = () => {
    settledResizeTimers.forEach((id) => clearTimeout(id));
    settledResizeTimers = [];
    syncViewportMetrics();
    syncPlayOrientation();
    syncActivePlayCanvasSize();
    [70, 210, 440, 780, 1150, 1600].forEach((delay) => {
      settledResizeTimers.push(
        setTimeout(() => {
          syncViewportMetrics();
          syncPlayOrientation();
          syncActivePlayCanvasSize();
        }, delay)
      );
    });
  };
  window.__syncSettledPlayCanvas = scheduleSettledPlayCanvasResize;

  // Mobile keyboard: freeze stage metrics while typing so the table never jumps or shrinks
  const isTextFieldTarget = (t) =>
    Boolean(t && t.matches && t.matches('input:not([type="range"]):not([type="number"]):not([type="checkbox"]), textarea'));
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!isTextFieldTarget(t)) return;
    if (!t.closest('#view-play, #view-seq-play, #view-uno-play, #view-catur-play, #view-ludo-play, #view-snakes-play, #room-chat-drawer')) return;
    if (!isMobilePlayEnvironment()) return;
    document.body.classList.add('is-keyboard-typing');
    const isInline = t.id === 'uno-inline-chat-input';
    const isDrawer = t.id === 'room-chat-input' && el.appShell.classList.contains('is-playing');
    el.appShell.classList.toggle('is-typing-inline-chat', isInline);
    el.appShell.classList.toggle('is-typing-drawer-chat', isDrawer);
    el.roomChatDrawer?.classList.toggle('is-typing-mode', isDrawer);
    if (isInline || isDrawer) {
      window.scrollTo(0, 0);
      setTimeout(() => window.scrollTo(0, 0), 80);
    }
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (isTextFieldTarget(document.activeElement)) return;
      document.body.classList.remove('is-keyboard-typing');
      el.appShell.classList.remove('is-typing-inline-chat');
      el.appShell.classList.remove('is-typing-drawer-chat');
      el.roomChatDrawer?.classList.remove('is-typing-mode');
      if (roomChatState.open && el.roomChatMessages) {
        el.roomChatMessages.scrollTop = el.roomChatMessages.scrollHeight;
      }
      scheduleSettledPlayCanvasResize();
    }, 150);
  });

  if (typeof ResizeObserver === 'function') {
    const playStageObserver = new ResizeObserver(() => {
      if (appState.view === 'play' || appState.view === 'seq_play' || appState.view === 'uno_play') {
        syncActivePlayCanvasSize();
      }
    });
    if (el.canvas?.parentElement) playStageObserver.observe(el.canvas.parentElement);
    if (el.seqCanvas?.parentElement) playStageObserver.observe(el.seqCanvas.parentElement);
    if (el.unoCanvas?.parentElement) playStageObserver.observe(el.unoCanvas.parentElement);
  }
  syncViewportMetrics();

  syncPlayOrientation = function syncPlayOrientationImpl() {
    if (document.body.classList.contains('is-keyboard-typing')) return;
    const isCardLandscapeView =
      appState.view === 'play' || appState.view === 'seq_play' || appState.view === 'uno_play';
    const isPlaying =
      isCardLandscapeView ||
      appState.view === 'catur_play' ||
      appState.view === 'ludo_play' ||
      appState.view === 'snakes_play' ||
      appState.view === 'sambung_play';
    const vw = window.visualViewport?.width || window.innerWidth;
    const vh = window.visualViewport?.height || window.innerHeight;
    const isMobile = isMobilePlayEnvironment();
    const isPortrait = vh > vw * 1.05;
    const forceLandscape = isCardLandscapeView && isMobile && isPortrait;
    const mobileLandscape = isCardLandscapeView && isMobile && !isPortrait;

    const prevForced = el.appShell.classList.contains('is-force-landscape');
    const prevMobileLand = el.appShell.classList.contains('is-mobile-landscape-play');

    el.appShell.classList.toggle('is-force-landscape', forceLandscape);
    el.appShell.classList.toggle('is-mobile-landscape-play', mobileLandscape);
    document.body.classList.toggle('is-force-landscape', forceLandscape);

    syncFullscreenButtons();
    if (isPlaying && (prevForced !== forceLandscape || prevMobileLand !== mobileLandscape)) {
      syncActivePlayCanvasSize();
      setTimeout(syncActivePlayCanvasSize, 90);
    }
  }

  async function tryEnterFullscreenLandscape({ forcePrompt = false } = {}) {
    if (!forcePrompt && !isMobilePlayEnvironment()) return;
    const docEl = document.documentElement;
    try {
      if (!document.fullscreenElement && docEl.requestFullscreen) {
        await docEl.requestFullscreen({ navigationUI: 'hide' }).catch(() => docEl.requestFullscreen());
        requestedAutoFullscreen = true;
      }
    } catch {
      // Browser declined fullscreen; CSS 90deg landscape stage still engages cleanly
    }
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        await screen.orientation.lock('landscape');
      }
    } catch {
      // Orientation lock unsupported (e.g. iOS Safari or desktop); fallback handles it
    }
    scheduleSettledPlayCanvasResize();
  }

  releaseAutoFullscreenLandscape = async function releaseAutoFullscreenLandscapeImpl() {
    try {
      if (typeof screen.orientation?.unlock === 'function') {
        screen.orientation.unlock();
      }
    } catch {}
    if (requestedAutoFullscreen && document.fullscreenElement && document.exitFullscreen) {
      requestedAutoFullscreen = false;
      try {
        await document.exitFullscreen();
      } catch {}
    }
    syncFullscreenButtons();
  }

  const togglePlayFullscreen = async () => {
    if (document.fullscreenElement && document.exitFullscreen) {
      requestedAutoFullscreen = false;
      try {
        await document.exitFullscreen();
      } catch {}
      syncPlayOrientation();
      syncActivePlayCanvasSize();
      return;
    }
    await tryEnterFullscreenLandscape({ forcePrompt: true });
  };

  [el.memFullscreenBtn, el.seqFullscreenBtn, el.unoFullscreenBtn].forEach((btn) => {
    btn?.addEventListener('click', () => {
      closeAllPlayMenus();
      togglePlayFullscreen();
    });
  });

  window.addEventListener('resize', () => {
    syncViewportMetrics();
    syncPlayOrientation();
    if (appState.view === 'play' || appState.view === 'seq_play' || appState.view === 'uno_play') {
      syncActivePlayCanvasSize();
    }
  });
  window.visualViewport?.addEventListener('resize', () => {
    syncViewportMetrics();
    syncPlayOrientation();
    if (appState.view === 'play' || appState.view === 'seq_play' || appState.view === 'uno_play') {
      syncActivePlayCanvasSize();
    }
  });
  window.addEventListener('orientationchange', () => {
    scheduleSettledPlayCanvasResize();
  });
  screen.orientation?.addEventListener?.('change', () => {
    scheduleSettledPlayCanvasResize();
  });
  document.addEventListener('fullscreenchange', () => {
    syncFullscreenButtons();
    scheduleSettledPlayCanvasResize();
  });

  function openMobileNavDrawer() {
    if (!el.mobileNavDrawer || !el.mobileNavBackdrop) return;
    el.mobileNavBackdrop.hidden = false;
    el.mobileNavDrawer.hidden = false;
    el.mobileMenuToggleBtn?.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => el.mobileNavCloseBtn?.focus());
  }

  closeMobileNavDrawer = function closeMobileNavDrawerImpl({ restoreFocus = true } = {}) {
    if (!el.mobileNavDrawer || el.mobileNavDrawer.hidden) return;
    el.mobileNavDrawer.hidden = true;
    if (el.mobileNavBackdrop) el.mobileNavBackdrop.hidden = true;
    el.mobileMenuToggleBtn?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && el.mainTopbar && !el.mainTopbar.hidden) {
      el.mobileMenuToggleBtn?.focus();
    }
  }

  el.mobileMenuToggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (el.mobileNavDrawer?.hidden) openMobileNavDrawer();
    else closeMobileNavDrawer();
  });
  el.mobileNavCloseBtn?.addEventListener('click', () => closeMobileNavDrawer());
  el.mobileNavBackdrop?.addEventListener('click', () => closeMobileNavDrawer());

  el.mobileNavLinks.forEach((link) => {
    link.addEventListener('click', async (e) => {
      const targetHref = link.getAttribute('href') || '';
      if (!targetHref.startsWith('#')) return;
      e.preventDefault();
      closeMobileNavDrawer({ restoreFocus: false });
      if (appState.view !== 'landing') {
        await returnToLanding(targetHref);
      } else if (targetHref === '#beranda-hero') {
        await returnToLanding(targetHref);
      } else {
        document.querySelector(targetHref)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  el.mobileNavHubBtn?.addEventListener('click', () => {
    closeMobileNavDrawer({ restoreFocus: false });
    openGameHub();
  });
  el.mobileNavTournamentBtn?.addEventListener('click', () => {
    closeMobileNavDrawer({ restoreFocus: false });
    openTournamentArena();
  });

  const playMenuPairs = [
    { toggle: el.memPlayMenuToggle, list: el.memPlayMenuList },
    { toggle: el.seqPlayMenuToggle, list: el.seqPlayMenuList },
    { toggle: el.unoPlayMenuToggle, list: el.unoPlayMenuList },
    { toggle: el.caturPlayMenuToggle, list: el.caturPlayMenuList },
    { toggle: el.ludoPlayMenuToggle, list: el.ludoPlayMenuList },
    { toggle: el.snakesPlayMenuToggle, list: el.snakesPlayMenuList },
    { toggle: el.sambungPlayMenuToggle, list: el.sambungPlayMenuList }
  ].filter((p) => p.toggle && p.list);

  closeAllPlayMenus = function closeAllPlayMenusImpl() {
    playMenuPairs.forEach(({ toggle, list }) => {
      list.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    });
  }

  playMenuPairs.forEach(({ toggle, list }) => {
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !list.classList.contains('is-open');
      closeAllPlayMenus();
      if (willOpen) {
        list.classList.add('is-open');
        toggle.setAttribute('aria-expanded', 'true');
      }
    });
    list.addEventListener('click', (e) => {
      if (e.target.closest('button')) {
        closeAllPlayMenus();
      }
    });
    list.addEventListener('change', (e) => {
      if (e.target.tagName === 'SELECT') {
        closeAllPlayMenus();
      }
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.play-actions')) {
      closeAllPlayMenus();
    }
  });

  el.footerRulesBtn?.addEventListener('click', openRulesModal);
  el.playRulesBtn.addEventListener('click', openRulesModal);
  el.unoRulesBtn.addEventListener('click', openRulesModal);
  el.rulesCloseBtn.addEventListener('click', closeRulesModal);
  el.rulesModal.querySelectorAll('.rules-tab').forEach((btn) => {
    btn.addEventListener('click', () => setRulesTab(btn.dataset.rulesTab));
  });
  el.rulesModal.addEventListener('click', (e) => {
    if (e.target === el.rulesModal) closeRulesModal();
  });

  // Feedback & Owner Inbox Modal
  el.footerFeedbackBtn?.addEventListener('click', () => openFeedbackModal('send'));
  el.feedbackCloseBtn?.addEventListener('click', closeFeedbackModal);
  el.feedbackModal?.addEventListener('click', (e) => {
    if (e.target === el.feedbackModal) closeFeedbackModal();
  });
  el.feedbackModal?.querySelectorAll('[data-feedback-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeAllFeedbackDropdowns();
      setFeedbackTab(btn.dataset.feedbackTab);
    });
  });

  el.feedbackModal?.querySelectorAll('.feedback-dropdown').forEach((wrap) => {
    const triggerBtn = wrap.querySelector('.feedback-dropdown-trigger');
    const menu = wrap.querySelector('.feedback-dropdown-menu');
    triggerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = menu?.hidden !== false;
      closeAllFeedbackDropdowns(willOpen ? wrap : null);
      setFeedbackDropdownInstanceOpen(wrap, willOpen);
    });
    menu?.addEventListener('click', (e) => {
      const opt = e.target.closest('.feedback-dropdown-option');
      if (!opt) return;
      syncFeedbackDropdownSelection(wrap, opt.dataset.value ?? '', {
        dispatchChange: wrap.id !== 'feedback-dropdown'
      });
      setFeedbackDropdownInstanceOpen(wrap, false);
      triggerBtn?.focus();
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu && !menu.hidden) {
        e.stopPropagation();
        setFeedbackDropdownInstanceOpen(wrap, false);
        triggerBtn?.focus();
      }
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#feedback-modal .feedback-dropdown')) {
      closeAllFeedbackDropdowns();
    }
  });
  el.feedbackForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const category = el.feedbackCategory?.value || 'saran';
    const name = el.feedbackName?.value?.trim() || '';
    const rawMsg = el.feedbackMessage?.value || '';
    if (containsDangerousCodeClient(rawMsg) || containsDangerousCodeClient(name)) {
      setFeedbackStatus(
        el.feedbackStatusMsg,
        'Masukan mengandung pola kode atau skrip yang tidak diizinkan.',
        true
      );
      return;
    }
    const cleanMsg = rawMsg.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleanMsg.length < 5) {
      setFeedbackStatus(el.feedbackStatusMsg, 'Isi masukan minimal 5 karakter.', true);
      return;
    }
    if (el.feedbackSubmitBtn) el.feedbackSubmitBtn.disabled = true;
    setFeedbackStatus(el.feedbackStatusMsg, '');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          name,
          message: cleanMsg,
          page: appState.view || 'landing'
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        sound.playError();
        setFeedbackStatus(el.feedbackStatusMsg, data.error || 'Gagal mengirim masukan.', true);
        return;
      }
      if (el.feedbackMessage) el.feedbackMessage.value = '';
      sound.playSuccess();
      setFeedbackStatus(el.feedbackStatusMsg, 'Terima kasih! Masukan Anda berhasil dikirim.');
    } catch {
      sound.playError();
      setFeedbackStatus(el.feedbackStatusMsg, 'Gagal menghubungi server saat mengirim masukan.', true);
    } finally {
      if (el.feedbackSubmitBtn) el.feedbackSubmitBtn.disabled = false;
    }
  });
  el.feedbackAdminForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    loadOwnerFeedback();
  });
  [
    el.fbFilterCategory,
    el.fbFilterSource,
    el.fbFilterRating,
    el.fbFilterBug,
    el.fbFilterUnread,
    el.fbFilterLowq
  ].forEach((ctrl) => {
    ctrl?.addEventListener('change', () => {
      if (el.feedbackAdminKeyInput?.value?.trim()) loadOwnerFeedback();
    });
  });
  el.fbFilterCode?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (el.feedbackAdminKeyInput?.value?.trim()) loadOwnerFeedback();
    }
  });
  document.querySelectorAll('[data-fb-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyFeedbackExportRangePreset(btn.dataset.fbRange || '30d');
    });
  });
  [el.fbExportFrom, el.fbExportTo].forEach((input) => {
    input?.addEventListener('change', () => {
      document.querySelectorAll('[data-fb-range]').forEach((btn) => btn.classList.remove('is-active'));
    });
  });
  el.feedbackExportCsvBtn?.addEventListener('click', () => {
    downloadOwnerFeedbackCsv();
  });

  el.globalAlertClose.addEventListener('click', hideAlert);

  // Meja Memori Setup Tabs & Controls
  el.modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      hideAlert();
      switchSetupMode(tab.dataset.mode);
    });
  });

  el.localPlayerCountGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    appState.localPlayerCount = normalizeMaxPlayers(btn.dataset.players);
    refreshLocalPlayerFields();
  });

  el.onlineMaxPlayersGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    appState.onlineMaxPlayers = normalizeMaxPlayers(btn.dataset.players);
    syncPlayerCountPills(el.onlineMaxPlayersGrid, appState.onlineMaxPlayers, false);
  });

  el.lobbyMaxPlayersGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled || appState.playerIndex !== 0) return;
    try {
      await onlineClient.updateConfig({ maxPlayers: normalizeMaxPlayers(btn.dataset.players) });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.memVisibilityGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.memVisibility = btn.dataset.visibility === 'private' ? 'private' : 'public';
    syncVisibilityPills(el.memVisibilityGrid, appState.memVisibility, false);
  });

  el.lobbyVisibilityGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled || appState.playerIndex !== 0) return;
    const vis = btn.dataset.visibility === 'private' ? 'private' : 'public';
    try {
      await onlineClient.updateConfig({ visibility: vis });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.lobbyJoinRequestsList?.addEventListener('click', async (e) => {
    const acceptBtn = e.target.closest('.req-accept-btn');
    const rejectBtn = e.target.closest('.req-reject-btn');
    const targetBtn = acceptBtn || rejectBtn;
    if (!targetBtn || targetBtn.disabled || appState.playerIndex !== 0) return;
    const requestId = targetBtn.dataset.reqId;
    if (!requestId) return;
    targetBtn.disabled = true;
    try {
      await onlineClient.respondJoinRequest({ requestId, accept: Boolean(acceptBtn) });
    } catch (err) {
      showAlert(err.message);
      targetBtn.disabled = false;
    }
  });

  bindSliderGroup(
    el.setupCardGrid,
    el.setupCardSlider,
    el.setupCardNumber,
    'count',
    normalizeCardCount,
    (count) => {
      appState.selectedCardCount = count;
      refreshSetupDisplays();
    }
  );

  bindSliderGroup(
    el.setupPeekGrid,
    el.setupPeekSlider,
    el.setupPeekNumber,
    'peek',
    normalizePeekSeconds,
    (sec) => {
      appState.selectedPeekSeconds = sec;
      refreshSetupDisplays();
    }
  );

  bindSliderGroup(
    el.setupTurnGrid,
    el.setupTurnSlider,
    el.setupTurnNumber,
    'turn',
    normalizeTurnSeconds,
    (sec) => {
      appState.selectedTurnSeconds = sec;
      refreshSetupDisplays();
    }
  );

  bindSliderGroup(
    el.lobbyCardGrid,
    el.lobbyCardSlider,
    el.lobbyCardNumber,
    'count',
    normalizeCardCount,
    async (count) => {
      if (appState.playerIndex !== 0) return;
      try {
        await onlineClient.updateConfig({ cardCount: count });
      } catch (err) {
        showAlert(err.message);
      }
    },
    (previewCount) => {
      syncCardControls(el.lobbyCardGrid, el.lobbyCardSlider, el.lobbyCardNumber, previewCount, false);
      el.lobbyConfigHint.textContent = `${previewCount} kartu (${previewCount / 2} pasang)`;
    }
  );

  bindSliderGroup(
    el.lobbyPeekGrid,
    el.lobbyPeekSlider,
    el.lobbyPeekNumber,
    'peek',
    normalizePeekSeconds,
    async (sec) => {
      if (appState.playerIndex !== 0) return;
      try {
        await onlineClient.updateConfig({ peekSeconds: sec });
      } catch (err) {
        showAlert(err.message);
      }
    },
    (previewSec) => {
      syncPeekControls(el.lobbyPeekGrid, el.lobbyPeekSlider, el.lobbyPeekNumber, previewSec, false);
      el.lobbyPeekHint.textContent = formatPeekLabel(previewSec);
    }
  );

  bindSliderGroup(
    el.lobbyTurnGrid,
    el.lobbyTurnSlider,
    el.lobbyTurnNumber,
    'turn',
    normalizeTurnSeconds,
    async (sec) => {
      if (appState.playerIndex !== 0) return;
      try {
        await onlineClient.updateConfig({ turnSeconds: sec });
      } catch (err) {
        showAlert(err.message);
      }
    },
    (previewSec) => {
      syncTurnControls(el.lobbyTurnGrid, el.lobbyTurnSlider, el.lobbyTurnNumber, previewSec, false);
      el.lobbyTurnHint.textContent =
        previewSec === 0 ? 'Tanpa batas waktu' : `${previewSec} detik per giliran`;
    }
  );

  bindSliderGroup(
    el.resultCardGrid,
    el.resultCardSlider,
    el.resultCardNumber,
    'count',
    normalizeCardCount,
    async (count) => {
      appState.rematchCardCount = count;
      refreshResultControls(false);
      if (appState.activeMode === 'online' && appState.playerIndex === 0) {
        try {
          await onlineClient.updateConfig({ cardCount: count });
        } catch (err) {
          showAlert(err.message);
        }
      }
    },
    (previewCount) => {
      appState.rematchCardCount = previewCount;
      refreshResultControls(false);
    }
  );

  bindSliderGroup(
    el.resultPeekGrid,
    el.resultPeekSlider,
    el.resultPeekNumber,
    'peek',
    normalizePeekSeconds,
    async (sec) => {
      appState.rematchPeekSeconds = sec;
      refreshResultControls(false);
      if (appState.activeMode === 'online' && appState.playerIndex === 0) {
        try {
          await onlineClient.updateConfig({ peekSeconds: sec });
        } catch (err) {
          showAlert(err.message);
        }
      }
    },
    (previewSec) => {
      appState.rematchPeekSeconds = previewSec;
      refreshResultControls(false);
    }
  );

  bindSliderGroup(
    el.resultTurnGrid,
    el.resultTurnSlider,
    el.resultTurnNumber,
    'turn',
    normalizeTurnSeconds,
    async (sec) => {
      appState.rematchTurnSeconds = sec;
      refreshResultControls(false);
      if (appState.activeMode === 'online' && appState.playerIndex === 0) {
        try {
          await onlineClient.updateConfig({ turnSeconds: sec });
        } catch (err) {
          showAlert(err.message);
        }
      }
    },
    (previewSec) => {
      appState.rematchTurnSeconds = previewSec;
      refreshResultControls(false);
    }
  );

  el.setupSkillsToggle.addEventListener('click', () => {
    appState.skillsEnabled = !appState.skillsEnabled;
    refreshSetupDisplays();
  });

  el.lobbySkillsToggle.addEventListener('click', async () => {
    if (appState.playerIndex !== 0 || !appState.room) return;
    try {
      await onlineClient.updateConfig({ skillsEnabled: appState.room.skillsEnabled === false });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.skillDock.addEventListener('click', async (e) => {
    const btn = e.target.closest('.skill-btn');
    if (!btn || btn.disabled) return;
    const skillId = btn.dataset.skill;
    if (!skillId) return;

    if (appState.activeMode === 'online') {
      if (appState.pendingSkill) return;
      appState.pendingSkill = true;
      try {
        await onlineClient.useSkill(skillId);
      } catch (err) {
        showAlert(err.message);
      } finally {
        appState.pendingSkill = false;
      }
    } else {
      try {
        localEngine.useSkill(skillId);
      } catch (err) {
        showAlert(err.message);
      }
    }
  });

  el.localSetupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    hideAlert();
    const modeEarly = appState.setupMode === 'local_multi' ? 'local_multi' : 'solo';
    const nameInputs = [el.inputP1Name, el.inputP2Name, el.inputP3Name, el.inputP4Name].slice(
      0,
      modeEarly === 'solo' ? 1 : appState.localPlayerCount
    );
    const validatedNames = [];
    for (const inp of nameInputs) {
      const n = readPlayerName(inp, 'Nama pemain');
      if (!n) return;
      validatedNames.push(n);
    }
    tryEnterFullscreenLandscape();
    clearAllLocalSnapshots();
    const mode = appState.setupMode === 'local_multi' ? 'local_multi' : 'solo';
    appState.activeMode = mode;
    appState.lastLocalEventId = null;
    setView('play');
    localEngine.start({
      mode,
      playerCount: mode === 'solo' ? 1 : appState.localPlayerCount,
      cardCount: appState.selectedCardCount,
      peekSeconds: appState.selectedPeekSeconds,
      turnSeconds: appState.selectedTurnSeconds,
      skillsEnabled: appState.skillsEnabled,
      playerNames: [
        validatedNames[0] || '',
        validatedNames[1] || '',
        validatedNames[2] || '',
        validatedNames[3] || ''
      ]
    });
  });

  el.createRoomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();
    const hostName = readPlayerName(el.inputHostName, 'Nama Host');
    if (!hostName) return;
    el.createRoomBtn.disabled = true;
    el.createRoomBtn.textContent = 'Membuat Room...';
    try {
      appState.activeMode = 'online';
      appState.lastOnlineEventId = null;
      const createdRoom = await onlineClient.createRoom({
        hostName,
        cardCount: appState.selectedCardCount,
        peekSeconds: appState.selectedPeekSeconds,
        turnSeconds: appState.selectedTurnSeconds,
        maxPlayers: appState.onlineMaxPlayers,
        skillsEnabled: appState.skillsEnabled,
        visibility: appState.memVisibility
      });
      if (createdRoom && createdRoom.maxPlayers === undefined) {
        showAlert(
          'Server yang berjalan masih versi lama (maks 2 orang). Tutup terminal server (Ctrl+C) lalu jalankan ulang "npm start".'
        );
      }
    } catch (err) {
      appState.activeMode = 'solo';
      showAlert(err.message);
    } finally {
      el.createRoomBtn.disabled = false;
      el.createRoomBtn.textContent = 'Buat Room & Dapatkan Kode';
    }
  });

  el.joinRoomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();
    const cleanCode = sanitizeRoomCode(el.inputRoomCode.value);
    el.inputRoomCode.value = cleanCode;
    if (cleanCode.length < 4) {
      showAlert('Masukkan kode room minimal 4 karakter huruf/angka.');
      el.inputRoomCode.focus();
      return;
    }
    const guestName = readPlayerName(el.inputGuestName, 'Nama Anda');
    if (!guestName) return;
    el.joinRoomBtn.disabled = true;
    el.joinRoomBtn.textContent = 'Memeriksa Kode Room...';
    try {
      memInlineJoinWaiter.stop(true);
      appState.activeMode = 'online';
      appState.lastOnlineEventId = null;
      await onlineClient.joinRoom({
        code: cleanCode,
        guestName,
        expectedGameId: MEJA_MEMORI_GAME_ID
      });
    } catch (err) {
      appState.activeMode = 'solo';
      if (shouldConvertJoinToRequest(err)) {
        try {
          await memInlineJoinWaiter.request(cleanCode, guestName);
          showAlert('Permintaan masuk dikirim. Tunggu persetujuan (ACC) Host.', 'info', 4500);
          return;
        } catch (reqErr) {
          showAlert(reqErr.message);
          return;
        }
      }
      showAlert(err.message);
    } finally {
      el.joinRoomBtn.disabled = false;
      el.joinRoomBtn.textContent = 'Masuk ke Room Meja Memori';
    }
  });

  el.copyCodeBtn.addEventListener('click', () => {
    if (!appState.room) return;
    copyText(appState.room.code, el.copyCodeBtn, 'Salin Kode');
  });

  el.copyLinkBtn.addEventListener('click', () => {
    if (!appState.room) return;
    const inviteUrl = `${window.location.origin}/?game=${encodeURIComponent(
      MEJA_MEMORI_GAME_ID
    )}&room=${encodeURIComponent(appState.room.code)}`;
    copyText(inviteUrl, el.copyLinkBtn, 'Salin Link');
  });

  el.lobbyStartBtn.addEventListener('click', async () => {
    hideAlert();
    tryEnterFullscreenLandscape();
    el.lobbyStartBtn.disabled = true;
    try {
      await onlineClient.startGame({
        cardCount: appState.room?.cardCount,
        peekSeconds: appState.room?.peekSeconds,
        turnSeconds: appState.room?.turnSeconds,
        skillsEnabled: appState.room?.skillsEnabled
      });
    } catch (err) {
      showAlert(err.message);
      el.lobbyStartBtn.disabled = false;
    }
  });

  el.lobbyLeaveBtn.addEventListener('click', returnToMemorySetup);
  el.playMenuBtn.addEventListener('click', () => openSurrenderModal('memory_exit'));
  el.resultMenuBtn.addEventListener('click', async () => {
    if (appState.room?.isTournamentRoom) {
      el.resultModal.hidden = true;
      document.getElementById('trn-return-btn')?.click();
      return;
    }
    if (appState.activeMode === 'online' && appState.room) {
      if (appState.playerIndex === 0) {
        try {
          await onlineClient.returnToLobby();
        } catch (err) {
          showAlert(err.message);
        }
        return;
      }
      appState.memLobbyOverride = true;
      el.resultModal.hidden = true;
      setView('lobby');
      renderLobby(appState.room, appState.playerIndex);
      return;
    }
    returnToMemorySetup();
  });
  el.lobbySpectateBtn?.addEventListener('click', () => {
    appState.memLobbyOverride = false;
    if (appState.room) {
      setView('play');
      renderOnlinePlay(appState.room, appState.playerIndex);
    }
  });

  el.peekSkipBtn.addEventListener('click', () => {
    if (appState.activeMode !== 'online') {
      localEngine.skipPeek();
    }
  });

  el.playSurrenderBtn.addEventListener('click', () => {
    if (el.playSurrenderBtn.dataset.mode === 'lobby' && appState.room) {
      appState.memLobbyOverride = true;
      setView('lobby');
      renderLobby(appState.room, appState.playerIndex);
      return;
    }
    openSurrenderModal('memory');
  });
  el.seqSurrenderBtn.addEventListener('click', () => openSurrenderModal('sequence'));
  el.surrenderCancelBtn.addEventListener('click', closeSurrenderModal);
  el.surrenderModal.addEventListener('click', (e) => {
    if (e.target === el.surrenderModal) closeSurrenderModal();
  });

  el.surrenderConfirmBtn.addEventListener('click', async () => {
    closeSurrenderModal();
    hideAlert();
    if (appState.surrenderTarget === 'uno_restart') {
      restartUnoSoloMatch();
      return;
    }
    if (appState.surrenderTarget === 'uno_exit') {
      if (isOnlineHostExit('uno_exit')) {
        try {
          await unoOnlineClient.returnToLobby();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        await returnToUnoSetup();
      }
      return;
    }
    if (appState.surrenderTarget === 'memory_exit') {
      if (isOnlineHostExit('memory_exit')) {
        try {
          await onlineClient.returnToLobby();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        await returnToMemorySetup();
      }
      return;
    }
    if (appState.surrenderTarget === 'seq_exit') {
      if (appState.seqRoom) {
        await runSequenceAction(appState.seqRoom.isTournamentRoom ? exitSequenceTournament : leaveSequenceRoom);
        return;
      }
      sequenceGame.stop();
      clearSeqLocalSnapshot();
      setView('seq_setup');
      return;
    }
    if (appState.surrenderTarget === 'catur') {
      await caturModule?.confirmSurrender?.();
      return;
    }
    if (appState.surrenderTarget === 'catur_exit') {
      if (isOnlineHostExit('catur_exit')) {
        try {
          await caturModule?.returnToLobby?.();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        await caturModule?.exitToMenu?.();
      }
      return;
    }
    if (appState.surrenderTarget === 'ludo_exit') {
      if (isOnlineHostExit('ludo_exit')) {
        try {
          await ludoModule?.returnToLobby?.();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        await ludoModule?.exitToMenu?.();
      }
      return;
    }
    if (appState.surrenderTarget === 'snakes') {
      await snakesModule?.confirmSurrender?.();
      return;
    }
    if (appState.surrenderTarget === 'snakes_exit') {
      if (isOnlineHostExit('snakes_exit')) {
        try {
          await snakesModule?.returnToLobby?.();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        await snakesModule?.exitToMenu?.();
      }
      return;
    }
    if (appState.surrenderTarget === 'sambung') {
      await sambungKataModule?.confirmSurrender?.();
      return;
    }
    if (appState.surrenderTarget === 'sambung_exit') {
      if (isOnlineHostExit('sambung_exit')) {
        try {
          await sambungKataModule?.returnToLobby?.();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        await sambungKataModule?.exitToMenu?.();
      }
      return;
    }
    if (appState.surrenderTarget === 'uno') {
      if (appState.unoActiveMode === 'online') {
        try {
          await unoOnlineClient.surrender();
        } catch (err) {
          showAlert(err.message);
        }
      } else {
        unoLocalRunner.surrender();
      }
      return;
    }
    if (appState.surrenderTarget === 'sequence') {
      if (appState.seqRoom) await runSequenceAction(() => sequenceOnlineClient.surrender());
      else sequenceGame.surrender();
      return;
    }
    if (appState.activeMode === 'online') {
      try {
        await onlineClient.surrender();
      } catch (err) {
        showAlert(err.message);
      }
    } else {
      localEngine.surrender();
    }
  });

  el.playRestartBtn.addEventListener('click', () => {
    if (appState.activeMode === 'online') {
      if (appState.room?.status === 'finished') {
        openOnlineResultModal(appState.room, appState.playerIndex === 0);
      }
      return;
    }
    localEngine.reset(
      localEngine.cardCount,
      localEngine.peekSeconds,
      localEngine.turnSeconds,
      localEngine.skillsEnabled
    );
  });

  el.resultRematchBtn.addEventListener('click', async () => {
    hideAlert();
    if (appState.activeMode === 'online') {
      try {
        if (appState.playerIndex === 0) {
          await onlineClient.startGame({
            cardCount: appState.rematchCardCount,
            peekSeconds: appState.rematchPeekSeconds,
            turnSeconds: appState.rematchTurnSeconds,
            skillsEnabled: appState.room?.skillsEnabled
          });
        } else {
          await onlineClient.setRematchReady(true);
        }
      } catch (err) {
        showAlert(err.message);
      }
    } else {
      el.resultModal.hidden = true;
      localEngine.reset(
        appState.rematchCardCount,
        appState.rematchPeekSeconds,
        appState.rematchTurnSeconds,
        localEngine.skillsEnabled
      );
    }
  });

  // Urut Kilat Setup & Play Events
  el.seqModeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      appState.seqMode = tab.dataset.seqMode;
      refreshSeqSetupDisplays();
      if (appState.seqMode === 'online') seqServerBrowser.start();
      else {
        seqServerBrowser.stop(true);
        seqInlineJoinWaiter.stop(true);
      }
    });
  });

  el.seqPlayerCountGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.seqPlayerCount = normalizeMaxPlayers(btn.dataset.players);
    refreshSeqSetupDisplays();
  });

  el.seqTileGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.seqTileCount = Number(btn.dataset.tiles) || 6;
    refreshSeqSetupDisplays();
  });

  el.seqSpeedGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.seqSpeedMode = btn.dataset.speed || 'normal';
    refreshSeqSetupDisplays();
  });

  el.seqVisibilityGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.seqVisibility = btn.dataset.visibility === 'private' ? 'private' : 'public';
    syncVisibilityPills(el.seqVisibilityGrid, appState.seqVisibility, false);
  });

  el.seqSetupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (appState.seqMode === 'online') {
      const hostName = readPlayerName(el.seqP1Name, 'Nama pemain');
      if (!hostName) return;
      seqInlineJoinWaiter.stop(true);
      seqServerBrowser.stop(true);
      el.seqCreateBtn.disabled = true;
      try {
        await sequenceOnlineClient.createRoom({
          hostName,
          maxPlayers: appState.seqPlayerCount,
          visibility: appState.seqVisibility,
          config: { tileCount: appState.seqTileCount, speedMode: appState.seqSpeedMode }
        });
      } catch (err) {
        showAlert(err.message);
        if (appState.view === 'seq_setup') seqServerBrowser.start();
      } finally {
        el.seqCreateBtn.disabled = false;
      }
      return;
    }
    const seqNameInputs = [el.seqP1Name, el.seqP2Name, el.seqP3Name, el.seqP4Name].slice(
      0,
      appState.seqMode === 'solo' ? 1 : appState.seqPlayerCount
    );
    for (const inp of seqNameInputs) {
      if (!readPlayerName(inp, 'Nama pemain')) return;
    }
    tryEnterFullscreenLandscape();
    clearAllLocalSnapshots();
    startSequenceFromSetup();
  });

  el.seqJoinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const guestName = readPlayerName(el.seqP1Name, 'Nama pemain');
    const code = sanitizeRoomCode(el.seqJoinCode.value);
    if (!guestName) return;
    if (!code) {
      showAlert('Masukkan kode room yang valid.');
      el.seqJoinCode.focus();
      return;
    }
    el.seqJoinBtn.disabled = true;
    seqServerBrowser.stop(true);
    seqInlineJoinWaiter.stop(true);
    await runSequenceAction(async () => {
      try {
        await sequenceOnlineClient.joinRoom({ code, guestName });
      } catch (err) {
        if (err.code === 'PRIVATE_ROOM' || shouldConvertJoinToRequest(err)) {
          await seqInlineJoinWaiter.request(code, guestName);
        } else {
          throw err;
        }
      }
    });
    if (appState.view === 'seq_setup') seqServerBrowser.start();
    el.seqJoinBtn.disabled = false;
  });
  el.seqRoomReadyBtn.addEventListener('click', () => {
    const me = appState.seqRoom?.players.find((p) => p.id === sequenceOnlineClient.playerId);
    if (me) runSequenceAction(() => sequenceOnlineClient.setReady(!me.ready));
  });
  el.seqRoomStartBtn.addEventListener('click', () => {
    tryEnterFullscreenLandscape();
    runSequenceAction(() => sequenceOnlineClient.startGame());
  });
  el.seqLeaveRoomBtn.addEventListener('click', () => runSequenceAction(() => leaveSequenceRoom()));
  el.seqCopyInviteBtn.addEventListener('click', () => {
    const { code } = appState.seqRoom;
    const invite = new URL(window.location.pathname, window.location.origin);
    invite.search = new URLSearchParams({ room: code, game: URUT_KILAT_GAME_ID });
    copyText(invite.href, el.seqCopyInviteBtn, 'Salin Tautan');
  });

  el.seqRestartBtn.addEventListener('click', startSequenceFromSetup);
  el.seqMenuBtn.addEventListener('click', () => {
    if (appState.seqRoom) {
      openSurrenderModal('seq_exit');
      return;
    }
    sequenceGame.stop();
    clearSeqLocalSnapshot();
    setView('seq_setup');
  });
  el.seqCatalogBtn.addEventListener('click', () => returnToHub());
  el.seqResultCatalogBtn.addEventListener('click', () => {
    if (appState.seqRoom) {
      if (appState.seqRoom.isTournamentRoom) runSequenceAction(exitSequenceTournament);
      else if (appState.seqRoom.isHost) runSequenceAction(() => sequenceOnlineClient.returnToLobby());
      else runSequenceAction(() => leaveSequenceRoom());
      return;
    }
    el.seqResultModal.hidden = true;
    sequenceGame.stop();
    clearSeqLocalSnapshot();
    setView('seq_setup');
  });
  el.seqResultRematchBtn.addEventListener('click', () => {
    if (appState.seqRoom) {
      runSequenceAction(() => sequenceOnlineClient.rematch());
      return;
    }
    el.seqResultModal.hidden = true;
    startSequenceFromSetup();
  });

  // =====================================================
  // UNO KLASIK EVENT LISTENERS
  // =====================================================
  el.unoModeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      hideAlert();
      switchUnoSetupMode(tab.dataset.unoMode);
    });
  });

  el.unoSeatCountGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoSeatCount = normalizeUnoSeats(btn.dataset.seats);
    refreshUnoSetupDisplays();
  });

  el.unoOnlineSeatsGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoOnlineSeats = normalizeUnoSeats(btn.dataset.players);
    refreshUnoSetupDisplays();
  });

  el.unoVariantGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.uno-variant-pill');
    if (!btn) return;
    const nextVar = btn.dataset.variant || 'classic';
    appState.unoVariant = nextVar;
    if (nextVar !== 'custom') {
      appState.unoInitialHandSize = 7;
      appState.unoFinishMode = 'first_win';
      appState.unoGameMode = 'quick';
      appState.unoTurnSeconds = 20;
      appState.unoWildDraw4Rule = 'challenge';
      appState.unoPlusCardScale = 100;
      if (nextVar === 'no_mercy') appState.unoMercyLimit = 25;
    }
    if (nextVar === 'no_mercy') {
      appState.unoDeckType = 'no_mercy';
      appState.unoAllowStacking = true;
      appState.unoEnable07Rules = true;
      appState.unoDrawMode = 'single';
      appState.unoStackingRule = 'hierarchy';
      appState.unoOpeningCardRule = 'number_only';
      appState.unoUnoPenalty = 'strict';
      appState.unoMaxStackPenalty = 0;
      appState.unoPointTarget = 1000;
      appState.unoSetupGuideDeck = 'no_mercy';
      if (!appState.unoMercyLimit || appState.unoMercyLimit <= 0) appState.unoMercyLimit = 25;
    } else if (nextVar === 'classic') {
      appState.unoDeckType = 'classic';
      appState.unoAllowStacking = false;
      appState.unoEnable07Rules = false;
      appState.unoDrawMode = 'single';
      appState.unoStackingRule = 'hierarchy';
      appState.unoOpeningCardRule = 'classic';
      appState.unoUnoPenalty = 'strict';
      appState.unoMaxStackPenalty = 100;
      appState.unoPointTarget = 500;
      appState.unoSetupGuideDeck = 'classic';
    } else if (nextVar === 'custom') {
      if (appState.unoMercyLimit <= 0) appState.unoMercyLimit = 0;
      appState.unoSetupGuideDeck = appState.unoDeckType || 'classic';
    }
    refreshUnoSetupDisplays();
  });

  el.unoModeGuide?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.uno-mode-guide-tab');
    if (tabBtn) {
      appState.unoSetupGuideDeck = tabBtn.dataset.guide || 'classic';
      renderUnoModeGuide('setup', appState.unoSetupGuideDeck);
    }
  });
  el.unoGuideRulesBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const tab = appState.unoSetupGuideDeck === 'no_mercy' ? 'uno-mercy' : 'uno-klasik';
    openRulesModal(tab);
  });

  el.unoPlusScaleGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    const val = Number(btn.dataset.plusScale);
    appState.unoPlusCardScale = val === 80 || val === 50 || val === 25 ? val : 100;
    refreshUnoSetupDisplays();
  });

  el.unoDeckGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    const nextDeck = btn.dataset.deck || 'classic';
    const prevDeck = appState.unoDeckType;
    appState.unoDeckType = nextDeck;
    appState.unoSetupGuideDeck = nextDeck;
    if (nextDeck === 'extreme' || nextDeck === 'no_mercy') {
      appState.unoAllowStacking = true;
    }
    if (nextDeck === 'no_mercy') {
      appState.unoOpeningCardRule = 'number_only';
      if (appState.unoMercyLimit > 0) appState.unoMaxStackPenalty = 0;
    } else if (prevDeck === 'no_mercy') {
      appState.unoOpeningCardRule = 'classic';
    }
    refreshUnoSetupDisplays();
  });

  el.unoMercyGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.hidden) return;
    const val = Number(btn.dataset.mercy);
    appState.unoMercyLimit = normalizeUnoMercy(val, appState.unoVariant === 'custom');
    refreshUnoSetupDisplays();
  });
  el.unoMercySlider?.addEventListener('input', () => {
    appState.unoMercyLimit = normalizeUnoMercy(el.unoMercySlider.value, false);
    refreshUnoSetupDisplays();
  });
  el.unoMercyNumber?.addEventListener('change', () => {
    appState.unoMercyLimit = normalizeUnoMercy(el.unoMercyNumber.value, false);
    refreshUnoSetupDisplays();
  });

  el.uno07Toggle?.addEventListener('click', () => {
    appState.unoEnable07Rules = !appState.unoEnable07Rules;
    refreshUnoSetupDisplays();
  });

  bindSliderGroup(
    el.unoHandGrid,
    el.unoHandSlider,
    el.unoHandNumber,
    'hand',
    normalizeUnoInitialHand,
    (handSize) => {
      appState.unoInitialHandSize = handSize;
      refreshUnoSetupDisplays();
    },
    (previewSize) => {
      appState.unoInitialHandSize = previewSize;
      refreshUnoSetupDisplays();
    }
  );

  el.unoFinishGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    appState.unoFinishMode = btn.dataset.finish === 'last_loser' ? 'last_loser' : 'first_win';
    refreshUnoSetupDisplays();
  });

  el.unoModeGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoGameMode = btn.dataset.gamemode === 'quick' ? 'quick' : 'points500';
    refreshUnoSetupDisplays();
  });

  el.unoPointTargetGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    const pt = Number(btn.dataset.pointTarget);
    appState.unoPointTarget = pt === 250 || pt === 1000 ? pt : 500;
    refreshUnoSetupDisplays();
  });

  el.unoTurnGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoTurnSeconds = normalizeUnoTurnSec(btn.dataset.turn);
    refreshUnoSetupDisplays();
  });

  el.unoWd4Grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.hidden) return;
    const raw = btn.dataset.wd4;
    appState.unoWildDraw4Rule = raw === 'strict' || raw === 'none' ? raw : 'challenge';
    refreshUnoSetupDisplays();
  });

  el.unoDrawModeGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoDrawMode = btn.dataset.drawMode === 'until_playable' ? 'until_playable' : 'single';
    refreshUnoSetupDisplays();
  });

  el.unoOpeningGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoOpeningCardRule = btn.dataset.opening === 'number_only' ? 'number_only' : 'classic';
    refreshUnoSetupDisplays();
  });

  el.unoPenaltyGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoUnoPenalty = btn.dataset.unoPenalty === 'off' ? 'off' : 'strict';
    refreshUnoSetupDisplays();
  });

  el.unoStackRuleGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoStackingRule = btn.dataset.stackRule === 'any' ? 'any' : 'hierarchy';
    refreshUnoSetupDisplays();
  });

  el.unoStackCapGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    const cap = Number(btn.dataset.stackCap);
    appState.unoMaxStackPenalty = cap === 0 || cap === 25 || cap === 50 ? cap : 100;
    refreshUnoSetupDisplays();
  });

  el.unoStackToggle.addEventListener('click', () => {
    appState.unoAllowStacking = !appState.unoAllowStacking;
    refreshUnoSetupDisplays();
  });

  el.unoBotsToggle?.addEventListener('click', () => {
    appState.unoFillWithBots = !appState.unoFillWithBots;
    refreshUnoSetupDisplays();
  });

  el.unoSwitchToJoinBtn.addEventListener('click', () => {
    hideAlert();
    switchUnoSetupMode('online_join');
    requestAnimationFrame(() => el.unoInputRoomCode.focus());
  });

  el.unoSwitchToCreateBtn.addEventListener('click', () => {
    hideAlert();
    switchUnoSetupMode('online_create');
    requestAnimationFrame(() => el.unoInputHostName.focus());
  });

  for (let seat = 2; seat <= 6; seat += 1) {
    const field = document.createElement('div');
    field.className = 'field player-field';
    const name = `Pemain ${seat}`;
    const id = `uno-input-p${seat}-name`;
    field.innerHTML = `<label for="${id}">Nama ${name}</label><input type="text" id="${id}" maxlength="8" placeholder="${name}" autocomplete="off" disabled />`;
    el.unoLocalPlayerFields.append(field);
  }

  el.unoLocalModeGrid.addEventListener('click', (e) => {
    const button = e.target.closest('[data-uno-local-mode]');
    if (!button) return;
    appState.unoPassAndPlay = button.dataset.unoLocalMode === 'shared';
    refreshUnoSetupDisplays();
  });

  el.unoLocalForm.addEventListener('submit', (e) => {
    e.preventDefault();
    hideAlert();
    let playerName;
    let playerNames;
    if (appState.unoPassAndPlay) {
      const inputs = [el.unoInputP1Name, ...el.unoLocalPlayerFields.querySelectorAll('input:not(:disabled)')];
      playerNames = inputs.map((input, index) => sanitizeInputText(input.value, PLAYER_NAME_MAX) || `Pemain ${index + 1}`);
    } else {
      playerName = readPlayerName(el.unoInputP1Name, 'Nama Anda');
      if (!playerName) return;
    }
    tryEnterFullscreenLandscape();
    clearAllLocalSnapshots();
    appState.unoActiveMode = 'solo';
    appState.unoLastEventId = 0;
    const cfg = getEffectiveUnoSetupValues();
    unoLocalRunner.start({
      playerName,
      playerNames,
      seatCount: appState.unoSeatCount,
      variant: cfg.variant,
      deckType: cfg.deckType,
      gameMode: cfg.gameMode,
      wildDraw4Rule: cfg.wildDraw4Rule,
      allowStacking: cfg.allowStacking,
      initialHandSize: cfg.handSize,
      finishMode: appState.unoFinishMode,
      turnSeconds: cfg.turnSec,
      mercyLimit: cfg.mercyLimit,
      enable07Rules: cfg.enable07Rules,
      enableJumpIn: cfg.enableJumpIn,
      manualSevenSwap: cfg.manualSevenSwap,
      plusCardScale: cfg.plusCardScale,
      pointTarget: cfg.pointTarget,
      drawMode: cfg.drawMode,
      stackingRule: cfg.stackingRule,
      openingCardRule: cfg.openingCardRule,
      unoPenalty: cfg.unoPenalty,
      maxStackPenalty: cfg.maxStackPenalty
    });
  });

  el.unoCreateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();
    const unoHostName = readPlayerName(el.unoInputHostName, 'Nama Host');
    if (!unoHostName) return;
    el.unoCreateRoomBtn.disabled = true;
    el.unoCreateRoomBtn.textContent = 'Membuat Room...';
    const cfg = getEffectiveUnoSetupValues();
    try {
      appState.unoActiveMode = 'online';
      appState.unoLastEventId = 0;
      await unoOnlineClient.createRoom({
        hostName: unoHostName,
        maxPlayers: appState.unoOnlineSeats,
        variant: cfg.variant,
        deckType: cfg.deckType,
        gameMode: cfg.gameMode,
        wildDraw4Rule: cfg.wildDraw4Rule,
        allowStacking: cfg.allowStacking,
        initialHandSize: cfg.handSize,
        finishMode: appState.unoFinishMode,
        turnSeconds: cfg.turnSec,
        mercyLimit: cfg.mercyLimit,
        enable07Rules: cfg.enable07Rules,
        enableJumpIn: cfg.enableJumpIn,
        manualSevenSwap: cfg.manualSevenSwap,
        plusCardScale: cfg.plusCardScale,
        pointTarget: cfg.pointTarget,
        drawMode: cfg.drawMode,
        stackingRule: cfg.stackingRule,
        openingCardRule: cfg.openingCardRule,
        unoPenalty: cfg.unoPenalty,
        maxStackPenalty: cfg.maxStackPenalty,
        fillWithBots: appState.unoFillWithBots,
        visibility: appState.unoVisibility
      });
    } catch (err) {
      appState.unoActiveMode = 'solo';
      showAlert(err.message);
    } finally {
      el.unoCreateRoomBtn.disabled = false;
      el.unoCreateRoomBtn.textContent = 'Buat Room UNO & Dapatkan Kode';
    }
  });

  el.unoJoinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();
    const cleanCode = sanitizeRoomCode(el.unoInputRoomCode.value);
    el.unoInputRoomCode.value = cleanCode;
    if (cleanCode.length < 4) {
      showAlert('Masukkan kode room UNO minimal 4 karakter.');
      el.unoInputRoomCode.focus();
      return;
    }
    const unoGuestName = readPlayerName(el.unoInputGuestName, 'Nama Anda');
    if (!unoGuestName) return;
    el.unoJoinRoomBtn.disabled = true;
    el.unoJoinRoomBtn.textContent = 'Menghubungkan...';
    try {
      unoInlineJoinWaiter.stop(true);
      appState.unoActiveMode = 'online';
      appState.unoLastEventId = 0;
      await unoOnlineClient.joinRoom({
        code: cleanCode,
        guestName: unoGuestName,
        expectedGameId: UNO_GAME_ID
      });
    } catch (err) {
      appState.unoActiveMode = 'solo';
      if (shouldConvertJoinToRequest(err)) {
        try {
          await unoInlineJoinWaiter.request(cleanCode, unoGuestName);
          showAlert('Permintaan masuk UNO dikirim. Tunggu persetujuan (ACC) Host.', 'info', 4500);
          return;
        } catch (reqErr) {
          showAlert(reqErr.message);
          return;
        }
      }
      showAlert(err.message);
    } finally {
      el.unoJoinRoomBtn.disabled = false;
      el.unoJoinRoomBtn.textContent = 'Masuk ke Room UNO';
    }
  });

  el.unoCopyCodeBtn.addEventListener('click', () => {
    if (!appState.unoState?.code) return;
    copyText(appState.unoState.code, el.unoCopyCodeBtn, 'Salin Kode');
  });

  el.unoCopyLinkBtn.addEventListener('click', () => {
    if (!appState.unoState?.code) return;
    const inviteUrl = `${window.location.origin}/?game=${encodeURIComponent(
      UNO_GAME_ID
    )}&room=${encodeURIComponent(appState.unoState.code)}`;
    copyText(inviteUrl, el.unoCopyLinkBtn, 'Salin Link');
  });

  el.unoLobbyMaxPlayers.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ maxPlayers: normalizeUnoSeats(btn.dataset.players) });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyVariantGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.uno-variant-pill');
    if (!btn || btn.disabled) return;
    const nextVar = btn.dataset.variant || 'classic';
    try {
      if (nextVar === 'no_mercy') {
        await unoOnlineClient.updateConfig({
          variant: 'no_mercy',
          mercyLimit: 25,
          initialHandSize: 7,
          finishMode: 'first_win',
          gameMode: 'quick',
          turnSeconds: 20,
          plusCardScale: 100
        });
      } else if (nextVar === 'classic') {
        await unoOnlineClient.updateConfig({
          variant: 'classic',
          initialHandSize: 7,
          finishMode: 'first_win',
          gameMode: 'quick',
          turnSeconds: 20,
          wildDraw4Rule: 'challenge',
          plusCardScale: 100
        });
      } else {
        await unoOnlineClient.updateConfig({ variant: 'custom' });
      }
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyModeGuide?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.uno-mode-guide-tab');
    if (tabBtn) {
      appState.unoLobbyGuideDeck = tabBtn.dataset.guide || 'classic';
      renderUnoModeGuide('lobby', appState.unoLobbyGuideDeck);
    }
  });
  el.unoLobbyGuideRulesBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const tab = appState.unoLobbyGuideDeck === 'no_mercy' ? 'uno-mercy' : 'uno-klasik';
    openRulesModal(tab);
  });

  el.unoLobbyPlusScaleGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    const raw = Number(btn.dataset.plusScale);
    const scale = raw === 80 || raw === 50 || raw === 25 ? raw : 100;
    try {
      await unoOnlineClient.updateConfig({ variant: 'custom', plusCardScale: scale });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyDeckGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    const deck = btn.dataset.deck || 'classic';
    try {
      await unoOnlineClient.updateConfig({
        variant: 'custom',
        deckType: deck,
        allowStacking: deck === 'extreme' || deck === 'no_mercy' ? true : appState.unoState?.config?.allowStacking
      });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyMercyGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled || btn.hidden) return;
    const raw = Number(btn.dataset.mercy);
    const curVariant = appState.unoState?.config?.variant || 'classic';
    const nextMercy = normalizeUnoMercy(raw, curVariant === 'custom');
    try {
      await unoOnlineClient.updateConfig({ mercyLimit: nextMercy });
    } catch (err) {
      showAlert(err.message);
    }
  });
  el.unoLobbyMercySlider?.addEventListener('change', async () => {
    if (el.unoLobbyMercySlider.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ mercyLimit: normalizeUnoMercy(el.unoLobbyMercySlider.value, false) });
    } catch (err) {
      showAlert(err.message);
    }
  });
  el.unoLobbyMercyNumber?.addEventListener('change', async () => {
    if (el.unoLobbyMercyNumber.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ mercyLimit: normalizeUnoMercy(el.unoLobbyMercyNumber.value, false) });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobby07Toggle?.addEventListener('click', async () => {
    if (el.unoLobby07Toggle.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ enable07Rules: !appState.unoState?.config?.enable07Rules });
    } catch (err) {
      showAlert(err.message);
    }
  });

  for (const [toggle, configKey] of [
    [el.unoLobbyJumpInToggle, 'enableJumpIn'],
    [el.unoLobbySevenSwapToggle, 'manualSevenSwap']
  ]) {
    toggle.addEventListener('change', async () => {
      if (toggle.disabled) return;
      try {
        await unoOnlineClient.updateConfig({ [configKey]: toggle.checked });
      } catch (err) {
        toggle.checked = Boolean(appState.unoState?.config?.[configKey]);
        showAlert(err.message);
      }
    });
  }

  bindSliderGroup(
    el.unoLobbyHandGrid,
    el.unoLobbyHandSlider,
    el.unoLobbyHandNumber,
    'hand',
    normalizeUnoInitialHand,
    async (handSize) => {
      if (appState.unoState?.hostPlayerId !== appState.unoState?.viewerPlayerId) return;
      try {
        await unoOnlineClient.updateConfig({ initialHandSize: handSize });
      } catch (err) {
        showAlert(err.message);
      }
    },
    (previewSize) => {
      el.unoLobbyHandSummary.textContent = `${previewSize} kartu / pemain`;
    }
  );

  el.unoLobbyFinishGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ finishMode: btn.dataset.finish });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyModeGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ gameMode: btn.dataset.gamemode });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyPointTargetGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    const pt = Number(btn.dataset.pointTarget);
    const nextPt = pt === 250 || pt === 1000 ? pt : 500;
    try {
      await unoOnlineClient.updateConfig({
        variant: 'custom',
        pointTarget: nextPt,
        gameMode: nextPt >= 1000 ? 'points1000' : 'points500'
      });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyTurnGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ turnSeconds: normalizeUnoTurnSec(btn.dataset.turn) });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyWd4Grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled || btn.hidden) return;
    try {
      await unoOnlineClient.updateConfig({ wildDraw4Rule: btn.dataset.wd4 });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyDrawModeGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ variant: 'custom', drawMode: btn.dataset.drawMode });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyOpeningGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ variant: 'custom', openingCardRule: btn.dataset.opening });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyPenaltyGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ variant: 'custom', unoPenalty: btn.dataset.unoPenalty });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyStackRuleGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ variant: 'custom', stackingRule: btn.dataset.stackRule });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyStackCapGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    const cap = Number(btn.dataset.stackCap);
    try {
      await unoOnlineClient.updateConfig({
        variant: 'custom',
        maxStackPenalty: cap === 0 || cap === 25 || cap === 50 ? cap : 100
      });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyStackToggle.addEventListener('click', async () => {
    if (el.unoLobbyStackToggle.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ allowStacking: !appState.unoState?.config?.allowStacking });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyBotsToggle.addEventListener('click', async () => {
    if (el.unoLobbyBotsToggle.disabled) return;
    try {
      await unoOnlineClient.updateConfig({ fillWithBots: !appState.unoState?.fillWithBots });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyReadyBtn?.addEventListener('click', async () => {
    const viewerSeat = appState.unoState?.players?.find((p) => p.id === appState.unoState?.viewerPlayerId);
    if (!viewerSeat) return;
    hideAlert();
    el.unoLobbyReadyBtn.disabled = true;
    try {
      await unoOnlineClient.setReady(!viewerSeat.ready);
    } catch (err) {
      showAlert(err.message);
    } finally {
      el.unoLobbyReadyBtn.disabled = false;
    }
  });

  el.unoVisibilityGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn) return;
    appState.unoVisibility = btn.dataset.visibility === 'private' ? 'private' : 'public';
    syncVisibilityPills(el.unoVisibilityGrid, appState.unoVisibility, false);
  });

  el.unoLobbyVisibilityGrid?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.count-pill');
    if (!btn || btn.disabled) return;
    const vis = btn.dataset.visibility === 'private' ? 'private' : 'public';
    try {
      await unoOnlineClient.updateConfig({ visibility: vis });
    } catch (err) {
      showAlert(err.message);
    }
  });

  el.unoLobbyJoinRequestsList?.addEventListener('click', async (e) => {
    const acceptBtn = e.target.closest('.req-accept-btn');
    const rejectBtn = e.target.closest('.req-reject-btn');
    const targetBtn = acceptBtn || rejectBtn;
    if (!targetBtn || targetBtn.disabled) return;
    const requestId = targetBtn.dataset.reqId;
    if (!requestId) return;
    targetBtn.disabled = true;
    try {
      await unoOnlineClient.respondJoinRequest({ requestId, accept: Boolean(acceptBtn) });
    } catch (err) {
      showAlert(err.message);
      targetBtn.disabled = false;
    }
  });

  el.unoLobbyPlayers.addEventListener('click', async (e) => {
    const btn = e.target.closest('.seat-kick-btn');
    if (!btn || btn.disabled) return;
    const targetId = btn.dataset.kickId;
    if (!targetId) return;
    hideAlert();
    btn.disabled = true;
    try {
      await unoOnlineClient.kickPlayer(targetId);
    } catch (err) {
      showAlert(err.message);
      btn.disabled = false;
    }
  });

  el.unoLobbyStartBtn.addEventListener('click', async () => {
    hideAlert();
    tryEnterFullscreenLandscape();
    el.unoLobbyStartBtn.disabled = true;
    try {
      await unoOnlineClient.startGame();
    } catch (err) {
      showAlert(err.message);
      el.unoLobbyStartBtn.disabled = false;
    }
  });

  el.unoLobbyLeaveBtn.addEventListener('click', returnToUnoSetup);
  el.unoMenuBtn.addEventListener('click', () => openSurrenderModal('uno_exit'));
  el.unoResultMenuBtn.addEventListener('click', async () => {
    hideAlert();
    if (appState.unoState?.isTournamentRoom) {
      el.unoResultModal.hidden = true;
      document.getElementById('trn-return-btn')?.click();
      return;
    }
    if (appState.unoActiveMode !== 'online') {
      returnToUnoSetup();
      return;
    }
    const st = appState.unoState;
    const amHost = st && st.hostPlayerId === st.viewerPlayerId;
    if (amHost) {
      try {
        await unoOnlineClient.returnToLobby();
      } catch (err) {
        showAlert(err.message);
      }
      return;
    }
    if (st) {
      appState.unoLobbyOverride = true;
      el.unoResultModal.hidden = true;
      setView('uno_lobby');
      renderUnoLobby(st);
    }
  });
  el.unoSurrenderBtn.addEventListener('click', () => {
    if (el.unoSurrenderBtn.dataset.mode === 'lobby' && appState.unoState) {
      appState.unoLobbyOverride = true;
      setView('uno_lobby');
      renderUnoLobby(appState.unoState);
      return;
    }
    openSurrenderModal('uno');
  });
  el.unoLobbySpectateBtn?.addEventListener('click', () => {
    appState.unoLobbyOverride = false;
    if (appState.unoState) {
      setView('uno_play');
      renderUnoPlay(appState.unoState, appState.unoState.viewerPlayerId);
    }
  });
  const setUnoLobbyConfigPopup = (open) => {
    el.unoLobbyConfigPane?.classList.toggle('is-mobile-popup-open', open);
    el.unoLobbyConfigBackdrop?.classList.toggle('is-open', open);
  };
  el.unoLobbyMobileSettingsBtn?.addEventListener('click', () => setUnoLobbyConfigPopup(true));
  el.unoLobbyConfigCloseBtn?.addEventListener('click', () => setUnoLobbyConfigPopup(false));
  el.unoLobbyConfigBackdrop?.addEventListener('click', () => setUnoLobbyConfigPopup(false));

  el.unoRestartBtn.addEventListener('click', () => openSurrenderModal('uno_restart'));

  if (el.unoEmoteToggleBtn && el.unoEmotePicker) {
    el.unoEmoteToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = el.unoEmotePicker.hidden;
      el.unoEmotePicker.hidden = !willOpen;
      el.unoEmoteToggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    el.unoEmotePicker.addEventListener('click', (e) => {
      const btn = e.target.closest('.uno-emote-item');
      if (!btn) return;
      const emoteId = btn.dataset.emote;
      if (!emoteId) return;
      closeUnoEmotePicker();

      const now = Date.now();
      if (now - unoLastEmoteSentAt < 1200) return;
      unoLastEmoteSentAt = now;

      const viewerId = appState.unoState?.viewerPlayerId;
      if (viewerId) {
        unoCanvas.showEmote(viewerId, emoteId);
        sound.playUnoEmote(emoteId);
      }

      if (appState.unoActiveMode === 'online') {
        unoOnlineClient.sendEmote(emoteId).catch(() => {});
      } else if (appState.unoState?.players?.length && Math.random() < 0.55) {
        const bots = appState.unoState.players.filter((p) => p.isBot && !p.surrendered);
        if (bots.length) {
          const responder = bots[Math.floor(Math.random() * bots.length)];
          const replies = ['mock', 'laugh', 'smug', 'angry', 'clap'];
          const replyEmote = replies[Math.floor(Math.random() * replies.length)];
          clearUnoBotEmoteTimer();
          unoBotReplyEmoteTimer = setTimeout(() => {
            unoBotReplyEmoteTimer = null;
            if (appState.view !== 'uno_play' || appState.unoActiveMode !== 'solo') return;
            unoCanvas.showEmote(responder.id, replyEmote);
            sound.playUnoEmote(replyEmote);
          }, 850);
        }
      }
    });

    document.addEventListener('click', (e) => {
      if (
        !el.unoEmotePicker.hidden &&
        !e.target.closest('#uno-emote-picker') &&
        !e.target.closest('#uno-emote-toggle-btn')
      ) {
        closeUnoEmotePicker();
      }
    });
  }

  el.unoDrawBtn.addEventListener('click', () => {
    if (el.unoDrawBtn.disabled) return;
    runUnoAction(() =>
      appState.unoActiveMode === 'online' ? unoOnlineClient.drawCard() : unoLocalRunner.drawCard()
    );
  });

  el.unoHandoffDialog.addEventListener('cancel', (e) => e.preventDefault());
  el.unoHandoffReveal.addEventListener('click', () => unoLocalRunner.revealHand());
  el.unoHandoffExit.addEventListener('click', () => returnToUnoSetup());
  el.unoSevenSwapCancel.addEventListener('click', () => el.unoSevenSwapDialog.close());
  el.unoSevenSwapDialog.addEventListener('close', () => {
    if (!el.unoSevenSwapDialog.open) unoSelectedSwap = null;
  });

  el.unoPlayDrawnBtn.addEventListener('click', () => {
    const state = appState.unoState;
    const viewer = state?.players.find((p) => p.id === state.viewerPlayerId);
    playUnoSelectedCard(viewer?.hand?.find((card) => card.id === state.drawnCardId));
  });

  el.unoKeepDrawnBtn.addEventListener('click', () => {
    runUnoAction(() =>
      appState.unoActiveMode === 'online'
        ? unoOnlineClient.resolveDrawn('keep')
        : unoLocalRunner.resolveDrawn('keep')
    );
  });

  el.unoCallBtn.addEventListener('click', () => {
    if (el.unoCallBtn.disabled) return;
    runUnoAction(() =>
      appState.unoActiveMode === 'online' ? unoOnlineClient.callUno() : unoLocalRunner.callUno()
    );
  });

  el.unoCatchBtn.addEventListener('click', () => {
    if (el.unoCatchBtn.disabled) return;
    const viewerId = appState.unoState?.viewerPlayerId;
    const vulnList = appState.unoState?.unoVulnerablePlayerIds || [];
    const targetId = vulnList.find((id) => id !== viewerId) || appState.unoState?.unoVulnerablePlayerId;
    runUnoAction(() =>
      appState.unoActiveMode === 'online'
        ? unoOnlineClient.catchUno(targetId)
        : unoLocalRunner.catchUno(targetId)
    );
  });

  el.unoColorModal.addEventListener('click', (e) => {
    const btn = e.target.closest('.uno-color-btn');
    if (!btn) return;
    triggerUnoColorPick(btn.dataset.color);
  });

  el.unoChallengeAcceptBtn.addEventListener('click', () => {
    runUnoAction(() =>
      appState.unoActiveMode === 'online'
        ? unoOnlineClient.respondChallenge('accept')
        : unoLocalRunner.respondChallenge('accept')
    );
  });

  el.unoChallengeBluffBtn.addEventListener('click', () => {
    runUnoAction(() =>
      appState.unoActiveMode === 'online'
        ? unoOnlineClient.respondChallenge('challenge')
        : unoLocalRunner.respondChallenge('challenge')
    );
  });

  el.unoChallengeStackBtn.addEventListener('click', () => {
    runUnoAction(() =>
      appState.unoActiveMode === 'online'
        ? unoOnlineClient.respondChallenge('stack')
        : unoLocalRunner.respondChallenge('stack')
    );
  });

  el.unoResultRematchBtn.addEventListener('click', async () => {
    hideAlert();
    const state = appState.unoState;
    if (!state) return;
    if (appState.unoActiveMode === 'online') {
      try {
        if (state.status === 'ROUND_OVER') {
          await unoOnlineClient.nextRound();
        } else {
          await unoOnlineClient.rematch();
          await unoOnlineClient.startGame();
        }
      } catch (err) {
        showAlert(err.message);
      }
    } else {
      el.unoResultModal.hidden = true;
      if (state.status === 'ROUND_OVER') {
        unoLocalRunner.nextRound();
      } else {
        appState.unoLastEventId = 0;
        unoLocalRunner.restart(true);
      }
    }
  });

  // Unified Room Chat events (all lobbies & online play stages)
  initDraggableChatFab();
  document.getElementById('room-voice-resume')?.addEventListener('click', () => voiceChat.resumePlayback());
  const emoteMenu = document.getElementById('room-chat-emote-menu');
  const emoteButtons = document.getElementById('room-chat-emotes');
  if (emoteButtons) {
    for (const [emoteId, label] of Object.entries(ROOM_EMOTES)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      renderRoomChatContent(button, { emoteId });
      button.addEventListener('click', async () => {
        const ctx = getActiveOnlineChatContext();
        if (!ctx) return;
        emoteMenu.open = false;
        emoteMenu.querySelector('summary').focus();
        try {
          if (!(await ctx.client.sendEmote(emoteId))?.ok) throw new Error('Emote belum terkirim. Cek koneksi room.');
        } catch (error) {
          showAlert(error.message);
        }
      });
      emoteButtons.append(button);
    }
  }
  window.addEventListener('resize', () => {
    syncChatFabToViewport();
    if (roomChatState.open) positionRoomChatFromFab();
  });
  window.addEventListener('orientationchange', () => {
    syncChatFabToViewport();
    if (roomChatState.open) positionRoomChatFromFab();
  });

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-room-chat-trigger]');
    if (!trigger) return;
    if (trigger.id === 'room-chat-fab' && Date.now() < roomChatState.suppressClickUntil) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    setRoomChatOpen(!roomChatState.open, { focusInput: !isMobileTouchViewport() });
  });

  if (el.roomChatCloseBtn) {
    el.roomChatCloseBtn.addEventListener('click', () => setRoomChatOpen(false));
  }

  if (el.roomChatToast) {
    el.roomChatToast.addEventListener('click', () => {
      setRoomChatOpen(true, { focusInput: !isMobileTouchViewport() });
    });
  }

  if (el.roomChatQuick) {
    el.roomChatQuick.addEventListener('click', (e) => {
      const chip = e.target.closest('.room-chat-chip');
      if (!chip || chip.disabled) return;
      submitRoomChatText(chip.dataset.quickChat || '');
    });
  }

  if (el.roomChatForm && el.roomChatInput) {
    el.roomChatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitRoomChatText(el.roomChatInput.value, { clearInput: true, source: 'drawer' });
    });
  }

  if (el.unoInlineChatForm && el.unoInlineChatInput) {
    el.unoInlineChatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitRoomChatText(el.unoInlineChatInput.value, { clearInput: true, source: 'inline' });
    });
  }

  // Keyboard Escape closes open nav/play/chat drawers or informational/result modals (never mandatory UNO decision modals)
  document.addEventListener('keydown', (e) => {
    if (el.soundSettings.open) return;
    if (e.key === 'Escape') {
      if (document.activeElement === el.roomChatInput || document.activeElement === el.unoInlineChatInput) {
        document.activeElement.blur();
      }
      if (el.mobileNavDrawer && !el.mobileNavDrawer.hidden) {
        closeMobileNavDrawer();
        return;
      }
      if (playMenuPairs.some(({ list }) => list.classList.contains('is-open'))) {
        closeAllPlayMenus();
        return;
      }
      if (roomChatState.open) {
        setRoomChatOpen(false);
        return;
      }
      if (!el.rulesModal.hidden) closeRulesModal();
      if (!el.surrenderModal.hidden) closeSurrenderModal();
      if (!el.resultModal.hidden) el.resultModal.hidden = true;
      if (!el.seqResultModal.hidden) el.seqResultModal.hidden = true;
      if (!el.unoResultModal.hidden) el.unoResultModal.hidden = true;
      const caturResModal = document.getElementById('catur-result-modal');
      const ludoResModal = document.getElementById('ludo-result-modal');
      const snakesResModal = document.getElementById('snakes-result-modal');
      if (caturResModal && !caturResModal.hidden) caturResModal.hidden = true;
      if (ludoResModal && !ludoResModal.hidden) ludoResModal.hidden = true;
      if (snakesResModal && !snakesResModal.hidden) snakesResModal.hidden = true;
      return;
    }

    const activeEl = document.activeElement;
    const isTypingInField = Boolean(
      activeEl &&
      (activeEl.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName))
    );
    const hasBlockingModal = Boolean(
      !el.rulesModal.hidden ||
      !el.surrenderModal.hidden ||
      (el.feedbackModal && !el.feedbackModal.hidden)
    );
    if (el.unoHandoffDialog.open || el.unoSevenSwapDialog.open) return;

    // Global Chat & Mic keyboard shortcuts for laptop/PC (T or / to open & type chat; M to toggle mic)
    if (!isTypingInField && !hasBlockingModal && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const chatCtx = getActiveOnlineChatContext();
      if (chatCtx && (e.key === 't' || e.key === 'T' || e.key === '/')) {
        e.preventDefault();
        setRoomChatOpen(true, { focusInput: true, forceFocus: true });
        return;
      }
      if (chatCtx && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        voiceChat.toggleMic();
        return;
      }
    }

    // Global UNO keyboard shortcuts (work anywhere in #view-uno-play without needing canvas focus!)
    if (
      appState.view === 'uno_play' &&
      !isTypingInField &&
      !hasBlockingModal &&
      el.unoColorModal.hidden &&
      el.unoChallengeModal.hidden &&
      el.unoResultModal.hidden &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      const k = e.key.toLowerCase();
      if (k === 'u' && e.target !== el.unoCanvas && el.unoCallBtn && !el.unoCallBtn.hidden && !el.unoCallBtn.disabled) {
        e.preventDefault();
        el.unoCallBtn.click();
        return;
      }
      if (k === 'c' && e.target !== el.unoCanvas && el.unoCatchBtn && !el.unoCatchBtn.hidden && !el.unoCatchBtn.disabled) {
        e.preventDefault();
        el.unoCatchBtn.click();
        return;
      }
      if (k === 'd' && el.unoDrawBtn && !el.unoDrawBtn.hidden && !el.unoDrawBtn.disabled) {
        e.preventDefault();
        el.unoDrawBtn.click();
        return;
      }
      if (k === 'p' && el.unoPlayDrawnBtn && !el.unoPlayDrawnBtn.hidden && !el.unoPlayDrawnBtn.disabled) {
        e.preventDefault();
        el.unoPlayDrawnBtn.click();
        return;
      }
      if (k === 'k' && el.unoKeepDrawnBtn && !el.unoKeepDrawnBtn.hidden && !el.unoKeepDrawnBtn.disabled) {
        e.preventDefault();
        el.unoKeepDrawnBtn.click();
        return;
      }
    }

    if (
      (e.code === 'Space' || e.key === ' ') &&
      (appState.view === 'ludo_play' || appState.view === 'snakes_play') &&
      el.rulesModal.hidden &&
      el.surrenderModal.hidden &&
      !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)
    ) {
      const sel = appState.view === 'ludo_play' ? '#view-ludo-play .pod-dice-btn:not(:disabled)' : '#view-snakes-play .pod-dice-btn:not(:disabled)';
      const rollBtn = document.querySelector(sel);
      if (rollBtn && !rollBtn.disabled) {
        e.preventDefault();
        rollBtn.click();
      }
      return;
    }

    if (appState.view === 'uno_play' && !el.unoColorModal.hidden) {
      const colorMap = { '1': 'red', '2': 'yellow', '3': 'green', '4': 'blue' };
      const chosen = colorMap[e.key];
      if (chosen) {
        e.preventDefault();
        triggerUnoColorPick(chosen);
      }
      return;
    }

    if (
      appState.view === 'play' &&
      el.rulesModal.hidden &&
      el.surrenderModal.hidden &&
      el.resultModal.hidden &&
      !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) &&
      (e.key === '1' || e.key === '2' || e.key === '3')
    ) {
      const btn = el.skillDock.querySelectorAll('.skill-btn')[Number(e.key) - 1];
      if (btn && !btn.disabled) {
        e.preventDefault();
        btn.click();
      }
    }
  });

  setupLandingChoreography();
  const scheduleLandingCardVisuals = () => {
    renderLandingCardVisuals(el.viewLanding);
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(scheduleLandingCardVisuals, { timeout: 600 });
  } else {
    setTimeout(scheduleLandingCardVisuals, 120);
  }
  document.fonts?.ready?.then?.(() => {
    renderLandingCardVisuals(el.viewLanding);
  });

  // Pause audio, game canvas RAF loops, and background polling when hidden/minimized (battery saver)
  const suspendBackgroundActivity = () => {
    sound.pauseForBackground();
    board.setPaused(true);
    sequenceGame.setPaused(true);
    unoCanvas.setPaused(true);
    caturModule?.setPaused(true);
    ludoModule?.setPaused(true);
    snakesModule?.setPaused(true);
    sambungKataModule?.setPaused(true);
    stopOnlineCountdown();
    stopUnoCountdown();
    memServerBrowser.stop(false);
    unoServerBrowser.stop(false);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushActiveGameSnapshots();
      suspendBackgroundActivity();
      return;
    }
    sound.resumeFromBackground();
    board.setPaused(appState.view !== 'play');
    sequenceGame.setPaused(appState.view !== 'seq_play');
    unoCanvas.setPaused(appState.view !== 'uno_play');
    caturModule?.setPaused(appState.view !== 'catur_play');
    ludoModule?.setPaused(appState.view !== 'ludo_play');
    snakesModule?.setPaused(appState.view !== 'snakes_play');
    sambungKataModule?.setPaused(appState.view !== 'sambung_play');
    if (appState.view === 'play') {
      requestAnimationFrame(() => board.forceResize());
      if (appState.activeMode === 'online' && appState.room) {
        renderOnlinePlay(appState.room, appState.playerIndex);
      }
    } else if (appState.view === 'uno_play') {
      requestAnimationFrame(() => unoCanvas.forceResize());
      if (appState.unoState) {
        renderUnoPlay(appState.unoState, appState.unoState.viewerPlayerId);
      }
    } else if (appState.view === 'seq_play') {
      requestAnimationFrame(() => sequenceGame.forceResize());
    } else if (appState.view === 'setup' && el.memBrowseStage && !el.memBrowseStage.hidden) {
      memServerBrowser.start();
    } else if (appState.view === 'uno_setup' && el.unoBrowseStage && !el.unoBrowseStage.hidden) {
      unoServerBrowser.start();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    flushActiveGameSnapshots();
    if (hasActiveUnfinishedGame()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  window.addEventListener('pagehide', () => {
    flushActiveGameSnapshots();
    suspendBackgroundActivity();
  });

  // Hardware Mobile Back Button (History API + popstate) with overlay closing & room auto-leave
  window.addEventListener('popstate', async (event) => {
    const keepCurrentHistoryGuard = () => {
      if (typeof window.history?.pushState === 'function') {
        window.history.pushState(
          {
            mejaNavIdx: navHistoryIndex,
            mejaView: appState.view,
            mejaSub: currentNavSub.subView,
            mejaCode: currentNavSub.code
          },
          '',
          buildHistoryUrl(appState.view, { subView: currentNavSub.subView, code: currentNavSub.code })
        );
      }
    };

    const incomingIdx = typeof event?.state?.mejaNavIdx === 'number' ? event.state.mejaNavIdx : Math.max(0, navHistoryIndex - 1);
    const targetView = event?.state?.mejaView || 'landing';
    const targetSub = event?.state?.mejaSub || '';
    const targetCode = event?.state?.mejaCode || '';

    if (el.surrenderModal && !el.surrenderModal.hidden) {
      closeSurrenderModal();
      keepCurrentHistoryGuard();
      return;
    }
    if (el.rulesModal && !el.rulesModal.hidden) {
      closeRulesModal();
      keepCurrentHistoryGuard();
      return;
    }
    if (el.feedbackModal && !el.feedbackModal.hidden) {
      closeFeedbackModal();
      keepCurrentHistoryGuard();
      return;
    }
    if (el.unoLobbyConfigPane?.classList.contains('is-mobile-popup-open')) {
      closeUnoLobbyConfigPopup();
      keepCurrentHistoryGuard();
      return;
    }
    if (el.mobileNavDrawer && !el.mobileNavDrawer.hidden) {
      closeMobileNavDrawer({ restoreFocus: false });
      keepCurrentHistoryGuard();
      return;
    }
    if (roomChatState.open) {
      setRoomChatOpen(false);
      keepCurrentHistoryGuard();
      return;
    }
    if (playMenuPairs.some(({ list }) => list.classList.contains('is-open'))) {
      closeAllPlayMenus();
      keepCurrentHistoryGuard();
      return;
    }

    const cur = appState.view;
    const sambungResultOpen = document.getElementById('sambung-result-modal');
    if ((cur === 'sambung_play' || cur === 'sambung_lobby') && sambungResultOpen && !sambungResultOpen.hidden) {
      keepCurrentHistoryGuard();
      return;
    }
    if (cur === 'property' || cur === 'property_play') {
      if (propertyModule?.isGamePlaying?.() && !window.confirm('Tinggalkan Meja Properti? Kursi Anda akan mengikuti masa tenggang meja.')) {
        keepCurrentHistoryGuard();
        return;
      }
      await cleanupActiveSessions();
      setView(targetView === 'landing' ? 'landing' : 'hub', { fromPopState: true });
      return;
    }
    if ((targetView === 'property' || targetView === 'property_play') && propertyReady) {
      await openPropertyTable();
      return;
    }
    if (cur === 'uno_play') {
      if (el.unoResultModal && !el.unoResultModal.hidden) {
        if (isOnlineHostExit('uno_exit')) {
          keepCurrentHistoryGuard();
          await unoOnlineClient.returnToLobby().catch((err) => showAlert(err.message));
        } else {
          await returnToUnoSetup({ fromPopState: true });
        }
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('uno_exit');
      }
      return;
    }
    if (cur === 'play') {
      if (el.resultModal && !el.resultModal.hidden) {
        if (isOnlineHostExit('memory_exit')) {
          keepCurrentHistoryGuard();
          await onlineClient.returnToLobby().catch((err) => showAlert(err.message));
        } else {
          await returnToMemorySetup({ fromPopState: true });
        }
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('memory_exit');
      }
      return;
    }
    if (cur === 'seq_play') {
      if (el.seqResultModal && !el.seqResultModal.hidden) {
        if (appState.seqRoom) {
          keepCurrentHistoryGuard();
          el.seqResultCatalogBtn.click();
          return;
        }
        sequenceGame.stop();
        clearSeqLocalSnapshot();
        setView('seq_setup', { fromPopState: true });
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('seq_exit');
      }
      return;
    }
    if (cur === 'seq_lobby') {
      await leaveSequenceRoom({ fromPopState: true });
      return;
    }
    if (cur === 'catur_play') {
      const caturModal = document.getElementById('catur-result-modal');
      if (caturModal && !caturModal.hidden) {
        if (isOnlineHostExit('catur_exit')) {
          keepCurrentHistoryGuard();
          await caturModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        } else {
          await caturModule?.exitToMenu();
        }
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('catur_exit');
      }
      return;
    }
    if (cur === 'ludo_play') {
      const ludoModal = document.getElementById('ludo-result-modal');
      if (ludoModal && !ludoModal.hidden) {
        if (isOnlineHostExit('ludo_exit')) {
          keepCurrentHistoryGuard();
          await ludoModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        } else {
          await ludoModule?.exitToMenu();
        }
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('ludo_exit');
      }
      return;
    }
    if (cur === 'snakes_play') {
      const snakesModal = document.getElementById('snakes-result-modal');
      if (snakesModal && !snakesModal.hidden) {
        if (isOnlineHostExit('snakes_exit')) {
          keepCurrentHistoryGuard();
          await snakesModule?.returnToLobby?.().catch((err) => showAlert(err.message));
        } else {
          await snakesModule?.exitToMenu();
        }
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('snakes_exit');
      }
      return;
    }
    if (cur === 'sambung_play') {
      const sambungModal = document.getElementById('sambung-result-modal');
      if (sambungModal && !sambungModal.hidden) {
        keepCurrentHistoryGuard();
      } else {
        keepCurrentHistoryGuard();
        openSurrenderModal('sambung_exit');
      }
      return;
    }

    navHistoryIndex = incomingIdx;

    if (targetView === 'servers' || (cur === 'servers' && targetView === 'hub')) {
      await cleanupActiveSessions();
      setView(targetView, { fromPopState: true });
      return;
    }
    if (cur === 'servers' && targetView === 'landing') {
      await returnToLanding('', { fromPopState: true });
      return;
    }

    if (cur === 'tournament') {
      const mod = await ensureTournamentModule();
      if (mod?.isInDetail?.()) {
        if (targetView === 'tournament' && targetSub === 'detail' && targetCode && targetCode !== mod.getCurrentCode?.()) {
          await mod.openByCode(targetCode, { fromPopState: true });
          return;
        }
        if (targetView === 'hub') {
          await cleanupActiveSessions();
          setView('hub', { fromPopState: true });
          return;
        }
        if (targetView === 'landing' && targetSub !== 'home') {
          await returnToLanding('', { fromPopState: true });
          return;
        }
        mod.showHomeFromPopState();
        currentNavSub = { subView: 'home', code: '' };
        return;
      }
      if (targetView === 'tournament' && targetSub === 'detail' && targetCode) {
        await mod.openByCode(targetCode, { fromPopState: true });
        return;
      }
      if (targetView === 'hub') {
        await cleanupActiveSessions();
        setView('hub', { fromPopState: true });
        return;
      }
      await returnToLanding('', { fromPopState: true });
      return;
    }

    if (cur === 'lobby') {
      const target = targetView === 'tournament' || targetView === 'hub' ? targetView : 'setup';
      await cleanupActiveSessions();
      if (target === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
      } else {
        setView(target, { fromPopState: true });
      }
      showAlert('Anda telah keluar dari room.', 'info', 2600);
      return;
    }
    if (cur === 'uno_lobby') {
      const target = targetView === 'tournament' || targetView === 'hub' ? targetView : 'uno_setup';
      await cleanupActiveSessions();
      if (target === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
      } else {
        setView(target, { fromPopState: true });
      }
      showAlert('Anda telah keluar dari room UNO.', 'info', 2600);
      return;
    }
    if (cur === 'catur_lobby') {
      const target = targetView === 'tournament' || targetView === 'hub' ? targetView : 'catur_setup';
      await cleanupActiveSessions();
      if (target === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
      } else {
        setView(target, { fromPopState: true });
      }
      showAlert('Anda telah keluar dari room Catur.', 'info', 2600);
      return;
    }
    if (cur === 'ludo_lobby') {
      const target = targetView === 'tournament' || targetView === 'hub' ? targetView : 'ludo_setup';
      await cleanupActiveSessions();
      if (target === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
      } else {
        setView(target, { fromPopState: true });
      }
      showAlert('Anda telah keluar dari room Ludo.', 'info', 2600);
      return;
    }
    if (cur === 'snakes_lobby') {
      const target = targetView === 'tournament' || targetView === 'hub' ? targetView : 'snakes_setup';
      await cleanupActiveSessions();
      if (target === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
      } else {
        setView(target, { fromPopState: true });
      }
      showAlert('Anda telah keluar dari room Ular Tangga.', 'info', 2600);
      return;
    }
    if (cur === 'sambung_lobby') {
      const target = targetView === 'tournament' || targetView === 'hub' ? targetView : 'sambung_setup';
      await cleanupActiveSessions();
      if (target === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
      } else {
        setView(target, { fromPopState: true });
      }
      showAlert('Anda telah keluar dari room Sambung Kata.', 'info', 2600);
      return;
    }

    if (
      cur === 'setup' ||
      cur === 'uno_setup' ||
      cur === 'seq_setup' ||
      cur === 'catur_setup' ||
      cur === 'ludo_setup' ||
      cur === 'snakes_setup' ||
      cur === 'sambung_setup'
    ) {
      await cleanupActiveSessions();
      if (targetView === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
        return;
      }
      const target = targetView === 'landing' ? 'landing' : 'hub';
      setView(target, { fromPopState: true });
      return;
    }
    if (cur === 'hub') {
      if (targetView === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
        return;
      }
      if (targetView.endsWith('_setup') || targetView === 'setup') {
        setView(targetView, { fromPopState: true });
        return;
      }
      await returnToLanding('', { fromPopState: true });
      return;
    }
    if (cur === 'landing') {
      if (targetView === 'hub' || targetView.endsWith('_setup') || targetView === 'setup') {
        setView(targetView, { fromPopState: true });
        return;
      }
      if (targetView === 'tournament') {
        const mod = await ensureTournamentModule();
        setView('tournament', { fromPopState: true });
        if (targetSub === 'detail' && targetCode) await mod.openByCode(targetCode, { fromPopState: true });
        else mod.showHomeFromPopState();
        return;
      }
    }
  });

  const reconnectWithRetry = async (joinFn, clearFn, onFail) => {
    if (el.loadingOverlay) {
      if (el.loadingTitle) el.loadingTitle.textContent = 'Menyambung kembali ke permainan...';
      el.loadingOverlay.hidden = false;
    }
    try {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await joinFn();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (err?.statusCode === 404 || err?.statusCode === 401 || err?.statusCode === 403) {
            throw err;
          }
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          }
        }
      }
      if (lastErr) throw lastErr;
    } catch (error) {
      if ([401, 403, 404, 410].includes(error?.statusCode)) clearFn();
      onFail();
      showAlert('Sesi permainan belum bisa disambung. Coba muat ulang atau masuk lagi dengan kode room.');
    } finally {
      if (el.loadingOverlay) el.loadingOverlay.hidden = true;
    }
  };

  const tryReconnectOnlineSession = (expectedCode = null) => {
    const matchesCode = (code) => !expectedCode || String(code || '').toUpperCase() === expectedCode;

    const savedSequence = sequenceOnlineClient.loadSession();
    if (savedSequence?.code && savedSequence.playerId && savedSequence.playerToken && matchesCode(savedSequence.code)) {
      reconnectWithRetry(
        () => sequenceOnlineClient.joinRoom(savedSequence),
        () => sequenceOnlineClient.clearSession(),
        () => setView('seq_setup')
      );
      return true;
    }

    const savedUno = unoOnlineClient.loadSession();
    if (savedUno && savedUno.code && savedUno.playerId && savedUno.playerToken && matchesCode(savedUno.code)) {
      appState.unoActiveMode = 'online';
      reconnectWithRetry(
        () =>
          unoOnlineClient.joinRoom({
            code: savedUno.code,
            playerId: savedUno.playerId,
            playerToken: savedUno.playerToken,
            expectedGameId: UNO_GAME_ID
          }),
        () => unoOnlineClient.clearSession(),
        () => {
          appState.unoActiveMode = 'solo';
          setView('uno_setup', { replaceHistory: true });
        }
      );
      return true;
    }

    const boardSavedSpecs = [
      { key: 'catur-kayu-online-session', ensure: ensureCaturModule },
      { key: 'ludo-kayu-online-session', ensure: ensureLudoModule },
      { key: 'ular-tangga-online-session', ensure: ensureSnakesModule },
      { key: 'sambung-kata-online-session', ensure: ensureSambungKataModule }
    ];
    for (const spec of boardSavedSpecs) {
      const savedBoard = readJsonStorage(spec.key);
      if (savedBoard && savedBoard.code && savedBoard.playerId && savedBoard.playerToken && matchesCode(savedBoard.code)) {
        spec.ensure().then((mod) => {
          const client = mod?.onlineClient;
          if (!client) return;
          reconnectWithRetry(
            () =>
              client.joinRoom({
                code: savedBoard.code,
                playerId: savedBoard.playerId,
                playerToken: savedBoard.playerToken
              }),
            () => client.clearSession(),
            () => mod.openSetup('online_join')
          );
        });
        return true;
      }
    }

    const saved = onlineClient.loadSession();
    if (
      saved &&
      saved.code &&
      saved.playerId &&
      (!saved.gameId || saved.gameId === MEJA_MEMORI_GAME_ID) &&
      matchesCode(saved.code)
    ) {
      appState.activeMode = 'online';
      reconnectWithRetry(
        () =>
          onlineClient.joinRoom({
            code: saved.code,
            playerId: saved.playerId,
            playerToken: saved.playerToken || null,
            expectedGameId: MEJA_MEMORI_GAME_ID
          }),
        () => onlineClient.clearSession(),
        () => {
          appState.activeMode = 'solo';
          setView('setup', { replaceHistory: true });
        }
      );
      return true;
    }

    return false;
  };

  // Initial route resolution (validates gameId so room codes never cross into the wrong game)
  const params = new URLSearchParams(window.location.search);
  const invitedTournament = params.get('tournament');
  if (invitedTournament) {
    const cleanTournamentCode = sanitizeRoomCode(invitedTournament);
    ensureTournamentModule().then((mod) => {
      if (!cleanTournamentCode) {
        mod?.openHome({ replaceHistory: true });
        showAlert('Kode turnamen di tautan tidak valid.');
        return;
      }
      const magicToken = sanitizeInputText(params.get('magic') || '', 96);
      const claimToken = sanitizeInputText(params.get('claim') || '', 96);
      const surveyToken = sanitizeInputText(params.get('survey') || '', 96);
      if (magicToken || claimToken || surveyToken) {
        const cleanedUrl = `${window.location.pathname}?tournament=${encodeURIComponent(cleanTournamentCode)}`;
        window.history.replaceState({}, '', cleanedUrl);
      }
      // Seed history index 0 as tournament home so pressing Back goes to Tournament List first
      syncViewHistory('tournament', 'tournament', { replaceHistory: true, subView: 'home', code: '' });
      if (typeof mod?.openWithDeepLink === 'function') {
        mod.openWithDeepLink({
          code: cleanTournamentCode,
          magicToken,
          claimToken,
          surveyToken
        });
      } else {
        mod?.openByCode(cleanTournamentCode);
      }
    });
    return;
  }

  if (params.get('admin') === 'turnamen') {
    ensureTournamentModule().then((mod) => {
      mod?.openAdmin({ replaceHistory: true });
    });
    return;
  }

  const invitedCode = params.get('room');
  const invitedGame = sanitizeInputText(params.get('game') || '', 32)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '');

  if (!invitedCode && !invitedGame) {
    switch (params.get('main')) {
      case 'meja-memori': return openMemoryLobbySolo();
      case 'urut-kilat': return openSequenceDesk();
      case 'sambung-kata': return openSambungKataLobby('solo');
      case 'catur': return openCaturLobby('solo');
      case 'ludo-kayu': return openLudoLobby('solo');
      case 'ular-tangga': return openSnakesLobby('solo');
      case 'uno-klasik':
        appState.unoVariant = 'classic';
        return openUnoLobby('solo');
      case 'uno-no-mercy':
        appState.unoVariant = 'no_mercy';
        return openUnoLobby('solo');
    }
    const publicView = params.get('view') || initialHistoryView;
    if (publicView === 'hub' || publicView === 'servers') {
      setView(publicView, { replaceHistory: true });
      return;
    }
    if (publicView === 'tournament') {
      setView('tournament', { replaceHistory: true });
      ensureTournamentModule()
        .then(mod => mod?.openHome({ replaceHistory: true }))
        .catch(() => showAlert('Halaman turnamen belum bisa dimuat. Coba muat ulang.'));
      return;
    }
  }

  if (invitedGame === 'meja-properti') {
    setView('landing', { replaceHistory: true });
    return;
  }

  if (!invitedCode && invitedGame) {
    switch (invitedGame) {
      case 'meja-memori': return openMemoryJoinRoom();
      case 'uno-klasik':
        appState.unoVariant = 'classic';
        return openUnoLobby('online_join');
      case 'uno-no-mercy':
        appState.unoVariant = 'no_mercy';
        return openUnoLobby('online_join');
      case 'catur': return openCaturLobby('online_join');
      case 'ludo-kayu': return openLudoLobby('online_join');
      case 'ular-tangga': return openSnakesLobby('online_join');
      case 'sambung-kata': return openSambungKataLobby('online_join');
      case 'urut-kilat': return openSequenceDesk();
    }
  }

  if (invitedCode) {
    const cleanCode = sanitizeRoomCode(invitedCode);
    if (!cleanCode) {
      setView('hub');
      showAlert('Kode room di tautan tidak valid.');
      return;
    }

    // If user refreshed while already inside this exact online room, reconnect directly!
    if (tryReconnectOnlineSession(cleanCode)) {
      syncViewHistory(appState.view, appState.view, { replaceHistory: true });
      return;
    }

    if (invitedGame === UNO_GAME_ID) {
      switchUnoSetupMode('online_join');
      el.unoInputRoomCode.value = cleanCode;
      setView('uno_setup');
      el.unoInputGuestName.focus();

      unoOnlineClient
        .fetchRoomInfo(cleanCode)
        .then((info) => {
          if (info && info.gameId && info.gameId !== UNO_GAME_ID) {
            el.unoInputRoomCode.value = '';
            setView('hub');
            showAlert(`Kode room ${cleanCode} adalah room untuk ${info.gameName || info.gameId}, bukan UNO Klasik.`);
            return;
          }
          if (info) {
            showAlert(
              `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
              'info',
              6000
            );
          }
        })
        .catch((err) => showAlert(err.message));
      return;
    }

    if (invitedGame === URUT_KILAT_GAME_ID) {
      appState.seqMode = 'online';
      el.seqJoinCode.value = cleanCode;
      refreshSeqSetupDisplays();
      setView('seq_setup');
      el.seqP1Name.focus();
      return;
    }

    if (
      invitedGame === CATUR_GAME_ID ||
      invitedGame === LUDO_GAME_ID ||
      invitedGame === SNAKES_GAME_ID ||
      invitedGame === SAMBUNG_KATA_GAME_ID
    ) {
      const loaderMap = {
        [CATUR_GAME_ID]: { ensure: ensureCaturModule, label: 'Catur Kayu' },
        [LUDO_GAME_ID]: { ensure: ensureLudoModule, label: 'Ludo Kayu' },
        [SNAKES_GAME_ID]: { ensure: ensureSnakesModule, label: 'Ular Tangga Klasik' },
        [SAMBUNG_KATA_GAME_ID]: { ensure: ensureSambungKataModule, label: 'Sambung Kata' }
      };
      const target = loaderMap[invitedGame];
      target?.ensure().then((mod) => {
        mod?.prefillJoinCode(cleanCode);
        mod?.onlineClient
          ?.fetchRoomInfo(cleanCode)
          .then((info) => {
            if (info && info.gameId && info.gameId !== invitedGame) {
              setView('hub');
              showAlert(`Kode room ${cleanCode} adalah room untuk ${info.gameName || info.gameId}, bukan ${target.label}.`);
              return;
            }
            if (info) {
              showAlert(
                `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
                'info',
                6000
              );
            }
          })
          .catch((err) => showAlert(err.message));
      });
      return;
    }

    if (invitedGame && invitedGame !== MEJA_MEMORI_GAME_ID) {
      setView('hub');
      showAlert(
        `Link room ${cleanCode} terdaftar untuk permainan "${invitedGame}", bukan Meja Memori. Pilih permainan yang sesuai di Arena Pilih Game.`
      );
      return;
    }

    switchSetupMode('online_join');
    el.inputRoomCode.value = cleanCode;
    setView('setup');
    el.inputGuestName.focus();

    onlineClient
      .fetchRoomInfo(cleanCode)
      .then(async (info) => {
        if (!invitedGame && info && info.gameId === UNO_GAME_ID) {
          switchUnoSetupMode('online_join');
          el.unoInputRoomCode.value = cleanCode;
          setView('uno_setup');
          el.unoInputGuestName.focus();
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
          return;
        }
        if (!invitedGame && info && info.gameId === CATUR_GAME_ID) {
          const mod = await ensureCaturModule();
          mod?.prefillJoinCode(cleanCode);
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
          return;
        }
        if (!invitedGame && info && info.gameId === LUDO_GAME_ID) {
          const mod = await ensureLudoModule();
          mod?.prefillJoinCode(cleanCode);
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
          return;
        }
        if (!invitedGame && info && info.gameId === SNAKES_GAME_ID) {
          const mod = await ensureSnakesModule();
          mod?.prefillJoinCode(cleanCode);
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
          return;
        }
        if (!invitedGame && info && info.gameId === SAMBUNG_KATA_GAME_ID) {
          const mod = await ensureSambungKataModule();
          mod?.prefillJoinCode(cleanCode);
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
          return;
        }
        if (!invitedGame && info && info.gameId === 'meja-properti' && propertyReady) {
          await openPropertyTable({ tab: 'join', initialCode: cleanCode });
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
          return;
        }
        if (info && info.gameId && info.gameId !== MEJA_MEMORI_GAME_ID) {
          el.inputRoomCode.value = '';
          setView('hub');
          showAlert(
            `Kode room ${cleanCode} adalah room untuk ${info.gameName || info.gameId}, bukan Meja Memori.`
          );
          return;
        }
        if (info) {
          showAlert(
            `Room ${info.code} (${info.gameName}) ditemukan (${info.playerCount}/${info.maxPlayers} pemain). Isi nama Anda untuk bergabung.`,
            'info',
            6000
          );
        }
      })
      .catch((err) => {
        showAlert(err.message);
      });
  } else {
    const restoredLocal =
      restoreUnoSoloSnapshot() ||
      restoreMemLocalSnapshot() ||
      restoreSeqLocalSnapshot();

    if (restoredLocal) {
      syncViewHistory(appState.view, appState.view, { replaceHistory: true });
      return;
    }

    const boardSnapSpecs = [
      { key: 'catur-kayu-local-snapshot', ensure: ensureCaturModule },
      { key: 'ludo-kayu-local-snapshot', ensure: ensureLudoModule },
      { key: 'ular-tangga-local-snapshot', ensure: ensureSnakesModule },
      { key: 'sambung-kata-local-snapshot', ensure: ensureSambungKataModule }
    ];
    const pendingSnap = boardSnapSpecs.find((s) => Boolean(readJsonStorage(s.key)));
    if (pendingSnap) {
      setView('landing', { replaceHistory: true });
      pendingSnap.ensure().then((mod) => {
        if (mod?.restoreLocalSnapshot?.()) {
          syncViewHistory(appState.view, appState.view, { replaceHistory: true });
        }
      });
      return;
    }

    if (!tryReconnectOnlineSession(null)) {
      const setupLoaders = {
        catur_setup: ensureCaturModule,
        ludo_setup: ensureLudoModule,
        snakes_setup: ensureSnakesModule,
        sambung_setup: ensureSambungKataModule
      };
      if (Object.hasOwn(setupLoaders, initialHistoryView)) {
        setView(initialHistoryView, { replaceHistory: true });
        setupLoaders[initialHistoryView]()
          .catch(() => showAlert('Pengaturan permainan belum bisa dimuat. Coba muat ulang.'));
        return;
      }
      if (['setup', 'uno_setup', 'seq_setup'].includes(initialHistoryView)) {
        setView(initialHistoryView, { replaceHistory: true });
        return;
      }
      setView('landing', { replaceHistory: true });
      const params = new URLSearchParams(window.location.search || '');
      if (params.get('admin') === 'masukan') {
        openFeedbackModal('owner');
      }
    }
  }
  syncViewHistory(appState.view, appState.view, { replaceHistory: true });
}

init();
initializePropertyCatalog();

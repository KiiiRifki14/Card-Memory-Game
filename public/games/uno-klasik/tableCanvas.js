import { getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import {
  drawColorShapeGlyph,
  drawUnoCardBack,
  drawUnoCardFace,
  getActiveColorDisplay
} from './cards.js?v=36';

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function easeOutCubic(t) {
  const c = Math.max(0, Math.min(1, t));
  return 1 - (1 - c) ** 3;
}

function easeOutBack(t) {
  const c = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (c - 1) ** 3 + c1 * (c - 1) ** 2;
}

function formatShortCard(card) {
  if (!card) return 'KARTU';
  const colorMap = { red: 'MERAH', yellow: 'KUNING', green: 'HIJAU', blue: 'BIRU', wild: 'WILD' };
  const valMap = {
    skip: 'SKIP',
    reverse: 'REVERSE',
    draw2: '+2',
    wild: 'WILD',
    wild4: 'WILD +4',
    wild6: 'WILD +6',
    wild8: 'WILD +8',
    wild10: 'WILD +10',
    wild25: 'WILD +25'
  };
  const v = valMap[card.value] || String(card.value).toUpperCase();
  if (card.color === 'wild') return v;
  return `${colorMap[card.color] || ''} ${v}`.trim();
}

const UNO_EMOTE_CATALOG = {
  mock: { face: '😜', img: '/assets/emotes/mock.webp', text: 'Wleee!', bg: '#FFF8EA', border: '#E8A825', ink: '#2B1A0F' },
  laugh: { face: '😂', img: '/assets/emotes/laugh.webp', text: 'Hahaha!', bg: '#FFF8EA', border: '#F5B83D', ink: '#2B1A0F' },
  smug: { face: '😎', img: '/assets/emotes/smug.webp', text: 'Santai~', bg: '#F2F7FC', border: '#225D94', ink: '#1B3B5A' },
  sweat: { face: '😅', img: '/assets/emotes/sweat.webp', text: 'Gawat!', bg: '#F2F7FC', border: '#2E73B0', ink: '#1B3B5A' },
  angry: { face: '😤', img: '/assets/emotes/angry.webp', text: 'Awas Ya!', bg: '#FFF1EE', border: '#C8362B', ink: '#6E1C16' },
  clap: { face: '✨', img: '/assets/emotes/clap.webp', text: 'GG!', bg: '#EEF9F2', border: '#1E7A46', ink: '#144F2E' },
  cry: { face: '😭', img: '/assets/emotes/cry.webp', text: 'Hiks!', bg: '#F2F7FC', border: '#3876AE', ink: '#1B3B5A' },
  gloom: { face: '😞', img: '/assets/emotes/gloom.webp', text: 'Pasrah...', bg: '#F4F1EC', border: '#6A5B4B', ink: '#2B1A0F' },
  star: { face: '🤩', img: '/assets/emotes/star.webp', text: 'Mantap!', bg: '#FFF9E8', border: '#D99418', ink: '#3D2412' }
};

export class UnoTableCanvas {
  constructor(canvas, { onPlayCard, onDrawClick, onScrollHand, onShortcut, onDealTick, onRevealTick, onRevealHit, onHoverCard, onInvalidCard } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPlayCard = onPlayCard;
    this.onDrawClick = onDrawClick;
    this.onScrollHand = onScrollHand;
    this.onShortcut = onShortcut;
    this.onDealTick = onDealTick;
    this.onRevealTick = onRevealTick;
    this.onRevealHit = onRevealHit;
    this.onHoverCard = onHoverCard;
    this.onInvalidCard = onInvalidCard;

    this.state = null;
    this.viewerId = null;

    this.width = 960;
    this.height = 540;
    this.dpr = window.devicePixelRatio || 1;
    this.reducedMotion = false;

    this.setReducedMotion = (flag) => {
      this.reducedMotion = Boolean(flag);
      this._dirty = true;
    };

    this.handScrollOffset = 0;
    this.selectedCardIndex = 0;
    this.hoverHandIndex = -1;
    this.hoverDrawPile = false;
    this.showFocusRing = false;

    this.handHitBoxes = [];
    this.handAreaBox = null;
    this.handPageStep = 12;
    this.handScrollSlidePx = 0;
    this.handDragOffsetPx = 0;
    this.handGesture = null;
    this.touchPeekIndex = -1;
    this.activeDraggedCard = null;
    this.dragReturnCard = null;
    this.drawHitBox = null;
    this.scrollLeftBox = null;
    this.scrollRightBox = null;

    // Animation state
    this.spinAngle = 0;
    this.spinBoost = 0;
    this.reverseFlash = 0;
    this.discardBump = 0;
    this.drawBump = 0;
    this.pulseClock = 0;
    this.lastProcessedEventId = 0;
    this.lastHandCardPositions = new Map();
    this.emoteImageCache = new Map();
    this.seatAnchors = new Map();
    this.flights = [];
    this.handTransfers = [];
    this.ripples = [];
    this.seatEffects = new Map();
    this.emoteBubbles = new Map();
    this.centerBanner = null;
    this.revealStrip = null;
    this.viewerHandSwapFlashUntil = 0;
    this.viewerHandSwapLabel = '';
    this.newlyDrawnCardId = null;
    this.newlyDrawnUntil = 0;
    this.dealRevealCounts = null;
    this.dealEndsAt = 0;
    this.lastDealTickAt = 0;
    this.turnCooldownSeatId = null;
    this.turnCooldownEndsAt = 0;
    this.turnCooldownDurationMs = 0;

    this._dirty = true;
    this.lastFrameTime = performance.now();
    this._lastIdleDrawAt = 0;
    this.rafId = null;
    this.paused = true;
    this.feltPattern = this._buildFeltPattern();

    this._bindEvents();
    this._resize();
  }

  _buildFeltPattern() {
    const off = document.createElement('canvas');
    off.width = 96;
    off.height = 96;
    const octx = off.getContext('2d');
    octx.fillStyle = '#1F4D36';
    octx.fillRect(0, 0, 96, 96);
    octx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    for (let i = 0; i < 160; i += 1) {
      const px = (i * 37) % 96;
      const py = (i * 61) % 96;
      octx.fillRect(px, py, 1.5, 1.5);
    }
    return this.ctx.createPattern(off, 'repeat');
  }

  _resize() {
    if (!this.canvas) return;
    const parent = this.canvas.parentElement;
    const rawW = parent ? parent.clientWidth || parent.getBoundingClientRect().width : this.canvas.clientWidth;
    const rawH = parent ? parent.clientHeight || parent.getBoundingClientRect().height : this.canvas.clientHeight;
    const nextW = Math.max(240, Math.floor(rawW || 960));
    const nextH = Math.max(220, Math.floor(rawH || 540));
    const nextDpr = Math.min(2, window.devicePixelRatio || 1);

    this.width = nextW;
    this.height = nextH;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextW * nextDpr);
    this.canvas.height = Math.round(nextH * nextDpr);
    this._dirty = true;
  }

  forceResize() {
    this._resize();
    this._draw(performance.now());
  }

  _computeTableMetrics(state) {
    const isMobilePortrait = this.width < 620;
    const isCompactLandscape = this.height <= 490 && !isMobilePortrait;
    const isMobile = isMobilePortrait || isCompactLandscape;
    const centerCardH = isCompactLandscape
      ? Math.max(66, Math.min(96, Math.round(this.height * 0.27)))
      : isMobilePortrait
        ? Math.max(82, Math.min(112, this.height * 0.215))
        : Math.max(106, Math.min(168, this.height * 0.25));
    const centerCardW = Math.round(centerCardH * 0.68);
    const centerX = this.width / 2;
    const centerY = isCompactLandscape
      ? this.height * 0.42
      : isMobilePortrait
        ? this.height * 0.41
        : this.height * 0.45;
    const gap = isCompactLandscape ? Math.max(12, centerCardW * 0.28) : Math.max(18, centerCardW * 0.34);
    const drawX = centerX - centerCardW - gap / 2;
    const discardX = centerX + gap / 2;
    const pileY = centerY - centerCardH / 2 - (isCompactLandscape ? 4 : 6);
    const ringR = isCompactLandscape
      ? Math.max(centerCardH * 0.88, Math.min(this.width, this.height) * 0.23)
      : Math.max(centerCardH * 0.96, Math.min(this.width, this.height) * 0.22);

    const handCardH = isCompactLandscape
      ? Math.max(70, Math.min(104, Math.round(this.height * 0.29)))
      : isMobilePortrait
        ? Math.max(90, Math.min(124, this.height * 0.245))
        : Math.max(114, Math.min(172, this.height * 0.265));
    const handCardW = Math.round(handCardH * 0.68);
    const handBottomInset = isCompactLandscape ? 14 : isMobilePortrait ? 22 : Math.max(30, Math.round(this.height * 0.055));
    const topSeatY = isCompactLandscape
      ? Math.max(18, Math.round(this.height * 0.08))
      : Math.max(58, Math.round(this.height * 0.092));
    const sideSeatX = isCompactLandscape
      ? Math.max(52, Math.round(this.width * 0.068))
      : Math.max(118, Math.round(this.width * 0.1));
    const sideSeatY = isCompactLandscape ? this.height * 0.54 : this.height * 0.49;

    const anchors = new Map();
    if (state?.players?.length) {
      const viewerId = this.viewerId || state.players[0].id;
      anchors.set(viewerId, {
        x: centerX,
        y: this.height - handCardH * 0.56 - handBottomInset,
        isViewer: true
      });

      const opponents = this._getRelativeOpponents(state);
      const topW = isCompactLandscape ? 168 : 260;
      const sideW = isCompactLandscape ? 142 : 210;
      if (isMobilePortrait) {
        const segW = (this.width - 12) / Math.max(1, opponents.length);
        opponents.forEach((opp, i) => {
          anchors.set(opp.player.id, {
            x: 6 + segW * (i + 0.5),
            y: 38,
            maxW: segW - 6,
            compact: true,
            slot: 'mobile_top'
          });
        });
      } else if (opponents.length === 1) {
        anchors.set(opponents[0].player.id, { x: centerX, y: topSeatY, maxW: topW, compact: isCompactLandscape, slot: 'top' });
      } else if (opponents.length === 2) {
        anchors.set(opponents[0].player.id, { x: sideSeatX, y: sideSeatY, maxW: sideW, compact: isCompactLandscape, slot: 'left' });
        anchors.set(opponents[1].player.id, { x: this.width - sideSeatX, y: sideSeatY, maxW: sideW, compact: isCompactLandscape, slot: 'right' });
      } else if (opponents.length === 3) {
        anchors.set(opponents[0].player.id, { x: sideSeatX, y: sideSeatY, maxW: sideW, compact: isCompactLandscape, slot: 'left' });
        anchors.set(opponents[1].player.id, { x: centerX, y: topSeatY, maxW: topW, compact: isCompactLandscape, slot: 'top' });
        anchors.set(opponents[2].player.id, { x: this.width - sideSeatX, y: sideSeatY, maxW: sideW, compact: isCompactLandscape, slot: 'right' });
      } else if (opponents.length === 4) {
        anchors.set(opponents[0].player.id, { x: sideSeatX, y: sideSeatY, maxW: sideW - 10, compact: isCompactLandscape, slot: 'left' });
        anchors.set(opponents[1].player.id, { x: centerX - this.width * 0.19, y: topSeatY, maxW: topW - 20, compact: isCompactLandscape, slot: 'top_left' });
        anchors.set(opponents[2].player.id, { x: centerX + this.width * 0.19, y: topSeatY, maxW: topW - 20, compact: isCompactLandscape, slot: 'top_right' });
        anchors.set(opponents[3].player.id, { x: this.width - sideSeatX, y: sideSeatY, maxW: sideW - 10, compact: isCompactLandscape, slot: 'right' });
      } else if (opponents.length >= 5) {
        anchors.set(opponents[0].player.id, { x: sideSeatX, y: sideSeatY, maxW: sideW - 14, compact: isCompactLandscape, slot: 'left' });
        anchors.set(opponents[1].player.id, { x: centerX - this.width * 0.25, y: topSeatY, maxW: topW - 32, compact: isCompactLandscape, slot: 'top_left' });
        anchors.set(opponents[2].player.id, { x: centerX, y: topSeatY, maxW: topW - 32, compact: isCompactLandscape, slot: 'top' });
        anchors.set(opponents[3].player.id, { x: centerX + this.width * 0.25, y: topSeatY, maxW: topW - 32, compact: isCompactLandscape, slot: 'top_right' });
        anchors.set(opponents[4].player.id, { x: this.width - sideSeatX, y: sideSeatY, maxW: sideW - 14, compact: isCompactLandscape, slot: 'right' });
      }
    }

    return {
      isMobile,
      isMobilePortrait,
      isCompactLandscape,
      centerX,
      centerY,
      centerCardW,
      centerCardH,
      drawX,
      discardX,
      pileY,
      ringR,
      handCardW,
      handCardH,
      handBottomInset,
      topSeatY,
      sideSeatX,
      anchors
    };
  }

  setState(state, viewerId) {
    const prevState = this.state;
    const prevHand = this._getViewerHand(prevState);
    const prevHandIds = new Set(prevHand.map((c) => c.id));
    const prevHandLen = prevHand.length;

    this.state = state;
    this.viewerId = viewerId || state?.viewerPlayerId || (state?.handoffPending ? state.currentPlayerId : state?.players?.[0]?.id) || null;

    if (state?.handoffPending) {
      this.handHitBoxes = [];
      this.activeDraggedCard = null;
      this.dragReturnCard = null;
      this.touchPeekIndex = -1;
      this.newlyDrawnCardId = null;
    }

    if (state && state.turnRemainingMs > 0 && !state.pendingPenaltyActive) {
      this.turnCooldownSeatId = state.currentPlayerId || null;
      this.turnCooldownEndsAt = performance.now() + state.turnRemainingMs;
      this.turnCooldownDurationMs =
        state.turnDurationMs ||
        (state.config?.turnSeconds ? state.config.turnSeconds * 1000 : state.turnRemainingMs);
    } else {
      this.turnCooldownSeatId = null;
      this.turnCooldownEndsAt = 0;
      this.turnCooldownDurationMs = 0;
    }

    const hand = this._getViewerHand(state);
    if (hand.length === 0) {
      this.selectedCardIndex = 0;
      this.handScrollOffset = 0;
    } else {
      if (this.selectedCardIndex >= hand.length) {
        this.selectedCardIndex = hand.length - 1;
      }
      if (hand.length < prevHandLen) {
        this.handScrollOffset = Math.max(0, Math.min(this.handScrollOffset, Math.max(0, hand.length - 1)));
      }
    }

    // Detect newly added card in viewer hand for shimmer highlight
    if (prevState && !prevState.handoffPending && hand.length > prevHandLen) {
      const added = hand.find((c) => !prevHandIds.has(c.id));
      if (added) {
        this.newlyDrawnCardId = added.id;
        this.newlyDrawnUntil = performance.now() + 1400;
      }
    }

    // Trigger animations on new game events
    if (!state) {
      this.flights = [];
      this.handTransfers = [];
      this.ripples = [];
      this.seatEffects.clear();
      this.emoteBubbles.clear();
      this.centerBanner = null;
      this.revealStrip = null;
      this.viewerHandSwapFlashUntil = 0;
      this.viewerHandSwapLabel = '';
      this.dealRevealCounts = null;
      this.dealEndsAt = 0;
      this.lastProcessedEventId = 0;
    } else {
      const ev = state.lastEvent;
      if (ev && ev.id && ev.id !== this.lastProcessedEventId) {
        const openerEvents = new Set([
          'round_start',
          'opener_wild',
          'opener_skip',
          'opener_reverse',
          'opener_draw2',
          'opener_draw2_stack'
        ]);
        const isNewRound = !prevState || prevState.roundNumber !== state.roundNumber || openerEvents.has(ev.type);
        this.lastProcessedEventId = ev.id;
        if (isNewRound && openerEvents.has(ev.type)) {
          this.flights = [];
          this.handTransfers = [];
          this.ripples = [];
          this.seatEffects.clear();
          this.centerBanner = null;
          this.revealStrip = null;
          this.viewerHandSwapFlashUntil = 0;
          this.viewerHandSwapLabel = '';
          const dealDelay = this._startDealingAnimation(state);
          this._triggerEventAnimations(ev, prevState, state, dealDelay);
        } else {
          this._triggerEventAnimations(ev, prevState, state, 0);
        }
      }
    }

    this._dirty = true;
  }

  _getPlayerName(state, playerId) {
    if (!playerId || !state?.players) return 'Pemain';
    if (playerId === this.viewerId) return 'Anda';
    const p = state.players.find((pl) => pl.id === playerId);
    return p?.name || 'Pemain';
  }

  _spawnPlayFlight(now, state, actorId, card, metrics) {
    if (!card || this.reducedMotion) return;
    const isViewer = actorId === this.viewerId;
    const cachedPos = isViewer ? this.lastHandCardPositions.get(card.id) : null;
    const seat = metrics.anchors.get(actorId);
    const fromX = cachedPos
      ? cachedPos.x + cachedPos.w / 2
      : seat
        ? seat.x
        : metrics.centerX;
    const fromY = cachedPos
      ? cachedPos.y + cachedPos.h / 2
      : seat
        ? seat.y
        : metrics.height - 60;

    const toX = metrics.discardX + metrics.centerCardW / 2;
    const toY = metrics.pileY + metrics.centerCardH / 2;
    const colorInfo = getActiveColorDisplay(card.color === 'wild' ? state.activeColor : card.color);

    this.flights.push({
      kind: 'play',
      card,
      faceUp: true,
      fromX,
      fromY,
      toX,
      toY,
      cardW: metrics.centerCardW,
      cardH: metrics.centerCardH,
      startTime: now,
      duration: isViewer ? 340 : 410,
      startRot: isViewer ? -0.1 : 0.16,
      endRot: 0,
      arcHeight: isViewer ? 42 : 34,
      impactColor: colorInfo.fill,
      hideTopCardId: card.id,
      landed: false
    });
  }

  _spawnDrawFlights(
    now,
    targetId,
    count,
    metrics,
    { duration = 560, stepMs = null, startOffsetMs = 0, maxCards = 10 } = {}
  ) {
    if (this.reducedMotion) return;
    const seat = metrics.anchors.get(targetId);
    if (!seat) return;
    const fromX = metrics.drawX + metrics.centerCardW / 2;
    const fromY = metrics.pileY + metrics.centerCardH / 2;
    const clamped = Math.max(1, Math.min(maxCards, count || 1));
    const stagger = stepMs !== null ? stepMs : clamped > 6 ? 125 : 155;

    for (let i = 0; i < clamped; i += 1) {
      const spreadX = clamped > 1 ? (i - (clamped - 1) / 2) * 12 : 0;
      this.flights.push({
        kind: 'draw',
        card: null,
        faceUp: false,
        fromX,
        fromY,
        toX: seat.x + spreadX,
        toY: seat.y,
        cardW: metrics.centerCardW * (seat.isViewer ? 0.96 : 0.72),
        cardH: metrics.centerCardH * (seat.isViewer ? 0.96 : 0.72),
        startTime: now + startOffsetMs + i * stagger,
        duration,
        startRot: -0.06,
        endRot: (i - (clamped - 1) / 2) * 0.08,
        arcHeight: 46,
        impactColor: '#F5B83D',
        hideTopCardId: null,
        landed: false
      });
    }
    this.drawBump = 1;
  }

  _spawnHandTransfer(
    now,
    fromId,
    toId,
    metrics,
    { cardCount = 5, curveSign = 1, duration = 1280, accent = '#9CD2FF' } = {}
  ) {
    if (this.reducedMotion) return;
    const fromSeat = metrics.anchors.get(fromId);
    const toSeat = metrics.anchors.get(toId);
    if (!fromSeat || !toSeat || fromId === toId) return;

    const dx = toSeat.x - fromSeat.x;
    const dy = toSeat.y - fromSeat.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const bow = Math.min(115, Math.max(52, dist * 0.24)) * curveSign;

    this.handTransfers.push({
      fromId,
      toId,
      fromX: fromSeat.x,
      fromY: fromSeat.y,
      toX: toSeat.x,
      toY: toSeat.y,
      ctrlX: (fromSeat.x + toSeat.x) / 2 + nx * bow,
      ctrlY: (fromSeat.y + toSeat.y) / 2 + ny * bow,
      cardCount: Math.max(3, Math.min(5, cardCount || 4)),
      cardW: metrics.centerCardW * (metrics.isMobile ? 0.54 : 0.68),
      cardH: metrics.centerCardH * (metrics.isMobile ? 0.54 : 0.68),
      accent,
      startTime: now + 90,
      duration
    });
  }

  _setSeatEffect(now, playerId, { kind, label, bg, border, ink = '#FFF9EC', duration = 1450 }) {
    if (!playerId) return;
    this.seatEffects.set(playerId, {
      kind,
      label,
      bg,
      border,
      ink,
      startTime: now,
      duration
    });
  }

  _getEmoteImage(src) {
    if (!src || typeof Image === 'undefined') return null;
    const cached = this.emoteImageCache.get(src);
    if (cached) {
      return cached.complete && cached.naturalWidth > 0 ? cached : null;
    }
    const img = new Image();
    img.onload = () => {
      this._dirty = true;
    };
    img.src = src;
    this.emoteImageCache.set(src, img);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  showEmote(playerId, emoteId) {
    const spec = UNO_EMOTE_CATALOG[emoteId];
    if (!spec || !playerId) return;
    this.emoteBubbles.set(playerId, {
      emoteId,
      ...spec,
      startTime: performance.now(),
      duration: 2400
    });
    this._dirty = true;
  }

  _setCenterBanner(
    now,
    {
      icon,
      style = 'card',
      placement = 'center',
      targetPlayerId = null,
      title,
      subtitle = '',
      accent = '#F5B83D',
      bg = 'rgba(34, 21, 13, 0.94)',
      duration = 1450
    }
  ) {
    this.centerBanner = {
      icon,
      style,
      placement,
      liveRoulette: Boolean(arguments[1]?.liveRoulette),
      targetPlayerId,
      title,
      subtitle,
      accent,
      bg,
      startTime: now,
      duration
    };
  }

  _spawnRipple(now, x, y, color, startR = 26, endR = 110, duration = 560) {
    if (this.reducedMotion) return;
    this.ripples.push({
      x,
      y,
      startR,
      endR,
      color,
      lineWidth: 4,
      startTime: now,
      duration
    });
  }

  _startDealingAnimation(state) {
    if (this.reducedMotion || !state?.players?.length) {
      this.dealRevealCounts = null;
      this.dealEndsAt = 0;
      return 0;
    }

    const now = performance.now();
    const metrics = this._computeTableMetrics(state);
    const activePlayers = state.players.filter((p) => !p.surrendered);
    if (!activePlayers.length) return 0;

    this.dealRevealCounts = new Map();
    for (const p of state.players) {
      this.dealRevealCounts.set(p.id, 0);
    }

    const fromX = metrics.drawX + metrics.centerCardW / 2;
    const fromY = metrics.pileY + metrics.centerCardH / 2;
    const configuredHand = Math.max(5, Math.min(20, Number(state.config?.initialHandSize) || 7));
    const cardsPerSeat = Math.min(configuredHand, Math.max(1, ...activePlayers.map((p) => p.cardCount || configuredHand)));
    const totalDeals = Math.max(1, cardsPerSeat * activePlayers.length);
    const stepMs = Math.max(14, Math.min(activePlayers.length >= 4 ? 36 : 44, Math.round(1150 / totalDeals)));
    const flightDuration = cardsPerSeat > 10 ? 220 : 260;

    // Deal round-robin starting clockwise from dealerIndex + 1
    const totalPlayers = state.players.length;
    const startOffset = ((state.dealerIndex ?? 0) + 1) % totalPlayers;
    const order = [];
    for (let i = 0; i < totalPlayers; i += 1) {
      const p = state.players[(startOffset + i) % totalPlayers];
      if (p && !p.surrendered) order.push(p);
    }

    let dealIndex = 0;
    let lastCardStart = now;
    for (let round = 0; round < cardsPerSeat; round += 1) {
      for (const p of order) {
        const anchor = metrics.anchors.get(p.id);
        if (!anchor) continue;
        const startTime = now + dealIndex * stepMs;
        lastCardStart = startTime;

        const isTopSlot = anchor.slot === 'top' || anchor.slot === 'top_left' || anchor.slot === 'top_right';
        const targetRot =
          anchor.slot === 'left'
            ? Math.PI / 2
            : anchor.slot === 'right'
              ? -Math.PI / 2
              : isTopSlot
                ? Math.PI
                : 0;

        // Slight fan spread at destination so dealing visually fans into each seat
        const offsetNorm = round - (cardsPerSeat - 1) / 2;
        const spreadX =
          anchor.isViewer
            ? offsetNorm * Math.min(46, metrics.handCardW * 0.56)
            : isTopSlot || anchor.slot === 'mobile_top'
              ? offsetNorm * (metrics.isMobile ? 4 : 20)
              : 0;
        const spreadY = anchor.slot === 'left' || anchor.slot === 'right' ? offsetNorm * 22 : 0;

        const wScale = anchor.isViewer ? 0.92 : metrics.isMobile ? 0.52 : 0.68;
        this.flights.push({
          kind: 'deal',
          targetPlayerId: p.id,
          card: null,
          faceUp: false,
          fromX,
          fromY,
          toX: anchor.x + spreadX,
          toY: anchor.y + spreadY,
          cardW: metrics.centerCardW * wScale,
          cardH: metrics.centerCardH * wScale,
          startTime,
          duration: flightDuration,
          startRot: -0.08,
          endRot: targetRot,
          arcHeight: 28,
          impactColor: '#F5B83D',
          hideTopCardId: null,
          landed: false
        });
        dealIndex += 1;
      }
    }

    // Flip opening discard card from Draw Pile -> Discard Pile right after player deal completes
    const openerStart = lastCardStart + 140;
    const openerDuration = 300;
    if (state.topCard) {
      const cInfo = getActiveColorDisplay(state.topCard.color === 'wild' ? state.activeColor : state.topCard.color);
      this.flights.push({
        kind: 'play',
        card: state.topCard,
        faceUp: true,
        fromX,
        fromY,
        toX: metrics.discardX + metrics.centerCardW / 2,
        toY: metrics.pileY + metrics.centerCardH / 2,
        cardW: metrics.centerCardW,
        cardH: metrics.centerCardH,
        startTime: openerStart,
        duration: openerDuration,
        startRot: -0.14,
        endRot: 0,
        arcHeight: 36,
        impactColor: cInfo.fill,
        hideTopCardId: state.topCard.id,
        landed: false
      });
    }

    this.drawBump = 1;
    const totalDealMs = openerStart - now + openerDuration;
    this.dealEndsAt = now + totalDealMs;
    return Math.max(0, openerStart - now + 180);
  }

  _triggerEventAnimations(ev, prevState, state, delayOffsetMs = 0) {
    const now = performance.now() + delayOffsetMs;
    const metrics = this._computeTableMetrics(state);
    const discardCx = metrics.discardX + metrics.centerCardW / 2;
    const discardCy = metrics.pileY + metrics.centerCardH / 2;
    const topCard = state.topCard;
    const topChanged = Boolean(topCard && (!prevState?.topCard || prevState.topCard.id !== topCard.id));
    const actorName = this._getPlayerName(state, ev.actorId);

    const playEventTypes = new Set([
      'play',
      'skip',
      'skip_everyone',
      'reverse',
      'draw2',
      'draw4',
      'draw2_pending',
      'draw4_pending',
      'stack_draw2',
      'stack_draw4',
      'discard_all',
      'zero_pass',
      'seven_swap',
      'choosing_color',
      'round_over',
      'game_over'
    ]);

    // 1. Card play flight whenever a new card hits the discard pile
    if (topChanged && ev.actorId && playEventTypes.has(ev.type)) {
      this._spawnPlayFlight(now, state, ev.actorId, topCard, metrics);
      if (ev.actorId !== this.viewerId) {
        this._setSeatEffect(now, ev.actorId, {
          kind: 'play',
          label: `NARUH ${formatShortCard(topCard)}`,
          bg: 'rgba(43, 28, 17, 0.94)',
          border: '#F5B83D',
          duration: 1050
        });
      }
    }

    // 2. Event-specific dramatic animations & unmistakable indicators
    switch (ev.type) {
      case 'skip':
      case 'opener_skip': {
        const skippedId = ev.skippedPlayerId || (ev.type === 'opener_skip' ? ev.actorId : null);
        const skippedName = this._getPlayerName(state, skippedId);
        const isViewerSkipped = skippedId === this.viewerId;

        if (skippedId) {
          this._setSeatEffect(now, skippedId, {
            kind: 'skip',
            label: 'DI-SKIP!',
            bg: '#B8332A',
            border: '#FFD467',
            duration: 1850
          });
        }
        this._setCenterBanner(now, {
          icon: 'skip',
          style: 'skip_zoom',
          targetPlayerId: skippedId,
          title: 'SKIP!',
          subtitle: isViewerSkipped ? 'ANDA DI-SKIP!' : `${skippedName.toUpperCase()} DI-SKIP!`,
          accent: '#FF7058',
          bg: '#C8362B',
          duration: isViewerSkipped ? 1850 : 1650
        });
        this._spawnRipple(now, discardCx, discardCy, '#FF6B52', 24, 135, 620);
        break;
      }

      case 'skip_everyone': {
        const isSelf = ev.actorId === this.viewerId;
        this._setSeatEffect(now, ev.actorId, {
          kind: 'uno',
          label: 'SKIP SEMUA!',
          bg: '#2A7A4B',
          border: '#FFD467',
          duration: 1650
        });
        this._setCenterBanner(now, {
          icon: 'skip',
          style: 'skip_zoom',
          targetPlayerId: ev.actorId,
          title: 'SKIP SEMUA!',
          subtitle: isSelf ? 'SEMUA LAWAN DILEWATI! ANDA JALAN LAGI' : `${actorName.toUpperCase()} JALAN LAGI!`,
          accent: '#FFD067',
          bg: '#9E241C',
          duration: 1650
        });
        this._spawnRipple(now, discardCx, discardCy, '#FF6B52', 24, 165, 680);
        break;
      }

      case 'discard_all': {
        const colInfo = getActiveColorDisplay(ev.color || state.activeColor);
        const totalDropped = (ev.discardedExtra || 0) + 1;
        this._setSeatEffect(now, ev.actorId, {
          kind: 'uno',
          label: `BUANG ${totalDropped} KARTU!`,
          bg: colInfo.fill,
          border: '#FFD467',
          ink: colInfo.ink,
          duration: 1650
        });
        this._setCenterBanner(now, {
          icon: 'wild',
          title: `BUANG SEMUA (${colInfo.label.toUpperCase()})!`,
          subtitle: `${actorName} membuang ${totalDropped} kartu sekaligus`,
          accent: '#FFD067',
          bg: 'rgba(34, 22, 14, 0.95)',
          duration: 1550
        });
        this._spawnRipple(now, discardCx, discardCy, colInfo.fill, 24, 155, 640);
        break;
      }

      case 'zero_pass': {
        const dir = ev.direction >= 0 ? 1 : -1;
        const cycleIds =
          Array.isArray(ev.cycleIds) && ev.cycleIds.length >= 2
            ? ev.cycleIds
            : (state.players || [])
                .filter((p) => !p.surrendered && !p.eliminated && !p.finished)
                .map((p) => p.id);
        this.spinBoost = dir * 5.2;
        this.reverseFlash = 0.85;

        for (let i = 0; i < cycleIds.length; i += 1) {
          const fromId = cycleIds[i];
          const toId = cycleIds[(i + 1) % cycleIds.length];
          this._spawnHandTransfer(now, fromId, toId, metrics, {
            cardCount: 4,
            curveSign: dir,
            duration: 1350,
            accent: '#FFD067'
          });
          this._setSeatEffect(now, toId, {
            kind: 'uno',
            label: `OPER KARTU ${dir > 0 ? '↻' : '↺'}`,
            bg: '#1E4A68',
            border: '#FFD067',
            duration: 2400
          });
        }

        const vPos = cycleIds.indexOf(this.viewerId);
        let subtitle =
          dir > 0
            ? 'Semua kartu tangan berputar searah jarum jam!'
            : 'Semua kartu tangan berputar berlawanan arah!';
        if (vPos !== -1 && cycleIds.length >= 2) {
          const giverId = cycleIds[(vPos - 1 + cycleIds.length) % cycleIds.length];
          const receiverId = cycleIds[(vPos + 1) % cycleIds.length];
          const giverName = this._getPlayerName(state, giverId);
          const receiverName = this._getPlayerName(state, receiverId);
          subtitle = `Kartumu ke ${receiverName} · Kamu dapat kartu ${giverName}!`;
          this.viewerHandSwapFlashUntil = now + 2900;
          this.viewerHandSwapLabel = `0 PASS! DAPAT KARTU DARI ${giverName.toUpperCase()}`;
        }

        this._setCenterBanner(now, {
          icon: 'reverse',
          placement: 'top',
          title: `OPER SEMUA KARTU! (0 ${dir > 0 ? '↻' : '↺'})`,
          subtitle,
          accent: '#FFD067',
          bg: 'rgba(24, 52, 74, 0.97)',
          duration: 2550
        });
        this._spawnRipple(now, metrics.centerX, metrics.centerY, '#9CD2FF', metrics.ringR * 0.55, metrics.ringR * 1.48, 820);
        break;
      }

      case 'seven_swap': {
        const targetId = ev.targetId;
        const targetName = this._getPlayerName(state, targetId);
        const actorIsViewer = ev.actorId === this.viewerId;
        const targetIsViewer = targetId === this.viewerId;
        const viewerInvolved = actorIsViewer || targetIsViewer;

        if (ev.actorId && targetId && ev.actorId !== targetId) {
          this._spawnHandTransfer(now, ev.actorId, targetId, metrics, {
            cardCount: Math.max(3, Math.min(5, ev.actorCountBefore || 4)),
            curveSign: 1,
            duration: 1280,
            accent: '#FFD067'
          });
          this._spawnHandTransfer(now, targetId, ev.actorId, metrics, {
            cardCount: Math.max(3, Math.min(5, ev.targetCountBefore || 4)),
            curveSign: -1,
            duration: 1280,
            accent: '#9CD2FF'
          });
        }

        if (ev.actorId) {
          this._setSeatEffect(now, ev.actorId, {
            kind: 'uno',
            label: `TUKAR ⇄ ${targetName.toUpperCase()}`,
            bg: '#234C6B',
            border: '#FFD467',
            duration: 2400
          });
        }
        if (targetId) {
          this._setSeatEffect(now, targetId, {
            kind: 'uno',
            label: `TUKAR ⇄ ${actorName.toUpperCase()}`,
            bg: '#234C6B',
            border: '#FFD467',
            duration: 2400
          });
        }

        let subtitle = `${actorName} ⇄ ${targetName} bertukar seluruh kartu!`;
        if (actorIsViewer) {
          subtitle = `Kartumu ditukar dengan kartu ${targetName}!`;
          this.viewerHandSwapFlashUntil = now + 2900;
          this.viewerHandSwapLabel = `7 SWAP! KARTUMU DITUKAR DENGAN ${targetName.toUpperCase()}`;
        } else if (targetIsViewer) {
          subtitle = `${actorName} mainkan 7 · Kartumu ditukar dengan ${actorName}!`;
          this.viewerHandSwapFlashUntil = now + 2900;
          this.viewerHandSwapLabel = `7 SWAP! KARTUMU DITUKAR DENGAN ${actorName.toUpperCase()}`;
        }

        this._setCenterBanner(now, {
          icon: 'reverse',
          placement: 'top',
          title: 'TUKAR KARTU! (7 ⇄)',
          subtitle,
          accent: viewerInvolved ? '#FFD067' : '#9CD2FF',
          bg: viewerInvolved ? 'rgba(24, 52, 78, 0.98)' : 'rgba(28, 48, 68, 0.96)',
          duration: 2550
        });
        this._spawnRipple(now, discardCx, discardCy, '#9CD2FF', 24, 155, 760);
        break;
      }

      case 'reverse':
      case 'opener_reverse': {
        if (ev.actedAsSkip) {
          const skippedId = ev.skippedPlayerId;
          const skippedName = this._getPlayerName(state, skippedId);
          const isViewerSkipped = skippedId === this.viewerId;
          if (skippedId) {
            this._setSeatEffect(now, skippedId, {
              kind: 'skip',
              label: 'DI-SKIP!',
              bg: '#B8332A',
              border: '#FFD467',
              duration: 1750
            });
          }
          this._setCenterBanner(now, {
            icon: 'skip',
            style: 'skip_zoom',
            targetPlayerId: skippedId,
            title: 'SKIP!',
            subtitle: isViewerSkipped ? 'REVERSE = ANDA DI-SKIP!' : `${skippedName.toUpperCase()} DI-SKIP!`,
            accent: '#FFD067',
            bg: '#C8362B',
            duration: 1750
          });
        } else {
          const dir = state.direction >= 0 ? 1 : -1;
          const dirText = dir > 0 ? 'SEARAH JARUM JAM' : 'BERLAWANAN ARAH';
          this.reverseFlash = 1.15;
          this.spinBoost = dir * 6.2;
          this._setCenterBanner(now, {
            icon: 'reverse',
            style: 'reverse_zoom',
            direction: dir,
            title: 'BALIK ARAH!',
            subtitle: dir > 0 ? 'PUTAR SEARAH' : 'PUTAR BALIK',
            accent: '#FFD067',
            bg: 'rgba(42, 26, 15, 0.95)',
            duration: 1550
          });
          this._spawnRipple(now, metrics.centerX, metrics.centerY, '#FFD067', metrics.ringR * 0.72, metrics.ringR * 1.32, 680);
        }
        break;
      }

      case 'draw_pass':
      case 'draw_keep_turn':
      case 'draw_playable': {
        this._spawnDrawFlights(now, ev.actorId, 1, metrics);
        this._setSeatEffect(now, ev.actorId, {
          kind: 'draw',
          label: ev.type === 'draw_playable' ? '+1 AMBIL (COCOK)' : '+1 AMBIL KARTU',
          bg: '#2A4F6E',
          border: '#9CD2FF',
          duration: 1350
        });
        break;
      }

      case 'draw2':
      case 'draw4':
      case 'opener_draw2':
      case 'wild4':
      case 'wild_plus': {
        const count = ev.drawnCount || (ev.type === 'wild4' || ev.type === 'draw4' ? 4 : 2);
        const victimId = ev.victimId;
        const victimName = this._getPlayerName(state, victimId);
        const isViewerVictim = victimId === this.viewerId;

        if (victimId) {
          this._spawnDrawFlights(now, victimId, count, metrics);
          this._setSeatEffect(now, victimId, {
            kind: 'penalty',
            label: `+${count} & DI-SKIP!`,
            bg: '#B8332A',
            border: '#FFD467',
            duration: 1850
          });
        }
        this._setCenterBanner(now, {
          icon: 'penalty',
          title: isViewerVictim ? `ANDA KENA +${count} & DI-SKIP!` : `${victimName.toUpperCase()} KENA +${count}!`,
          subtitle: isViewerVictim
            ? `Anda mengambil ${count} kartu dan giliran dilewati`
            : `${victimName} mengambil ${count} kartu dan dilewati`,
          accent: '#FF7058',
          bg: 'rgba(102, 24, 18, 0.95)',
          duration: isViewerVictim ? 1850 : 1550
        });
        this._spawnRipple(now, discardCx, discardCy, '#FF5C46', 24, 130, 620);
        break;
      }

      case 'stack_draw2':
      case 'stack_draw4':
      case 'stack_wild4':
      case 'stack_wild_reverse4':
      case 'stack_wild_plus': {
        const total = ev.pendingDrawCount || state.pendingDrawCount || 2;
        const maxCap = state.maxStackPenalty || 0;
        const atCap = maxCap > 0 && total >= maxCap;
        const victimId = ev.victimId || state.currentPlayerId;
        const victimName = this._getPlayerName(state, victimId);
        const isViewerVictim = victimId === this.viewerId;
        if (ev.type === 'stack_wild_reverse4') {
          const dir = state.direction >= 0 ? 1 : -1;
          this.reverseFlash = 1.1;
          this.spinBoost = dir * 6.0;
        }
        this._setCenterBanner(now, {
          icon: 'penalty',
          title: atCap
            ? `MAKSIMAL +${total}!`
            : ev.type === 'stack_wild_reverse4'
              ? `REVERSE +4 · TOTAL +${total}!`
              : total >= 10
                ? `MEGA TUMPUK +${total}!`
                : `TUMPUKAN +${total}!`,
          subtitle: atCap
            ? isViewerVictim
              ? `Batas +${maxCap} tercapai! Wajib ambil +${total} kartu!`
              : `Batas +${maxCap} tercapai untuk ${victimName}!`
            : isViewerVictim
              ? `Tumpuk kartu plus lebih besar atau ambil +${total} kartu!`
              : `Ancaman +${total} menuju ${victimName}`,
          accent: atCap ? '#FF7058' : '#FFD067',
          bg: atCap ? 'rgba(128, 22, 16, 0.97)' : 'rgba(110, 28, 20, 0.95)',
          duration: total >= 10 ? 1850 : 1550
        });
        this._spawnRipple(now, discardCx, discardCy, atCap ? '#FF5C46' : '#FFD067', 26, total >= 10 ? 160 : 132, 660);
        break;
      }

      case 'wild_roulette_resolved':
      case 'wild_gali_resolved': {
        const victimId = ev.victimId;
        const victimName = this._getPlayerName(state, victimId);
        const colInfo = getActiveColorDisplay(ev.color || state.activeColor);
        const revealed = Array.isArray(ev.revealedCards)
          ? ev.revealedCards
          : state.lastRevealDraw?.cards || [];
        const count = ev.drawnCount || revealed.length || 1;
        const stepMs = 430;
        const holdMs = 1650;
        const revealEndMs = Math.max(1, revealed.length) * stepMs;
        const totalStripMs = Math.max(2200, Math.min(revealed.length, 10) * stepMs + holdMs);

        if (victimId) {
          this._spawnDrawFlights(now, victimId, count, metrics, {
            duration: 540,
            stepMs,
            startOffsetMs: 110,
            maxCards: 10
          });
          this._setSeatEffect(now, victimId, {
            kind: 'penalty',
            label: `MENGGALI ${colInfo.label.toUpperCase()}...`,
            bg: '#9E2A1F',
            border: '#FFD467',
            duration: Math.max(900, revealEndMs)
          });
        }
        if (revealed.length > 0) {
          this.revealStrip = {
            victimId,
            victimName,
            colorLabel: colInfo.label.toUpperCase(),
            colorName: colInfo.label,
            targetColorKey: ev.color || state.activeColor || '',
            targetColor: colInfo.fill,
            cards: revealed,
            totalCount: count,
            stepMs,
            holdMs,
            lastTickIndex: -1,
            hitSoundPlayed: false,
            startTime: now,
            duration: totalStripMs
          };
        }
        this._setCenterBanner(now, {
          icon: 'wild',
          placement: 'top',
          liveRoulette: true,
          title: 'COLOR ROULETTE!',
          subtitle: `${victimName} menggali warna ${colInfo.label}...`,
          accent: '#FFD067',
          bg: 'rgba(104, 24, 18, 0.96)',
          duration: Math.min(4800, totalStripMs)
        });
        this._spawnRipple(now, discardCx, discardCy, colInfo.fill, 24, 150, 740);
        break;
      }

      case 'mercy_eliminated': {
        const victimId = ev.victimId || ev.actorId;
        const victimName = this._getPlayerName(state, victimId);
        const isSelf = victimId === this.viewerId;
        if (victimId) {
          this._setSeatEffect(now, victimId, {
            kind: 'penalty',
            label: 'TERSINGKIR!',
            bg: '#7A1612',
            border: '#FFD467',
            duration: 2400
          });
        }
        this._setCenterBanner(now, {
          icon: 'penalty',
          title: 'NO MERCY! TERSINGKIR!',
          subtitle: isSelf
            ? `Kartu Anda mencapai batas ${ev.mercyLimit || state.mercyLimit}!`
            : `${victimName} mencapai batas ${ev.mercyLimit || state.mercyLimit} kartu dan tersingkir!`,
          accent: '#FF7058',
          bg: 'rgba(122, 18, 14, 0.97)',
          duration: 2250
        });
        this._spawnRipple(now, metrics.centerX, metrics.centerY, '#FF5C46', 30, 175, 720);
        break;
      }

      case 'player_finished': {
        const finId = ev.finishedPlayerId || ev.actorId;
        const finName = this._getPlayerName(state, finId);
        const rank = ev.finishRank || 1;
        const isSelf = finId === this.viewerId;
        if (finId) {
          this._setSeatEffect(now, finId, {
            kind: 'uno',
            label: `JUARA ${rank}!`,
            bg: '#2A7A4B',
            border: '#FFD467',
            duration: 2100
          });
        }
        this._setCenterBanner(now, {
          icon: 'uno',
          title: isSelf ? `ANDA JUARA ${rank}!` : `${finName.toUpperCase()} JUARA ${rank}!`,
          subtitle: isSelf
            ? 'Kartu habis! Anda sekarang menonton pemain yang tersisa'
            : `Kartu habis! Permainan lanjut (${ev.remainingCount || 2} pemain tersisa)`,
          accent: '#FFD067',
          bg: 'rgba(22, 74, 46, 0.96)',
          duration: 2100
        });
        this._spawnRipple(now, discardCx, discardCy, '#FFD067', 24, 155, 680);
        break;
      }

      case 'stack_penalty':
      case 'challenge_accept':
      case 'challenge_fail': {
        const targetId = ev.victimId || ev.actorId;
        const count = ev.drawnCount || ev.count || (ev.type === 'challenge_fail' ? 6 : 4);
        const targetName = this._getPlayerName(state, targetId);
        const isViewerVictim = targetId === this.viewerId;

        if (targetId) {
          this._spawnDrawFlights(now, targetId, count, metrics);
          this._setSeatEffect(now, targetId, {
            kind: 'penalty',
            label: `+${count} & DI-SKIP!`,
            bg: '#B8332A',
            border: '#FFD467',
            duration: 1850
          });
        }
        this._setCenterBanner(now, {
          icon: 'penalty',
          title: isViewerVictim ? `ANDA AMBIL +${count} & DI-SKIP!` : `${targetName.toUpperCase()} AMBIL +${count}!`,
          subtitle: ev.type === 'challenge_fail' ? 'Tantangan Wild +4 gagal (+6 kartu)' : 'Giliran dilewati setelah penalti',
          accent: '#FF7058',
          bg: 'rgba(102, 24, 18, 0.95)',
          duration: 1800
        });
        break;
      }

      case 'challenge_success': {
        const offenderId = ev.offenderId;
        const count = ev.drawnCount || 4;
        const offenderName = this._getPlayerName(state, offenderId);
        if (offenderId) {
          this._spawnDrawFlights(now, offenderId, count, metrics);
          this._setSeatEffect(now, offenderId, {
            kind: 'penalty',
            label: `BLUFF! +${count}`,
            bg: '#B8332A',
            border: '#FFD467',
            duration: 1800
          });
        }
        this._setCenterBanner(now, {
          icon: 'uno',
          title: 'TANTANGAN BERHASIL!',
          subtitle: `${offenderName} terbukti bluff dan mengambil +${count} kartu`,
          accent: '#63D695',
          bg: 'rgba(22, 68, 44, 0.95)',
          duration: 1800
        });
        break;
      }

      case 'wild':
      case 'color_chosen': {
        const cInfo = getActiveColorDisplay(ev.color || state.activeColor);
        this._spawnRipple(now, discardCx, discardCy, cInfo.fill, 24, 145, 680);
        this._setCenterBanner(now, {
          icon: 'wild',
          title: `WARNA: ${cInfo.label.toUpperCase()}!`,
          subtitle: `${actorName} mengubah warna meja`,
          accent: cInfo.fill,
          bg: 'rgba(34, 22, 14, 0.94)',
          duration: 1300
        });
        break;
      }

      case 'uno_call': {
        const targetId = ev.targetId || ev.actorId;
        const name = this._getPlayerName(state, targetId);
        this._setSeatEffect(now, targetId, {
          kind: 'uno',
          label: 'UNO!',
          bg: '#F5B83D',
          border: '#FFF9EC',
          ink: '#2B1A0F',
          duration: 1850
        });
        this._setCenterBanner(now, {
          icon: 'uno',
          style: 'uno_zoom',
          targetPlayerId: targetId,
          title: 'UNO!',
          subtitle: name.toUpperCase(),
          accent: '#FFD467',
          bg: '#C8362B',
          duration: 1850
        });
        this._spawnRipple(now, metrics.centerX, metrics.centerY, '#FFD467', 34, 155, 660);
        break;
      }

      case 'uno_catch': {
        const targetId = ev.targetId;
        const count = ev.drawnCount || 2;
        const targetName = this._getPlayerName(state, targetId);
        if (targetId) {
          this._spawnDrawFlights(now, targetId, count, metrics);
          this._setSeatEffect(now, targetId, {
            kind: 'penalty',
            label: `LUPA UNO! +${count}`,
            bg: '#B8332A',
            border: '#FFD467',
            duration: 1850
          });
        }
        this._setCenterBanner(now, {
          icon: 'penalty',
          title: 'TERTANGKAP LUPA UNO!',
          subtitle: `${targetName} mengambil +${count} kartu penalti`,
          accent: '#FF7058',
          bg: 'rgba(102, 24, 18, 0.95)',
          duration: 1750
        });
        break;
      }

      case 'turn_timeout': {
        const skippedId = ev.skippedPlayerId || ev.actorId;
        const skippedName = this._getPlayerName(state, skippedId);
        const isViewerSkipped = skippedId === this.viewerId;
        if (ev.drawnCount > 0 && skippedId) {
          this._spawnDrawFlights(now, skippedId, ev.drawnCount, metrics);
        }
        if (skippedId) {
          this._setSeatEffect(now, skippedId, {
            kind: 'skip',
            label: ev.drawnCount > 0 ? `WAKTU HABIS! +${ev.drawnCount}` : 'WAKTU HABIS!',
            bg: '#B8332A',
            border: '#FFD467',
            duration: 1850
          });
        }
        this._setCenterBanner(now, {
          icon: 'skip',
          style: 'skip_zoom',
          targetPlayerId: skippedId,
          title: 'WAKTU HABIS!',
          subtitle: isViewerSkipped ? 'ANDA DI-SKIP!' : `${skippedName.toUpperCase()} DI-SKIP!`,
          accent: '#FF7058',
          bg: '#C8362B',
          duration: 1850
        });
        break;
      }

      default:
        break;
    }
  }

  _getViewerIndex(state = this.state) {
    if (!state?.players?.length) return 0;
    const idx = state.players.findIndex((p) => p.id === this.viewerId);
    return idx === -1 ? 0 : idx;
  }

  _getViewerHand(state = this.state) {
    if (!state?.players?.length) return [];
    const viewer = state.players[this._getViewerIndex(state)];
    return Array.isArray(viewer?.hand) ? viewer.hand : [];
  }

  _getRelativeOpponents(state) {
    const players = state.players || [];
    const total = players.length;
    const vIdx = this._getViewerIndex(state);
    const ordered = [];
    for (let offset = 1; offset < total; offset += 1) {
      const idx = (vIdx + offset) % total;
      ordered.push({ player: players[idx], index: idx });
    }
    return ordered;
  }

  _canvasPoint(e) {
    return getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
  }

  _insideBox(pt, box) {
    if (!box) return false;
    if (box.rot) {
      const cx = box.cx ?? box.x + box.w / 2;
      const cy = box.cy ?? box.y + box.h / 2;
      const dx = pt.x - cx;
      const dy = pt.y - cy;
      const cos = Math.cos(-box.rot);
      const sin = Math.sin(-box.rot);
      const lx = dx * cos - dy * sin + box.w / 2;
      const ly = dx * sin + dy * cos + box.h / 2;
      return lx >= 0 && lx <= box.w && ly >= 0 && ly <= box.h;
    }
    return Boolean(pt.x >= box.x && pt.x <= box.x + box.w && pt.y >= box.y && pt.y <= box.y + box.h);
  }

  _hitTestHand(pt) {
    for (let i = this.handHitBoxes.length - 1; i >= 0; i -= 1) {
      const box = this.handHitBoxes[i];
      if (this._insideBox(pt, box)) {
        return box;
      }
    }
    return null;
  }

  _scrollHand(delta, { animate = true } = {}) {
    const hand = this._getViewerHand();
    if (!hand.length) return 0;
    const maxOffset = Math.max(0, hand.length - Math.max(2, this.handPageSize || 2));
    const next = Math.max(0, Math.min(maxOffset, this.handScrollOffset + delta));
    const applied = next - this.handScrollOffset;
    if (applied !== 0) {
      this.handScrollOffset = next;
      if (animate) {
        const nudge = applied * Math.min(34, this.handStepPx || 24);
        this.handScrollSlidePx = Math.max(-150, Math.min(150, this.handScrollSlidePx + nudge));
      }
      this.onScrollHand?.(next);
      this._dirty = true;
    }
    return applied;
  }

  _bindEvents() {
    this._onResize = () => this._resize();
    window.addEventListener('resize', this._onResize);

    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._resizeObserver = new ResizeObserver(() => this._resize());
      this._resizeObserver.observe(this.canvas.parentElement);
    }

    const updateDragTarget = (g, pt) => {
      const totalDx = pt.x - g.startX;
      const totalDy = pt.y - g.startY;
      const clampedY = Math.max(-(this.height * 0.72), Math.min(28, totalDy));
      g.dragX = totalDx;
      g.dragY = clampedY;
      const dropThresh = this.height <= 490 ? -38 : -46;
      this.activeDraggedCard = {
        cardId: g.card.id,
        handIndex: g.handIndex,
        dragX: g.dragX,
        dragY: g.dragY,
        playable: g.playable,
        readyToDrop: Boolean(g.playable && g.dragY <= dropThresh)
      };
      this.hoverHandIndex = g.handIndex;
      this.selectedCardIndex = g.handIndex;
      this.canvas.style.cursor = g.playable ? 'grabbing' : 'default';
      this._dirty = true;
    };

    this._onPointerMove = (e) => {
      const pt = this._canvasPoint(e);
      const g = this.handGesture;
      if (g && e.pointerId === g.pointerId) {
        const totalDx = pt.x - g.startX;
        const totalDy = pt.y - g.startY;
        const dist = Math.hypot(totalDx, totalDy);

        if (g.mode === 'undecided' && dist > 9) {
          g.moved = true;
          try {
            this.canvas.setPointerCapture?.(e.pointerId);
          } catch {
            // Ignore pointer capture errors
          }
          if (g.card && totalDy < -8 && Math.abs(totalDy) >= Math.abs(totalDx) * 0.78) {
            g.mode = 'drag';
          } else {
            g.mode = 'swipe';
          }
        }

        if (g.mode === 'drag') {
          updateDragTarget(g, pt);
          return;
        }

        if (g.mode === 'swipe') {
          const dx = pt.x - g.lastX;
          g.lastX = pt.x;
          if (this.handNeedScroll) {
            const stepPx = Math.max(18, this.handStepPx || 24);
            this.handDragOffsetPx += dx;
            if (Math.abs(this.handDragOffsetPx) >= stepPx) {
              const stepDelta = -Math.trunc(this.handDragOffsetPx / stepPx);
              const movedSteps = this._scrollHand(stepDelta, { animate: false });
              if (movedSteps !== 0) {
                this.handDragOffsetPx += movedSteps * stepPx;
              }
            }
            // Rubber-band clamp if at edge or lingering remainder
            this.handDragOffsetPx = Math.max(-42, Math.min(42, this.handDragOffsetPx));
          } else if (g.isTouch) {
            // Slide finger over cards to inspect corner symbols and whole card clearly
            const peekHit = this._hitTestHand({ x: pt.x, y: g.startY });
            this.touchPeekIndex = peekHit ? peekHit.handIndex : -1;
          }
          this.canvas.style.cursor = this.handNeedScroll ? 'grabbing' : 'default';
          this._dirty = true;
          return;
        }
        return;
      }

      if (e.pointerType === 'touch') {
        if (this.hoverHandIndex !== -1) {
          this.hoverHandIndex = -1;
          this._dirty = true;
        }
        return;
      }

      const hitCard = this._hitTestHand(pt);
      const nextHoverCard = hitCard ? hitCard.handIndex : -1;
      const drawLocked = Boolean(this.state?.hasDrawnThisTurn && !this.state?.isStackingActive);
      const nextHoverDraw = !hitCard && !drawLocked && this._insideBox(pt, this.drawHitBox);

      if (nextHoverCard !== this.hoverHandIndex || nextHoverDraw !== this.hoverDrawPile) {
        if ((nextHoverCard !== -1 && nextHoverCard !== this.hoverHandIndex) || (nextHoverDraw && !this.hoverDrawPile)) {
          this.onHoverCard?.();
        }
        this.hoverHandIndex = nextHoverCard;
        this.hoverDrawPile = nextHoverDraw;
        this._dirty = true;
      }

      const clickable =
        Boolean(hitCard?.playable) ||
        this._insideBox(pt, this.scrollLeftBox) ||
        this._insideBox(pt, this.scrollRightBox) ||
        Boolean(nextHoverDraw);
      this.canvas.style.cursor = clickable ? 'pointer' : hitCard && this.handNeedScroll ? 'grab' : 'default';
    };

    this._onPointerLeave = () => {
      if (this.handGesture) return;
      if (this.hoverHandIndex !== -1 || this.hoverDrawPile) {
        this.hoverHandIndex = -1;
        this.hoverDrawPile = false;
        this._dirty = true;
      }
    };

    this._onPointerDown = (e) => {
      this.showFocusRing = false;
      const pt = this._canvasPoint(e);

      if (this._insideBox(pt, this.scrollLeftBox)) {
        this._scrollHand(-(this.handPageStep || 8));
        return;
      }
      if (this._insideBox(pt, this.scrollRightBox)) {
        this._scrollHand(this.handPageStep || 8);
        return;
      }

      const hitCard = this._hitTestHand(pt);
      if (hitCard || (this.handNeedScroll && this._insideBox(pt, this.handAreaBox))) {
        this.dragReturnCard = null;
        this.handGesture = {
          pointerId: e.pointerId,
          isTouch: e.pointerType === 'touch',
          startX: pt.x,
          startY: pt.y,
          lastX: pt.x,
          moved: false,
          mode: 'undecided',
          card: hitCard?.card || null,
          handIndex: hitCard ? hitCard.handIndex : -1,
          playable: Boolean(hitCard?.playable),
          dragX: 0,
          dragY: 0
        };
        if (hitCard) {
          this.selectedCardIndex = hitCard.handIndex;
          if (e.pointerType === 'touch') {
            this.touchPeekIndex = hitCard.handIndex;
          }
          this._dirty = true;
        }
        return;
      }

      if (this._insideBox(pt, this.drawHitBox)) {
        if (!(this.state?.hasDrawnThisTurn && !this.state?.isStackingActive)) {
          this.onDrawClick?.();
        }
      }
    };

    this._onPointerUp = (e) => {
      const g = this.handGesture;
      if (!g || e.pointerId !== g.pointerId) return;
      this.handGesture = null;
      this.touchPeekIndex = -1;
      try {
        if (this.canvas.hasPointerCapture?.(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (g.mode === 'drag') {
        const dropThresh = this.height <= 490 ? -38 : -46;
        const shouldDrop = e.type !== 'pointercancel' && g.playable && g.dragY <= dropThresh;
        const returnSnap = !shouldDrop
          ? { cardId: g.card.id, offsetX: g.dragX, offsetY: g.dragY }
          : null;
        this.activeDraggedCard = null;
        if (shouldDrop) {
          this.selectedCardIndex = g.handIndex;
          this.onPlayCard?.(g.card);
        } else if (returnSnap) {
          this.dragReturnCard = returnSnap;
        }
        this.canvas.style.cursor = 'default';
        this._dirty = true;
        return;
      }

      if (g.mode === 'swipe') {
        this.handScrollSlidePx += this.handDragOffsetPx;
        this.handDragOffsetPx = 0;
        this.canvas.style.cursor = 'default';
        this._dirty = true;
        return;
      }

      // Clean click / tap without dragging
      this.activeDraggedCard = null;
      if (e.type !== 'pointercancel' && g.card) {
        this.selectedCardIndex = g.handIndex;
        this._dirty = true;
        if (g.playable) {
          this.onPlayCard?.(g.card);
        } else {
          this.onInvalidCard?.();
        }
      }
    };

    this._onWheel = (e) => {
      if (!this.handNeedScroll) return;
      const pt = this._canvasPoint(e);
      if (!this._insideBox(pt, this.handAreaBox)) return;
      const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!rawDelta) return;
      e.preventDefault();
      this._scrollHand(rawDelta > 0 ? 4 : -4);
    };

    this._onKeyDown = (e) => {
      const hand = this._getViewerHand();
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.showFocusRing = true;
        if (hand.length > 0) {
          this.selectedCardIndex = (this.selectedCardIndex - 1 + hand.length) % hand.length;
          if (this.selectedCardIndex < this.handScrollOffset) {
            this.handScrollOffset = this.selectedCardIndex;
          }
          this.onHoverCard?.();
          this._dirty = true;
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.showFocusRing = true;
        if (hand.length > 0) {
          this.selectedCardIndex = (this.selectedCardIndex + 1) % hand.length;
          this.onHoverCard?.();
          this._dirty = true;
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const card = hand[this.selectedCardIndex];
        if (card) {
          this.onPlayCard?.(card);
        }
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        if (!(this.state?.hasDrawnThisTurn && !this.state?.isStackingActive)) {
          this.onDrawClick?.();
        }
      } else if (e.key === 'u' || e.key === 'U') {
        e.preventDefault();
        this.onShortcut?.('uno');
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        this.onShortcut?.('catch');
      }
    };

    this._onFocus = () => {
      this.showFocusRing = true;
      this._dirty = true;
    };
    this._onBlur = () => {
      this.showFocusRing = false;
      this._dirty = true;
    };

    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    this.canvas.addEventListener('keydown', this._onKeyDown);
    this.canvas.addEventListener('focus', this._onFocus);
    this.canvas.addEventListener('blur', this._onBlur);
  }

  _updateAnimations(now, dt) {
    this.pulseClock += dt;

    // Update spin boost & reverse flash
    if (Math.abs(this.spinBoost) > 0.02) {
      this.spinAngle = (this.spinAngle + this.spinBoost * dt) % (Math.PI * 2);
      this.spinBoost *= Math.exp(-3.4 * dt);
      this._dirty = true;
    } else {
      this.spinBoost = 0;
    }

    if (this.reverseFlash > 0) {
      this.reverseFlash = Math.max(0, this.reverseFlash - dt);
      this._dirty = true;
    }

    if (this.discardBump > 0) {
      this.discardBump = Math.max(0, this.discardBump - dt * 4.2);
      this._dirty = true;
    }

    if (this.drawBump > 0) {
      this.drawBump = Math.max(0, this.drawBump - dt * 4.5);
      this._dirty = true;
    }

    // Smooth horizontal swipe/scroll glide & drag snap-back
    if (Math.abs(this.handScrollSlidePx) > 0.35) {
      this.handScrollSlidePx *= Math.exp(-15 * dt);
      if (Math.abs(this.handScrollSlidePx) <= 0.35) {
        this.handScrollSlidePx = 0;
      }
      this._dirty = true;
    } else if (this.handScrollSlidePx !== 0) {
      this.handScrollSlidePx = 0;
    }

    if (this.dragReturnCard) {
      const k = Math.exp(-18 * dt);
      this.dragReturnCard.offsetX *= k;
      this.dragReturnCard.offsetY *= k;
      if (Math.hypot(this.dragReturnCard.offsetX, this.dragReturnCard.offsetY) < 0.8) {
        this.dragReturnCard = null;
      }
      this._dirty = true;
    }

    if (this.activeDraggedCard?.playable) {
      this._dirty = true;
    }

    // Update flying cards
    if (this.flights.length > 0) {
      const remaining = [];
      for (const f of this.flights) {
        const elapsed = now - f.startTime;
        if (elapsed >= f.duration) {
          if (!f.landed) {
            f.landed = true;
            if (f.kind === 'play') {
              this.discardBump = 1;
              this._spawnRipple(now, f.toX, f.toY, f.impactColor || '#F5B83D', 24, 96, 440);
            } else if (f.kind === 'deal' && this.dealRevealCounts && f.targetPlayerId) {
              const cur = this.dealRevealCounts.get(f.targetPlayerId) || 0;
              this.dealRevealCounts.set(f.targetPlayerId, cur + 1);
              if (now - this.lastDealTickAt >= 95) {
                this.lastDealTickAt = now;
                this.onDealTick?.();
              }
            }
          }
        } else {
          remaining.push(f);
        }
      }
      this.flights = remaining;
      this._dirty = true;
    }

    // Clear progressive deal mask once dealing concludes
    if (this.dealRevealCounts && now >= this.dealEndsAt) {
      this.dealRevealCounts = null;
      this.dealEndsAt = 0;
      this._dirty = true;
    }

    // Update ripples
    if (this.ripples.length > 0) {
      this.ripples = this.ripples.filter((r) => now - r.startTime < r.duration);
      this._dirty = true;
    }

    // Update seat effects (preserve future-scheduled effects after dealing)
    if (this.seatEffects.size > 0) {
      for (const [pid, eff] of this.seatEffects.entries()) {
        if (now >= eff.startTime && now - eff.startTime >= eff.duration) {
          this.seatEffects.delete(pid);
        }
      }
      this._dirty = true;
    }

    // Update emote bubbles
    if (this.emoteBubbles.size > 0) {
      for (const [pid, em] of this.emoteBubbles.entries()) {
        if (now - em.startTime >= em.duration) {
          this.emoteBubbles.delete(pid);
        }
      }
      this._dirty = true;
    }

    // Update center banner (preserve future-scheduled banners after dealing)
    if (this.centerBanner) {
      if (now >= this.centerBanner.startTime && now - this.centerBanner.startTime >= this.centerBanner.duration) {
        this.centerBanner = null;
      }
      this._dirty = true;
    }

    // Update hand packet transfers (7 Swap & 0 Pass)
    if (this.handTransfers.length > 0) {
      this.handTransfers = this.handTransfers.filter((tr) => now - tr.startTime < tr.duration);
      this._dirty = true;
    }

    if (this.viewerHandSwapFlashUntil > now) {
      this._dirty = true;
    } else if (this.viewerHandSwapFlashUntil > 0) {
      this.viewerHandSwapFlashUntil = 0;
      this.viewerHandSwapLabel = '';
      this._dirty = true;
    }

    if (this.revealStrip) {
      const strip = this.revealStrip;
      if (now >= strip.startTime) {
        const elapsed = now - strip.startTime;
        const stepMs = strip.stepMs || 420;
        const visibleSteps = Math.min(strip.cards.length, Math.floor(elapsed / stepMs) + 1);
        const curIdx = visibleSteps - 1;
        if (curIdx > (strip.lastTickIndex ?? -1) && curIdx < strip.cards.length) {
          strip.lastTickIndex = curIdx;
          const cardAtIdx = strip.cards[curIdx];
          const isFinalMatch =
            curIdx === strip.cards.length - 1 &&
            cardAtIdx &&
            (!strip.targetColorKey || cardAtIdx.color === strip.targetColorKey);
          if (isFinalMatch) {
            strip.hitSoundPlayed = true;
            if (strip.victimId) {
              this._setSeatEffect(now, strip.victimId, {
                kind: 'penalty',
                label: `ROULETTE +${strip.totalCount || strip.cards.length}!`,
                bg: '#B8332A',
                border: '#FFD467',
                duration: strip.holdMs || 1650
              });
            }
            if (typeof this.onRevealHit === 'function') {
              this.onRevealHit(strip.totalCount || strip.cards.length);
            }
          } else if (typeof this.onRevealTick === 'function') {
            this.onRevealTick(curIdx);
          }
        }
        if (elapsed >= strip.duration) {
          this.revealStrip = null;
        }
      }
      this._dirty = true;
    }

    if (this.newlyDrawnCardId && now < this.newlyDrawnUntil) {
      this._dirty = true;
    } else if (this.newlyDrawnCardId) {
      this.newlyDrawnCardId = null;
      this._dirty = true;
    }
  }

  setPaused(paused) {
    const next = Boolean(paused);
    if (this.paused === next) return;
    this.paused = next;
    if (next) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      return;
    }
    this._dirty = true;
    this.lastFrameTime = performance.now();
    if (!this.rafId) {
      this._startLoop();
    }
  }

  _startLoop() {
    if (this.paused || this.rafId) return;
    const step = (now) => {
      if (this.paused) {
        this.rafId = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;

      this._updateAnimations(now, dt);

      const isActive =
        this.state &&
        ['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'].includes(this.state.status);

      const hasLiveFx =
        this._dirty ||
        this.flights.length > 0 ||
        this.handTransfers.length > 0 ||
        this.ripples.length > 0 ||
        this.seatEffects.size > 0 ||
        this.emoteBubbles.size > 0 ||
        Boolean(this.centerBanner) ||
        Boolean(this.activeDraggedCard) ||
        Boolean(this.dragReturnCard) ||
        Math.abs(this.handScrollSlidePx) > 0.5 ||
        this.spinBoost > 0.01 ||
        this.reverseFlash > 0.01 ||
        this.discardBump > 0.01 ||
        this.drawBump > 0.01 ||
        this.turnCooldownEndsAt > now ||
        this.dealEndsAt > now ||
        this.viewerHandSwapFlashUntil > now ||
        this.newlyDrawnUntil > now;

      if (hasLiveFx) {
        if (isActive && !this.reducedMotion) {
          const dir = this.state.direction >= 0 ? 1 : -1;
          this.spinAngle = (this.spinAngle + dir * dt * 0.55) % (Math.PI * 2);
        }
        this._dirty = true;
      } else if (isActive && !this.reducedMotion && now - this._lastIdleDrawAt >= 40) {
        const dir = this.state.direction >= 0 ? 1 : -1;
        this.spinAngle = (this.spinAngle + dir * Math.max(dt, 0.04) * 0.55) % (Math.PI * 2);
        this._lastIdleDrawAt = now;
        this._dirty = true;
      }

      if (this._dirty) {
        this._draw(now);
        this._dirty = false;
      }
      if (!this.paused) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  _drawOpponentSeat(ctx, seat, anchor, { isActiveTurn = false, isVulnerable = false }, now) {
    const p = seat.player;
    const isSurrendered = Boolean(p.surrendered);
    const isEliminated = Boolean(p.eliminated);
    const isFinished = Boolean(p.finished);
    const isWaiting = Boolean(p.waitingNextRound);
    const isOut = isSurrendered || isEliminated || isFinished || isWaiting;
    const slot = anchor.slot || (anchor.compact ? 'mobile_top' : 'top');
    const isTopSlot = slot === 'top' || slot === 'top_left' || slot === 'top_right';
    const compact = slot === 'mobile_top';
    const rawEffect = this.seatEffects.get(p.id);
    const effect = rawEffect && now >= rawEffect.startTime ? rawEffect : null;

    // Progressive card count while dealing OR while Roulette is revealing cards one by one (no spoiler!)
    const isDealing = Boolean(this.dealRevealCounts);
    let roulettePendingHide = 0;
    if (this.revealStrip && this.revealStrip.victimId === p.id && now >= this.revealStrip.startTime) {
      const rStep = this.revealStrip.stepMs || 430;
      const rRevealed = Math.max(
        1,
        Math.min(this.revealStrip.cards.length, Math.floor((now - this.revealStrip.startTime) / rStep) + 1)
      );
      roulettePendingHide = Math.max(0, this.revealStrip.cards.length - rRevealed);
    }
    const displayCount = isOut
      ? 0
      : isDealing
        ? Math.min(p.cardCount || 0, this.dealRevealCounts.get(p.id) || 0)
        : Math.max(0, (p.cardCount || 0) - roulettePendingHide);

    // Horizontal shake when skipped or hit by penalty
    let shakeX = 0;
    if (effect && !this.reducedMotion && (effect.kind === 'skip' || effect.kind === 'penalty')) {
      const prog = Math.max(0, Math.min(1, (now - effect.startTime) / 520));
      if (prog < 1) {
        shakeX = Math.sin(prog * Math.PI * 6) * 7 * (1 - prog);
      }
    }

    const mercyLimit = this.state?.mercyLimit || 0;
    const nearMercy = mercyLimit > 0 && !isOut && displayCount >= mercyLimit - 5;
    const isAlert = Boolean((effect && (effect.kind === 'skip' || effect.kind === 'penalty')) || nearMercy);
    const dots = '.'.repeat(1 + (Math.floor(this.pulseClock * 2.5) % 3));
    const tagName = p.name.length > 12 ? `${p.name.slice(0, 11)}...` : p.name;
    const countUnit = mercyLimit > 0 ? `${displayCount}/${mercyLimit}` : `${displayCount} kartu`;
    let countLabel = countUnit;
    if (isWaiting) countLabel = 'Menunggu';
    else if (isSurrendered) countLabel = 'Menyerah';
    else if (isEliminated) countLabel = 'Tersingkir';
    else if (isFinished) countLabel = `Juara ${p.finishRank || 1}`;
    else if (!p.connected && !p.isBot) countLabel = `${displayCount} krt · Off`;
    else if (isActiveTurn && !isDealing) countLabel = compact ? `${displayCount} krt · Jalan${dots}` : `${countUnit} · Jalan${dots}`;

    ctx.save();

    const pColors = ['#C6422C', '#2D6FA8', '#22794B', '#9C5B1A', '#1C7C7B', '#843B76'];
    const pAccent = pColors[(seat.index || 0) % pColors.length];
    const hasCooldown =
      isActiveTurn &&
      !isOut &&
      !isDealing &&
      this.turnCooldownSeatId === p.id &&
      this.turnCooldownEndsAt > now &&
      this.turnCooldownDurationMs > 0;
    const remMs = hasCooldown ? Math.max(0, this.turnCooldownEndsAt - now) : 0;
    const cooldownFrac = hasCooldown ? Math.max(0, Math.min(1, remMs / this.turnCooldownDurationMs)) : 0;
    const cooldownSec = hasCooldown ? Math.ceil(remMs / 1000) : 0;

    let pillX = anchor.x;
    let pillY = anchor.y;
    let pillW = compact ? Math.min(anchor.maxW || 116, 138) : 200;
    let pillH = compact ? 40 : 40;
    let badgeFloatX = anchor.x;
    let badgeFloatY = anchor.y + 42;

    const isCompactLand = this.height <= 490;
    const deskScale = isCompactLand
      ? Math.max(0.56, Math.min(0.8, this.height / 470))
      : Math.max(1, Math.min(1.36, this.height / 660));
    if (isTopSlot) {
      // Clean horizontal row of real UNO card backs along top wooden rim
      const narrowTop = (anchor.maxW && anchor.maxW < 230) || isCompactLand;
      const cw = Math.round((narrowTop ? 44 : 56) * deskScale);
      const ch = Math.round((narrowTop ? 62 : 78) * deskScale);
      const visCount = Math.min(isCompactLand ? 6 : narrowTop ? 7 : 10, displayCount);
      const cardCenterY = isCompactLand ? Math.max(ch * 0.45 + 2, anchor.y - 4) : Math.max(ch * 0.52 + 4, anchor.y - 6);
      if (visCount > 0) {
        const maxSpan = narrowTop
          ? Math.min((anchor.maxW || 160) - 8, Math.round(210 * deskScale))
          : Math.min(this.width * 0.42, Math.round(370 * deskScale));
        const step = visCount <= 1 ? 0 : Math.min(Math.round(32 * deskScale), Math.max(11, (maxSpan - cw) / (visCount - 1)));
        const totalW = cw + step * Math.max(0, visCount - 1);
        const startX = anchor.x - totalW / 2 + shakeX;
        for (let i = 0; i < visCount; i += 1) {
          const mid = (visCount - 1) / 2;
          const tilt = (i - mid) * 0.035;
          ctx.save();
          ctx.translate(startX + i * step + cw / 2, cardCenterY);
          ctx.rotate(tilt);
          drawUnoCardBack(ctx, -cw / 2, -ch / 2, cw, ch, { dpr: this.dpr, shadow: true });
          ctx.restore();
        }
      }
      pillW = isCompactLand
        ? Math.min(anchor.maxW || 168, Math.max(122, 84 + tagName.length * 5.2))
        : narrowTop
          ? Math.min(anchor.maxW, Math.max(148, 112 + tagName.length * 6))
          : Math.min(264, Math.max(192, 136 + tagName.length * 7));
      pillH = isCompactLand ? 30 : 38;
      pillX = anchor.x - pillW / 2 + shakeX;
      pillY = isCompactLand
        ? Math.max(24, Math.round(cardCenterY + ch * 0.34))
        : Math.max(76, Math.round(cardCenterY + ch * 0.42));
      badgeFloatX = anchor.x + shakeX;
      badgeFloatY = pillY + pillH + (isCompactLand ? 11 : 15);
    } else if (slot === 'left' || slot === 'right') {
      // Clean vertical column of rotated UNO card backs along left/right side
      const cw = Math.round(48 * deskScale);
      const ch = Math.round(68 * deskScale);
      const visCount = Math.min(isCompactLand ? 5 : 9, displayCount);
      const maxSpan = Math.min(this.height * (isCompactLand ? 0.28 : 0.42), Math.round(270 * deskScale));
      const stepY = visCount <= 1 ? 0 : Math.min(Math.round(28 * deskScale), Math.max(9, (maxSpan - cw) / (visCount - 1)));
      const totalH = cw + stepY * Math.max(0, visCount - 1);
      const startY = anchor.y - totalH / 2 + (isCompactLand ? 4 : 12);
      const isLeft = slot === 'left';
      const cardX = (isLeft ? anchor.x + (isCompactLand ? 4 : 12) : anchor.x - (isCompactLand ? 4 : 12)) + shakeX;

      for (let i = 0; i < visCount; i += 1) {
        ctx.save();
        ctx.translate(cardX, startY + i * stepY + cw / 2);
        ctx.rotate(isLeft ? Math.PI / 2 : -Math.PI / 2);
        drawUnoCardBack(ctx, -cw / 2, -ch / 2, cw, ch, { dpr: this.dpr, shadow: true });
        ctx.restore();
      }

      pillW = isCompactLand
        ? Math.min(132, Math.max(106, 74 + tagName.length * 4.8))
        : Math.min(204, Math.max(158, 112 + tagName.length * 6.5));
      pillH = isCompactLand ? 29 : 44;
      const edgePad = isCompactLand ? 8 : 66;
      const offsetShift = isCompactLand ? 10 : 24;
      pillX = isLeft
        ? Math.max(edgePad, anchor.x - offsetShift) + shakeX
        : Math.min(this.width - edgePad - pillW, anchor.x + offsetShift - pillW) + shakeX;
      const stackTop = visCount > 0 ? startY : anchor.y - 16;
      const stackBottom = visCount > 0 ? startY + totalH : anchor.y + 16;
      pillY = isCompactLand ? Math.max(58, stackTop - pillH - 6) : Math.max(54, stackTop - pillH - 16);
      badgeFloatX = pillX + pillW / 2;
      badgeFloatY = Math.min(this.height - (isCompactLand ? 96 : 150), stackBottom + (isCompactLand ? 12 : 24));
    } else {
      // Mobile compact top strip: mini card row + profile pill
      const cw = 26;
      const ch = 36;
      const visCount = Math.min(7, displayCount);
      if (visCount > 0) {
        const fanMaxW = Math.min(anchor.maxW || 104, 108) - 10;
        const step = visCount <= 1 ? 0 : Math.min(13, Math.max(7, (fanMaxW - cw) / (visCount - 1)));
        const totalW = cw + step * Math.max(0, visCount - 1);
        const startX = anchor.x - totalW / 2 + shakeX;
        for (let i = 0; i < visCount; i += 1) {
          drawUnoCardBack(ctx, startX + i * step, 2, cw, ch, { dpr: this.dpr, shadow: false });
        }
      }
      pillW = Math.min(anchor.maxW || 126, 144);
      pillH = 40;
      pillX = anchor.x - pillW / 2 + shakeX;
      pillY = 27;
      badgeFloatX = anchor.x + shakeX;
      badgeFloatY = pillY + pillH + 13;
    }

    // Active turn pulsing glow halo around profile card
    if (isActiveTurn && !isSurrendered && !isDealing) {
      const pulse = 0.5 + 0.5 * Math.sin(this.pulseClock * 5.2);
      drawRoundedRect(ctx, pillX - 3.5, pillY - 3.5, pillW + 7, pillH + 7, 15);
      ctx.strokeStyle = `rgba(245, 184, 61, ${0.26 + pulse * 0.42})`;
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }

    // Profile card backdrop
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 13);
    ctx.fillStyle = isSurrendered
      ? 'rgba(42, 27, 17, 0.78)'
      : isEliminated
        ? 'rgba(64, 20, 18, 0.85)'
        : isFinished
          ? 'rgba(27, 82, 52, 0.92)'
          : isAlert
            ? 'rgba(116, 30, 24, 0.94)'
            : isActiveTurn && !isDealing
              ? '#3B2414'
              : 'rgba(24, 15, 9, 0.88)';
    ctx.fill();
    ctx.lineWidth = (isActiveTurn && !isDealing) || effect || isFinished || isEliminated ? 2.2 : 1.4;
    ctx.strokeStyle = isAlert || isEliminated
      ? '#FF755D'
      : isFinished
        ? '#FFD067'
        : isVulnerable
          ? '#E0523B'
          : isActiveTurn && !isDealing
            ? '#F5B83D'
            : 'rgba(251, 241, 222, 0.28)';
    ctx.stroke();

    // Circular profile avatar + live radial cooldown progress ring
    const avR = compact ? 10 : 13.5;
    const avCx = pillX + (compact ? 14 : 21);
    const avCy = pillY + pillH / 2;

    ctx.save();
    ctx.beginPath();
    ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
    ctx.fillStyle = isSurrendered || isEliminated ? '#4D3C2E' : pAccent;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255, 247, 228, 0.5)';
    ctx.stroke();

    // Cooldown ring wrapping avatar edge when active turn has countdown
    if (isActiveTurn && !isOut && !isDealing) {
      const ringR = avR + 2.5;
      ctx.beginPath();
      ctx.arc(avCx, avCy, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 2.8;
      ctx.stroke();

      if (hasCooldown && cooldownFrac > 0) {
        const ringColor = cooldownSec <= 5 ? '#FF6B52' : '#FFD067';
        ctx.beginPath();
        ctx.arc(avCx, avCy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cooldownFrac);
        ctx.strokeStyle = ringColor;
        ctx.lineCap = 'round';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }

    ctx.fillStyle = '#FFF9EC';
    ctx.font = `800 ${compact ? 8 : 10}px "Baloo 2", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const avText = hasCooldown && cooldownSec > 0 ? `${cooldownSec}` : `P${(seat.index || 0) + 1}`;
    ctx.fillText(avText, avCx, avCy + 0.5);
    ctx.restore();

    const textStartX = avCx + avR + (compact ? 6 : 10);
    const textAreaW = Math.max(36, pillX + pillW - textStartX - 8);
    const line1Y = pillY + (compact ? 3.5 : 5.5);
    const line2Y = pillY + (compact ? 15.5 : 21);

    if (isTopSlot) {
      // Top profile pill: crisp Name on top + Card count / timer below
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = isOut ? '#BCA78C' : '#FFF7E4';
      ctx.font = `800 ${compact ? 10 : 12}px "Nunito", sans-serif`;
      ctx.fillText(tagName, textStartX, line1Y, textAreaW);

      ctx.font = `800 ${compact ? 9.5 : 11}px "Baloo 2", sans-serif`;
      ctx.fillStyle = nearMercy || isEliminated ? '#FF8B73' : isActiveTurn && !isDealing ? '#FFD067' : '#DECBB2';
      const botMeta = hasCooldown ? `${countLabel} · ${cooldownSec}d` : countLabel;
      ctx.fillText(botMeta, textStartX, line2Y, textAreaW);
    } else {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = isOut ? '#BCA78C' : '#FFF7E4';
      ctx.font = `800 ${compact ? 10 : 12.5}px "Nunito", sans-serif`;
      ctx.fillText(tagName, textStartX, line1Y, textAreaW);

      ctx.font = `800 ${compact ? 9.5 : 11.5}px "Baloo 2", sans-serif`;
      ctx.fillStyle = nearMercy || isEliminated ? '#FF8B73' : isActiveTurn && !isDealing ? '#FFD067' : '#DECBB2';
      const metaLine = hasCooldown ? `${displayCount} krt · ${cooldownSec}d` : countLabel;
      ctx.fillText(metaLine, textStartX, line2Y, textAreaW);
    }

    // UNO! or LUPA UNO! badge
    if (!isOut && !isDealing && p.cardCount === 1) {
      const badgeText = isVulnerable ? 'LUPA UNO!' : p.hasCalledUno ? 'UNO!' : '';
      if (badgeText) {
        const bwBadge = isVulnerable ? 64 : 42;
        const bx = pillX + pillW - bwBadge - 4;
        const by = pillY - 10;
        drawRoundedRect(ctx, bx, by, bwBadge, 18, 9);
        ctx.fillStyle = isVulnerable ? '#C8362B' : '#F5B83D';
        ctx.fill();
        ctx.fillStyle = isVulnerable ? '#FFF9EC' : '#2B1A0F';
        ctx.font = '800 10px "Nunito", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + bwBadge / 2, by + 9.5);
      }
    }

    // Dynamic floating action badge on seat (DI-SKIP!, +2 PENALTI!, +1 AMBIL, NARUH BIRU 7, UNO!)
    if (effect) {
      const elapsed = now - effect.startTime;
      const prog = Math.max(0, Math.min(1, elapsed / effect.duration));
      const pop = prog < 0.18 ? easeOutBack(prog / 0.18) : 1;
      const alpha = prog > 0.78 ? Math.max(0, 1 - (prog - 0.78) / 0.22) : 1;
      const floatY = badgeFloatY - (1 - pop) * 6;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${compact ? 10.5 : 11.5}px "Nunito", sans-serif`;
      const textW = ctx.measureText(effect.label).width;
      const badgeW = Math.max(compact ? 74 : 96, textW + 22);
      const badgeH = compact ? 20 : 23;

      const clampedX = Math.max(badgeW / 2 + 8, Math.min(this.width - badgeW / 2 - 8, badgeFloatX));
      ctx.translate(clampedX, floatY);
      ctx.scale(pop, pop);
      drawRoundedRect(ctx, -badgeW / 2, -badgeH / 2, badgeW, badgeH, 999);
      ctx.fillStyle = effect.bg;
      ctx.fill();
      ctx.strokeStyle = effect.border;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.fillStyle = effect.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(effect.label, 0, 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawCenterTable(ctx, state, metrics, isViewerTurn, now) {
    const { centerX, centerY, centerCardW: cardW, centerCardH: cardH, drawX, discardX, pileY, ringR } = metrics;

    // Bold glossy curved swoosh direction arrows colored to match activeColor
    const flashT = Math.min(1, this.reverseFlash);
    const dir = state.direction >= 0 ? 1 : -1;
    const arrowPaletteMap = {
      red: { main: '#F04438', hi: '#FF8D7E', glow: 'rgba(240, 68, 56, 0.56)', rim: 'rgba(255, 224, 218, 0.72)' },
      yellow: { main: '#F7B724', hi: '#FFE47A', glow: 'rgba(247, 183, 36, 0.56)', rim: 'rgba(255, 248, 212, 0.78)' },
      green: { main: '#2ED16F', hi: '#8AF7B5', glow: 'rgba(46, 209, 111, 0.52)', rim: 'rgba(224, 255, 236, 0.72)' },
      blue: { main: '#3894FA', hi: '#8FC8FF', glow: 'rgba(56, 148, 250, 0.58)', rim: 'rgba(222, 240, 255, 0.76)' }
    };
    const ap = arrowPaletteMap[state.activeColor] || {
      main: '#E8B84B',
      hi: '#FFF0B8',
      glow: 'rgba(232, 184, 75, 0.48)',
      rim: 'rgba(255, 247, 228, 0.65)'
    };

    const orbitR = ringR * (metrics.isMobile ? 1.05 : 1.1);
    const arcSpan = 1.94;
    const maxHalfW = metrics.isMobile ? 6.2 : 9.2;
    const wingHalfW = metrics.isMobile ? 14 : 20;
    const tipArc = (metrics.isMobile ? 24 : 33) / Math.max(40, orbitR);
    const steps = 28;

    ctx.save();
    ctx.translate(centerX, centerY);
    if (flashT > 0) {
      const pop = 1 + Math.sin(flashT * Math.PI) * 0.12;
      ctx.scale(pop, pop);
    }
    ctx.rotate(this.spinAngle);

    for (let a = 0; a < 2; a += 1) {
      ctx.save();
      ctx.rotate(a * Math.PI);

      // Soft outer energy trail dots trailing the arrow tail
      for (let d = 1; d <= 3; d += 1) {
        const dotAng = dir * (-0.11 * d);
        ctx.beginPath();
        ctx.arc(Math.cos(dotAng) * orbitR, Math.sin(dotAng) * orbitR, Math.max(1.2, 3.2 - d * 0.7), 0, Math.PI * 2);
        ctx.fillStyle = ap.hi;
        ctx.globalAlpha = 0.55 - d * 0.14;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Grounded drop-shadow underneath 3D arrow ribbon
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const ang = dir * (t * arcSpan);
        const halfW = 0.9 + Math.pow(t, 1.32) * maxHalfW;
        const rOut = orbitR + halfW;
        const x = Math.cos(ang) * rOut;
        const y = Math.sin(ang) * rOut;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      const endAng = dir * arcSpan;
      const tipAng = dir * (arcSpan + tipArc);
      const backBarAng = dir * (arcSpan - tipArc * 0.14);
      ctx.lineTo(Math.cos(backBarAng) * (orbitR + wingHalfW), Math.sin(backBarAng) * (orbitR + wingHalfW));
      ctx.lineTo(Math.cos(tipAng) * orbitR, Math.sin(tipAng) * orbitR);
      ctx.lineTo(Math.cos(backBarAng) * (orbitR - wingHalfW), Math.sin(backBarAng) * (orbitR - wingHalfW));

      for (let i = steps; i >= 0; i -= 1) {
        const t = i / steps;
        const ang = dir * (t * arcSpan);
        const halfW = 0.9 + Math.pow(t, 1.32) * maxHalfW;
        const rIn = orbitR - halfW;
        ctx.lineTo(Math.cos(ang) * rIn, Math.sin(ang) * rIn);
      }
      ctx.closePath();

      const tailX = orbitR;
      const tailY = 0;
      const headX = Math.cos(tipAng) * orbitR;
      const headY = Math.sin(tipAng) * orbitR;
      const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.12)');
      grad.addColorStop(0.24, ap.main);
      grad.addColorStop(0.72, ap.main);
      grad.addColorStop(1, flashT > 0 ? '#FFF9DF' : ap.hi);

      ctx.shadowColor = flashT > 0 ? 'rgba(255, 232, 138, 0.9)' : ap.glow;
      ctx.shadowBlur = 22 + flashT * 12;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = flashT > 0 ? '#FFFDF0' : ap.rim;
      ctx.lineWidth = metrics.isMobile ? 1.5 : 2;
      ctx.stroke();

      // Inner specular highlight ridge for dimensional sheen
      ctx.beginPath();
      for (let i = 4; i <= steps; i += 1) {
        const t = i / steps;
        const ang = dir * (t * arcSpan);
        const rRidge = orbitR + Math.pow(t, 1.32) * maxHalfW * 0.48;
        const x = Math.cos(ang) * rRidge;
        const y = Math.sin(ang) * rRidge;
        if (i === 4) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = metrics.isMobile ? 1.4 : 2.1;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.restore();
    }
    ctx.restore();

    // 1. Draw Pile (visibly thicker stacked deck when multi-deck / 200+ cards)
    this.drawHitBox = { x: drawX - 6, y: pileY - 6, w: cardW + 12, h: cardH + 34 };
    const drawCount = state.drawPileCount || 0;
    const deckCount = state.deckCount || (state.config?.allowStacking ? 2 : 1);
    const stackDepth =
      deckCount > 1
        ? Math.min(7, Math.max(2, Math.ceil(drawCount / 32)))
        : Math.min(3, Math.max(1, Math.ceil(drawCount / 25)));
    const layerStep = deckCount > 1 ? 2.1 : 2.5;
    const drawScale = 1 + this.drawBump * 0.07;

    ctx.save();
    ctx.translate(drawX + cardW / 2, pileY + cardH / 2);
    ctx.scale(drawScale, drawScale);
    for (let s = stackDepth - 1; s >= 1; s -= 1) {
      drawUnoCardBack(ctx, -cardW / 2 - s * layerStep, -cardH / 2 + s * layerStep, cardW, cardH, {
        dpr: this.dpr,
        shadow: s === stackDepth - 1
      });
    }
    drawUnoCardBack(ctx, -cardW / 2, -cardH / 2, cardW, cardH, { dpr: this.dpr, shadow: true });
    ctx.restore();

    const autoStackDraw =
      isViewerTurn &&
      state.status === 'PLAYING' &&
      state.isStackingActive &&
      Array.isArray(state.playableCardIds) &&
      state.playableCardIds.length === 0;
    const canClickDraw =
      isViewerTurn &&
      !autoStackDraw &&
      (!state.hasDrawnThisTurn || state.isStackingActive) &&
      (state.status === 'PLAYING' || state.status === 'CHALLENGE_WD4');

    if (canClickDraw && (this.hoverDrawPile || state.isStackingActive)) {
      ctx.save();
      drawRoundedRect(ctx, drawX - 2, pileY - 2, cardW + 4, cardH + 4, Math.max(7, cardW * 0.14));
      ctx.lineWidth = 3;
      ctx.strokeStyle = state.isStackingActive ? '#FF6B52' : '#FFD067';
      ctx.stroke();
      ctx.restore();
    }

    // Draw Pile caption pill centered cleanly under Draw Pile
    const drawLabel = autoStackDraw
      ? `Otomatis +${state.pendingDrawCount}...`
      : state.isStackingActive
        ? `Ambil +${state.pendingDrawCount}!`
        : deckCount > 1
          ? metrics.isMobile
            ? `Dek ${drawCount} (${deckCount}x)`
            : `Dek (${drawCount}) · ${deckCount}x`
          : `Dek (${drawCount})`;
    const drawPillW = metrics.isMobile
      ? Math.max(cardW + 10, deckCount > 1 ? 94 : 78)
      : Math.max(cardW + (deckCount > 1 ? 22 : 10), deckCount > 1 ? 104 : 86);
    const drawPillX = drawX + cardW / 2 - drawPillW / 2;
    const drawPillY = pileY + cardH + (deckCount > 1 ? 12 : 7);
    ctx.save();
    drawRoundedRect(ctx, drawPillX, drawPillY, drawPillW, 22, 11);
    ctx.fillStyle = state.isStackingActive ? '#A83328' : '#2C1B10';
    ctx.fill();
    ctx.strokeStyle = state.isStackingActive ? '#FFD067' : 'rgba(251, 241, 222, 0.35)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#FFF7E4';
    ctx.font = `800 ${metrics.isMobile ? 10.5 : 11}px "Nunito", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(drawLabel, drawPillX + drawPillW / 2, drawPillY + 11.5);
    ctx.restore();

    // 2. Discard Pile (hide topCard while its play-flight is still airborne so it lands organically!)
    const inFlightTopIds = new Set(
      this.flights
        .filter((f) => f.kind === 'play' && f.hideTopCardId && now - f.startTime < f.duration)
        .map((f) => f.hideTopCardId)
    );
    const rawDiscards = state.recentDiscards?.length ? state.recentDiscards : state.topCard ? [state.topCard] : [];
    const discards = rawDiscards.filter((c) => !inFlightTopIds.has(c.id));
    const tilts = [-0.07, 0.05, 0];
    const landScale = 1 + this.discardBump * 0.08;

    discards.forEach((card, i) => {
      const isTop = i === discards.length - 1;
      const tilt = isTop ? 0 : tilts[i % tilts.length];
      ctx.save();
      ctx.translate(discardX + cardW / 2, pileY + cardH / 2);
      ctx.rotate(tilt);
      if (isTop && this.discardBump > 0) {
        ctx.scale(landScale, landScale);
      }
      drawUnoCardFace(ctx, card, -cardW / 2, -cardH / 2, cardW, cardH, {
        playable: true,
        isViewerTurn: false,
        enable07Rules: Boolean(state.config?.enable07Rules),
        dpr: this.dpr
      });
      ctx.restore();
    });

    if (this.activeDraggedCard?.playable) {
      const pulse = 0.55 + 0.45 * Math.sin(this.pulseClock * 9);
      const ready = this.activeDraggedCard.readyToDrop;
      ctx.save();
      drawRoundedRect(ctx, discardX - 6, pileY - 6, cardW + 12, cardH + 12, Math.max(10, cardW * 0.16));
      ctx.strokeStyle = ready ? '#7BFFB5' : `rgba(255, 212, 103, ${0.45 + pulse * 0.4})`;
      ctx.lineWidth = ready ? 3.4 : 2.2;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (ready) {
        ctx.font = metrics.isMobile ? '800 10px "Nunito", sans-serif' : '800 11px "Nunito", sans-serif';
        const pillText = 'LEPAS UNTUK MAIN';
        const pw = ctx.measureText(pillText).width + 18;
        const ph = 20;
        const px = discardX + cardW / 2 - pw / 2;
        const py = pileY - ph - 8;
        drawRoundedRect(ctx, px, py, pw, ph, 999);
        ctx.fillStyle = 'rgba(18, 72, 44, 0.94)';
        ctx.fill();
        ctx.strokeStyle = '#7BFFB5';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = '#E8FFF2';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pillText, discardX + cardW / 2, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }
  }

  _drawViewerHand(ctx, state, rawHand, isViewerTurn, metrics, now) {
    this.handHitBoxes = [];
    this.scrollLeftBox = null;
    this.scrollRightBox = null;
    this.handAreaBox = null;
    this.handNeedScroll = false;
    this.lastHandCardPositions.clear();

    const isDealing = Boolean(this.dealRevealCounts);
    const revealedLimit = isDealing ? this.dealRevealCounts.get(this.viewerId) || 0 : rawHand.length;
    const hand = isDealing ? rawHand.slice(0, revealedLimit) : rawHand;

    if (!hand.length) {
      const viewerSeat = state.players?.find((p) => p.id === this.viewerId);
      const isLivePhase = ['PLAYING', 'CHOOSING_COLOR', 'WAITING_DRAWN_ACTION', 'CHALLENGE_WD4'].includes(state.status);
      if (isLivePhase && (viewerSeat?.eliminated || viewerSeat?.finished || viewerSeat?.surrendered || viewerSeat?.waitingNextRound)) {
        const bw = Math.min(this.width - 48, 440);
        const bh = 46;
        const bx = (this.width - bw) / 2;
        const by = this.height - bh - 22;
        const style = viewerSeat.waitingNextRound
          ? { bg: 'rgba(20, 62, 46, 0.94)', border: '#7CE3A6', ink: '#E9FFF2', text: 'BARU BERGABUNG · MENUNGGU RONDE BERIKUTNYA' }
          : viewerSeat.finished
            ? { bg: 'rgba(21, 70, 44, 0.94)', border: '#FFD067', ink: '#FFD067', text: `ANDA JUARA ${viewerSeat.finishRank || 1}! · MENONTON SISA PEMAIN` }
            : viewerSeat.eliminated
              ? { bg: 'rgba(110, 24, 18, 0.94)', border: '#FF755D', ink: '#FFF7E4', text: 'ANDA TERSINGKIR (NO MERCY) · MENONTON SISA PEMAIN' }
              : { bg: 'rgba(54, 34, 22, 0.94)', border: '#E8B84B', ink: '#FFF3DA', text: 'ANDA MENYERAH · MENONTON SISA PEMAIN' };
        ctx.save();
        drawRoundedRect(ctx, bx, by, bw, bh, 15);
        ctx.fillStyle = style.bg;
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = style.border;
        ctx.stroke();
        ctx.fillStyle = style.ink;
        ctx.font = '800 13.5px "Baloo 2", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(style.text, bx + bw / 2, by + bh / 2 + 1, bw - 24);
        ctx.restore();
      }
      return;
    }

    const { isMobile, isMobilePortrait, isCompactLandscape, handBottomInset, pileY, centerCardH } = metrics;
    const playableSet = new Set(isDealing ? [] : state.playableCardIds || []);
    const cornerMinStep = (w) => Math.max(isMobile ? 22 : 28, Math.round(w * 0.38));

    const marginX = isCompactLandscape
      ? Math.max(166, Math.round(this.width * 0.195))
      : isMobilePortrait
        ? 14
        : Math.max(216, Math.round(this.width * 0.165));
    const availW = Math.max(160, this.width - marginX * 2);

    // Check if 1 full-size row fits with every top-left corner rank/icon clearly exposed
    const singleRowW = metrics.handCardW;
    const singleMinStep = cornerMinStep(singleRowW);
    const singleCap = Math.max(2, Math.floor((availW - singleRowW) / singleMinStep) + 1);
    const useMultiRow = hand.length > singleCap;

    let cardH = metrics.handCardH;
    let cardW = metrics.handCardW;
    let bottomInset = handBottomInset;
    let numRows = 1;
    let rowGapY = 0;

    if (useMultiRow) {
      numRows = 2;
      const centerBottom = pileY + centerCardH + (isCompactLandscape ? 14 : 22);
      const availHandH = Math.max(88, this.height - centerBottom);
      const scaleTarget = isCompactLandscape
        ? Math.round(metrics.handCardH * 0.76)
        : isMobilePortrait
          ? Math.round(metrics.handCardH * 0.84)
          : Math.round(metrics.handCardH * 0.78);
      const maxHBySpace = Math.floor((availHandH - (isCompactLandscape ? 10 : 18)) / 1.56);
      cardH = Math.max(isCompactLandscape ? 54 : isMobilePortrait ? 64 : 80, Math.min(scaleTarget, maxHBySpace));
      cardW = Math.max(38, Math.round(cardH * 0.68));
      rowGapY = Math.round(cardH * 0.56);
      bottomInset = isCompactLandscape ? 8 : isMobilePortrait ? 14 : Math.max(16, Math.round(handBottomInset * 0.68));
    }

    const minStep = cornerMinStep(cardW);
    const maxPerRowNoBtn = Math.max(2, Math.floor((availW - cardW) / minStep) + 1);
    const perRowNeededAll = Math.ceil(hand.length / numRows);
    const needScroll = perRowNeededAll > maxPerRowNoBtn;

    const arrowSideReserve = needScroll && isMobilePortrait ? 38 : 0;
    const rowAvailW = Math.max(130, availW - arrowSideReserve * 2);
    const maxPerRow = needScroll ? Math.max(2, Math.floor((rowAvailW - cardW) / minStep) + 1) : maxPerRowNoBtn;
    const pageCapacity = maxPerRow * numRows;

    const startIdx = needScroll ? Math.min(this.handScrollOffset, Math.max(0, hand.length - pageCapacity)) : 0;
    this.handScrollOffset = startIdx;
    const visibleCount = needScroll ? Math.min(pageCapacity, hand.length - startIdx) : hand.length;
    const visibleCards = hand.slice(startIdx, startIdx + visibleCount);

    this.handNeedScroll = needScroll;
    this.handPageSize = pageCapacity;
    this.handPageStep = Math.max(4, Math.floor(pageCapacity / 2));

    // Balance visible cards cleanly across 1 or 2 rows (Row 0 = back/upper row, Row 1 = front/lower row)
    const rowSlices = [];
    if (numRows === 1 || visibleCards.length <= maxPerRow) {
      rowSlices.push({ rowIdx: numRows === 2 ? 1 : 0, cards: visibleCards, offsetInVisible: 0 });
    } else {
      const row0Count = Math.min(maxPerRow, Math.ceil(visibleCards.length / 2));
      rowSlices.push({ rowIdx: 0, cards: visibleCards.slice(0, row0Count), offsetInVisible: 0 });
      rowSlices.push({ rowIdx: 1, cards: visibleCards.slice(row0Count), offsetInVisible: row0Count });
    }

    const frontBaseY = this.height - cardH - bottomInset;
    const topRowY = frontBaseY - (rowSlices.length > 1 ? rowGapY : 0);
    const items = [];
    let minRowX = this.width;
    let maxRowRight = 0;
    let representativeStepX = minStep;

    const slideShiftX = this.handScrollSlidePx + this.handDragOffsetPx;

    for (const slice of rowSlices) {
      const rCards = slice.cards;
      if (!rCards.length) continue;
      const stepX =
        rCards.length <= 1
          ? 0
          : Math.min(cardW + 8, Math.max(minStep, (rowAvailW - cardW) / (rCards.length - 1)));
      if (stepX > 0) representativeStepX = stepX;
      const rowW = cardW + stepX * Math.max(0, rCards.length - 1);
      const rowStartX = (this.width - rowW) / 2;
      const rowY = slice.rowIdx === 0 && rowSlices.length > 1 ? topRowY : frontBaseY;

      minRowX = Math.min(minRowX, rowStartX);
      maxRowRight = Math.max(maxRowRight, rowStartX + rowW);

      rCards.forEach((card, j) => {
        const handIndex = startIdx + slice.offsetInVisible + j;
        const isPlayable = isViewerTurn && playableSet.has(card.id);
        const isHovered = !isMobile && this.hoverHandIndex === handIndex;
        const isTouchPeek = this.touchPeekIndex === handIndex;
        const isFocused = this.showFocusRing && this.selectedCardIndex === handIndex;
        const isActiveFocus = isHovered || isFocused || isTouchPeek;
        const isNewlyDrawn = this.newlyDrawnCardId === card.id && now < this.newlyDrawnUntil;
        const isDimmed = !isViewerTurn || !isPlayable;

        let lift = 0;
        if (isPlayable) {
          lift = isActiveFocus ? (isCompactLandscape ? 16 : 20) : isCompactLandscape ? 9 : isMobile ? 10 : 13;
        } else if (isActiveFocus) {
          lift = isTouchPeek ? 16 : 10;
        } else if (isNewlyDrawn) {
          lift = 6;
        }

        const cx = rowStartX + j * stepX + slideShiftX;
        const cy = rowY - lift;

        items.push({
          rowIdx: slice.rowIdx,
          card,
          handIndex,
          isPlayable,
          isActiveFocus,
          isTouchPeek,
          isNewlyDrawn,
          isDimmed,
          lift,
          cx,
          cy
        });
      });
    }

    this.handStepPx = Math.max(18, representativeStepX);
    this.handAreaBox = {
      x: Math.max(0, minRowX - 18),
      y: Math.max(0, topRowY - 22),
      w: Math.min(this.width, maxRowRight - minRowX + 36),
      h: Math.min(this.height, cardH + (rowSlices.length > 1 ? rowGapY : 0) + 32)
    };

    // Paint strictly in natural row-and-left-to-right order so playable cards NEVER bury neighbors' corners
    let focusedOverlayItem = null;
    let draggedOverlayItem = null;
    const draggedId = this.activeDraggedCard?.cardId;
    const returningId = this.dragReturnCard?.cardId;

    for (const it of items) {
      if (it.card.id === draggedId || it.card.id === returningId) {
        draggedOverlayItem = it;
        continue;
      }
      if (it.isActiveFocus && (!isMobile || it.isTouchPeek)) {
        focusedOverlayItem = it;
      }
      this.lastHandCardPositions.set(it.card.id, { x: it.cx, y: it.cy, w: cardW, h: cardH });

      drawUnoCardFace(ctx, it.card, it.cx, it.cy, cardW, cardH, {
        playable: it.isPlayable,
        isViewerTurn,
        selected: it.isPlayable && it.isActiveFocus,
        dimmed: it.isDimmed,
        enable07Rules: Boolean(state.config?.enable07Rules),
        dpr: this.dpr
      });

      if (it.isNewlyDrawn) {
        const pulse = 0.5 + 0.5 * Math.sin(this.pulseClock * 9);
        drawRoundedRect(ctx, it.cx - 2, it.cy - 2, cardW + 4, cardH + 4, Math.max(8, cardW * 0.14));
        ctx.strokeStyle = `rgba(156, 210, 255, ${0.45 + pulse * 0.5})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      // Push card hitbox in exact paint order; _hitTestHand scans in reverse
      this.handHitBoxes.push({
        handIndex: it.handIndex,
        card: it.card,
        playable: it.isPlayable,
        x: it.cx,
        y: it.cy,
        w: cardW,
        h: cardH
      });
    }

    // Repaint only actively desktop-hovered / touch-peeked / keyboard-focused single card on top for crystal inspection
    if (focusedOverlayItem) {
      const it = focusedOverlayItem;
      drawUnoCardFace(ctx, it.card, it.cx, it.cy, cardW, cardH, {
        playable: it.isPlayable,
        isViewerTurn,
        selected: true,
        dimmed: it.isDimmed,
        enable07Rules: Boolean(state.config?.enable07Rules),
        dpr: this.dpr
      });
      this.handHitBoxes.push({
        handIndex: it.handIndex,
        card: it.card,
        playable: it.isPlayable,
        x: it.cx,
        y: it.cy,
        w: cardW,
        h: cardH
      });
    }

    // Render pulled/dragged or snapping-back card floating above hand & table
    if (draggedOverlayItem) {
      const it = draggedOverlayItem;
      const offX = this.activeDraggedCard ? this.activeDraggedCard.dragX : this.dragReturnCard.offsetX;
      const offY = this.activeDraggedCard ? this.activeDraggedCard.dragY : this.dragReturnCard.offsetY;
      const scale = this.activeDraggedCard ? (this.activeDraggedCard.readyToDrop ? 1.12 : 1.07) : 1.02;
      const dx = it.cx + offX;
      const dy = it.cy + offY;
      this.lastHandCardPositions.set(it.card.id, { x: dx, y: dy, w: cardW, h: cardH });
      ctx.save();
      ctx.translate(dx + cardW / 2, dy + cardH / 2);
      ctx.scale(scale, scale);
      drawUnoCardFace(ctx, it.card, -cardW / 2, -cardH / 2, cardW, cardH, {
        playable: it.isPlayable,
        isViewerTurn,
        selected: true,
        dimmed: !it.isPlayable && isViewerTurn,
        enable07Rules: Boolean(state.config?.enable07Rules),
        dpr: this.dpr
      });
      ctx.restore();
    }

    const baseY = topRowY;
    const totalFanW = Math.max(cardW, maxRowRight - minRowX);
    const startX = minRowX;
    const isCrowded = useMultiRow || (visibleCards.length > 1 && representativeStepX < cardW * 0.72);
    const isVeryCrowded = useMultiRow && visibleCards.length >= 24;

    // Viewer hand swap/pass highlight banner & glow frame so card swaps are unmistakable
    if (this.viewerHandSwapFlashUntil > now && items.length > 0) {
      const rem = (this.viewerHandSwapFlashUntil - now) / 2900;
      const flashAlpha = rem < 0.2 ? Math.max(0, rem / 0.2) : 1;
      const pulse = 0.55 + 0.45 * Math.sin(this.pulseClock * 10);
      const padX = 12;
      const padY = 10;
      const frameX = Math.max(8, startX - padX);
      const frameW = Math.min(this.width - 16, totalFanW + padX * 2);
      const frameY = baseY - padY;
      const frameH = (rowSlices.length > 1 ? rowGapY : 0) + cardH + padY * 2;

      ctx.save();
      ctx.globalAlpha = flashAlpha;
      drawRoundedRect(ctx, frameX, frameY, frameW, frameH, 16);
      ctx.strokeStyle = `rgba(255, 208, 103, ${0.45 + pulse * 0.5})`;
      ctx.lineWidth = 3.2;
      ctx.shadowColor = 'rgba(156, 210, 255, 0.72)';
      ctx.shadowBlur = 16;
      ctx.stroke();
      ctx.shadowBlur = 0;

      if (this.viewerHandSwapLabel) {
        ctx.font = metrics.isMobile ? '800 11px "Nunito", sans-serif' : '800 12.5px "Nunito", sans-serif';
        const lw = ctx.measureText(this.viewerHandSwapLabel).width;
        const pw = Math.min(this.width - 28, Math.max(170, lw + 32));
        const ph = 26;
        const px = this.width / 2 - pw / 2;
        const py = baseY - (isVeryCrowded ? 42 : isCrowded ? 36 : 30);
        drawRoundedRect(ctx, px, py, pw, ph, 999);
        ctx.fillStyle = 'rgba(20, 48, 72, 0.96)';
        ctx.fill();
        ctx.strokeStyle = '#FFD067';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#FFD067';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.viewerHandSwapLabel, this.width / 2, py + ph / 2 + 0.5, pw - 16);
      }
      ctx.restore();
    }

    // Viewer seat feedback badge (e.g. +1 AMBIL KARTU / UNO! / DI-SKIP!) just above viewer hand
    const rawViewerEff = this.viewerHandSwapFlashUntil > now ? null : this.seatEffects.get(this.viewerId);
    const viewerEff = rawViewerEff && now >= rawViewerEff.startTime ? rawViewerEff : null;
    if (viewerEff) {
      const elapsed = now - viewerEff.startTime;
      const prog = Math.max(0, Math.min(1, elapsed / viewerEff.duration));
      const pop = prog < 0.18 ? easeOutBack(prog / 0.18) : 1;
      const alpha = prog > 0.78 ? Math.max(0, 1 - (prog - 0.78) / 0.22) : 1;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '800 12px "Nunito", sans-serif';
      const tw = ctx.measureText(viewerEff.label).width;
      const bw = Math.max(104, tw + 26);
      const bh = 25;
      ctx.translate(this.width / 2, baseY - (isVeryCrowded ? 34 : isCrowded ? 28 : 22));
      ctx.scale(pop, pop);
      drawRoundedRect(ctx, -bw / 2, -bh / 2, bw, bh, 999);
      ctx.fillStyle = viewerEff.bg;
      ctx.fill();
      ctx.strokeStyle = viewerEff.border;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = viewerEff.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(viewerEff.label, 0, 0.5);
      ctx.restore();
    }

    if (needScroll) {
      const btnSize = isCompactLandscape ? 36 : 42;
      const groupMidY = (topRowY + frontBaseY + cardH) / 2;
      const btnY = groupMidY - btnSize / 2;
      const hasLeftPlayable =
        isViewerTurn && hand.slice(0, startIdx).some((c) => playableSet.has(c.id));
      const hasRightPlayable =
        isViewerTurn && hand.slice(startIdx + visibleCount).some((c) => playableSet.has(c.id));

      if (startIdx > 0) {
        const lx = Math.max(6, startX - btnSize - 8);
        this.scrollLeftBox = { x: lx, y: btnY, w: btnSize, h: btnSize };
        drawRoundedRect(ctx, lx, btnY, btnSize, btnSize, 12);
        ctx.fillStyle = hasLeftPlayable ? '#683E10' : '#3A2415';
        ctx.fill();
        ctx.strokeStyle = hasLeftPlayable ? '#FFE27A' : '#F5B83D';
        ctx.lineWidth = hasLeftPlayable ? 2.6 : 2;
        ctx.stroke();
        ctx.fillStyle = '#FFF7E4';
        ctx.font = '800 19px "Baloo 2", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('<', lx + btnSize / 2, btnY + btnSize / 2 + 1);
      }

      if (startIdx + visibleCount < hand.length) {
        const rx = Math.min(this.width - btnSize - 6, maxRowRight + 8);
        this.scrollRightBox = { x: rx, y: btnY, w: btnSize, h: btnSize };
        drawRoundedRect(ctx, rx, btnY, btnSize, btnSize, 12);
        ctx.fillStyle = hasRightPlayable ? '#683E10' : '#3A2415';
        ctx.fill();
        ctx.strokeStyle = hasRightPlayable ? '#FFE27A' : '#F5B83D';
        ctx.lineWidth = hasRightPlayable ? 2.6 : 2;
        ctx.stroke();
        ctx.fillStyle = '#FFF7E4';
        ctx.font = '800 19px "Baloo 2", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('>', rx + btnSize / 2, btnY + btnSize / 2 + 1);
      }

      // Page pill showing exact visible range & off-page playable cue
      const rangeText = `${startIdx + 1}-${startIdx + visibleCount} / ${hand.length} kartu`;
      ctx.save();
      ctx.font = isCompactLandscape ? '800 10px "Nunito", sans-serif' : '800 11px "Nunito", sans-serif';
      const rw = ctx.measureText(rangeText).width + 20;
      const rh = 20;
      const rpx = this.width / 2 - rw / 2;
      const rpy = topRowY - rh - 6;
      drawRoundedRect(ctx, rpx, rpy, rw, rh, 999);
      ctx.fillStyle = 'rgba(28, 17, 9, 0.86)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 184, 61, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#FFE4A3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(rangeText, this.width / 2, rpy + rh / 2 + 0.5);
      ctx.restore();
    }
  }

  _drawRipples(ctx, now) {
    for (const r of this.ripples) {
      const prog = Math.max(0, Math.min(1, (now - r.startTime) / r.duration));
      const eased = easeOutCubic(prog);
      const radius = r.startR + (r.endR - r.startR) * eased;
      ctx.save();
      ctx.globalAlpha = (1 - prog) * 0.78;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(1.5, r.lineWidth * (1 - prog * 0.6));
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawFlights(ctx, now) {
    for (const f of this.flights) {
      const elapsed = now - f.startTime;
      if (elapsed < 0) continue;
      const prog = Math.max(0, Math.min(1, elapsed / f.duration));
      const t = easeOutCubic(prog);

      // Quadratic bezier arc
      const midX = (f.fromX + f.toX) / 2;
      const midY = Math.min(f.fromY, f.toY) - f.arcHeight;
      const inv = 1 - t;
      const x = inv * inv * f.fromX + 2 * inv * t * midX + t * t * f.toX;
      const y = inv * inv * f.fromY + 2 * inv * t * midY + t * t * f.toY;
      const scale = 1 + Math.sin(t * Math.PI) * 0.14;
      const rot = f.startRot + (f.endRot - f.startRot) * t;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(scale, scale);

      if (f.faceUp && f.card) {
        drawUnoCardFace(ctx, f.card, -f.cardW / 2, -f.cardH / 2, f.cardW, f.cardH, {
          playable: true,
          isViewerTurn: false,
          selected: true,
          enable07Rules: Boolean(this.state?.config?.enable07Rules),
          dpr: this.dpr
        });
      } else {
        drawUnoCardBack(ctx, -f.cardW / 2, -f.cardH / 2, f.cardW, f.cardH, {
          dpr: this.dpr,
          shadow: true
        });
      }
      ctx.restore();
    }
  }

  _drawHandTransfers(ctx, now) {
    if (!this.handTransfers.length) return;
    for (const tr of this.handTransfers) {
      const elapsed = now - tr.startTime;
      if (elapsed < 0) continue;
      const prog = Math.max(0, Math.min(1, elapsed / tr.duration));
      // Smooth easeInOutCubic so players visually track the entire hand exchange across the table
      const t = prog < 0.5 ? 4 * prog * prog * prog : 1 - Math.pow(-2 * prog + 2, 3) / 2;
      const inv = 1 - t;
      const x = inv * inv * tr.fromX + 2 * inv * t * tr.ctrlX + t * t * tr.toX;
      const y = inv * inv * tr.fromY + 2 * inv * t * tr.ctrlY + t * t * tr.toY;
      const dx = 2 * inv * (tr.ctrlX - tr.fromX) + 2 * t * (tr.toX - tr.ctrlX);
      const dy = 2 * inv * (tr.ctrlY - tr.fromY) + 2 * t * (tr.toY - tr.ctrlY);
      const tangentAngle = Math.atan2(dy, dx);
      const alpha = prog > 0.85 ? Math.max(0, 1 - (prog - 0.85) / 0.15) : 1;

      ctx.save();
      ctx.globalAlpha = alpha * 0.72;
      ctx.strokeStyle = tr.accent;
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(tr.fromX, tr.fromY);
      ctx.quadraticCurveTo(tr.ctrlX, tr.ctrlY, tr.toX, tr.toY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Arrowhead near destination seat so direction of transfer is crystal clear
      const tipT = 0.88;
      const tipInv = 1 - tipT;
      const tipX = tipInv * tipInv * tr.fromX + 2 * tipInv * tipT * tr.ctrlX + tipT * tipT * tr.toX;
      const tipY = tipInv * tipInv * tr.fromY + 2 * tipInv * tipT * tr.ctrlY + tipT * tipT * tr.toY;
      const tipDx = 2 * tipInv * (tr.ctrlX - tr.fromX) + 2 * tipT * (tr.toX - tr.ctrlX);
      const tipDy = 2 * tipInv * (tr.ctrlY - tr.fromY) + 2 * tipT * (tr.toY - tr.ctrlY);
      ctx.save();
      ctx.translate(tipX, tipY);
      ctx.rotate(Math.atan2(tipDy, tipDx));
      ctx.fillStyle = tr.accent;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, -6.5);
      ctx.lineTo(-6, 6.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Draw fanned bundle of card backs gliding along the curve
      ctx.globalAlpha = alpha;
      const scale = 1 + Math.sin(t * Math.PI) * 0.22;
      ctx.translate(x, y);
      ctx.rotate(tangentAngle * 0.22);
      ctx.scale(scale, scale);

      ctx.shadowColor = tr.accent;
      ctx.shadowBlur = 16;
      const fanCount = tr.cardCount;
      for (let i = 0; i < fanCount; i += 1) {
        const offset = i - (fanCount - 1) / 2;
        ctx.save();
        ctx.translate(offset * 7, Math.abs(offset) * 2.5);
        ctx.rotate(offset * 0.14);
        drawUnoCardBack(ctx, -tr.cardW / 2, -tr.cardH / 2, tr.cardW, tr.cardH, {
          dpr: this.dpr,
          shadow: i === 0
        });
        ctx.restore();
      }
      ctx.restore();
    }
  }

  _drawEmoteBubbles(ctx, metrics, now) {
    if (this.emoteBubbles.size === 0) return;

    for (const [pid, em] of this.emoteBubbles.entries()) {
      const anchor = metrics.anchors.get(pid);
      if (!anchor) continue;
      const elapsed = now - em.startTime;
      if (elapsed < 0 || elapsed >= em.duration) continue;
      const prog = elapsed / em.duration;
      const enter = prog < 0.16 ? easeOutBack(prog / 0.16) : 1;
      const alpha = prog > 0.8 ? Math.max(0, 1 - (prog - 0.8) / 0.2) : 1;
      const wobble = this.reducedMotion ? 0 : Math.sin(elapsed * 0.014) * 0.055 * Math.max(0, 1 - prog);

      let bx = anchor.x;
      let by = anchor.y;
      let tailDir = 'down';
      if (anchor.isViewer) {
        bx = metrics.isMobile ? metrics.centerX : Math.max(138, metrics.centerX - 110);
        const handTop = this.handAreaBox ? this.handAreaBox.y : this.height - metrics.handCardH;
        by = Math.max(54, handTop - (metrics.isCompactLandscape ? 26 : metrics.isMobile ? 38 : 48));
        tailDir = 'down';
      } else if (anchor.slot === 'top' || anchor.slot === 'top_left' || anchor.slot === 'top_right') {
        bx = anchor.x;
        by = metrics.isCompactLandscape ? 64 : 114;
        tailDir = 'up';
      } else if (anchor.slot === 'left') {
        bx = metrics.isCompactLandscape ? 94 : 148;
        by = Math.max(metrics.isCompactLandscape ? 54 : 88, Math.min(this.height - (metrics.isCompactLandscape ? 94 : 150), anchor.y - 10));
        tailDir = 'left';
      } else if (anchor.slot === 'right') {
        bx = this.width - (metrics.isCompactLandscape ? 94 : 148);
        by = Math.max(metrics.isCompactLandscape ? 54 : 88, Math.min(this.height - (metrics.isCompactLandscape ? 94 : 150), anchor.y - 10));
        tailDir = 'right';
      } else {
        bx = Math.max(66, Math.min(this.width - 66, anchor.x));
        by = 90;
        tailDir = 'up';
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '800 13px "Nunito", sans-serif';
      const labelW = ctx.measureText(em.text).width;
      const bw = Math.max(108, labelW + 62);
      const bh = 46;
      const clampedX = Math.max(bw / 2 + 10, Math.min(this.width - bw / 2 - 10, bx));

      ctx.translate(clampedX, by - (1 - enter) * 10);
      ctx.rotate(wobble);
      ctx.scale(enter, enter);

      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;

      // Bubble tail
      ctx.beginPath();
      if (tailDir === 'down') {
        ctx.moveTo(-7, bh / 2 - 2);
        ctx.lineTo(0, bh / 2 + 9);
        ctx.lineTo(7, bh / 2 - 2);
      } else if (tailDir === 'up') {
        ctx.moveTo(-7, -bh / 2 + 2);
        ctx.lineTo(0, -bh / 2 - 9);
        ctx.lineTo(7, -bh / 2 + 2);
      } else if (tailDir === 'left') {
        ctx.moveTo(-bw / 2 + 2, -6);
        ctx.lineTo(-bw / 2 - 9, 0);
        ctx.lineTo(-bw / 2 + 2, 6);
      } else {
        ctx.moveTo(bw / 2 - 2, -6);
        ctx.lineTo(bw / 2 + 9, 0);
        ctx.lineTo(bw / 2 - 2, 6);
      }
      ctx.closePath();
      ctx.fillStyle = em.border;
      ctx.fill();

      drawRoundedRect(ctx, -bw / 2, -bh / 2, bw, bh, 23);
      ctx.fillStyle = em.bg;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = em.border;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      const stickerImg = this._getEmoteImage(em.img);
      if (stickerImg) {
        ctx.drawImage(stickerImg, -bw / 2 + 7, -18, 36, 36);
      } else {
        ctx.font = '20px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(em.face, -bw / 2 + 12, 1);
      }

      ctx.fillStyle = em.ink;
      ctx.font = '800 13px "Nunito", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(em.text, -bw / 2 + 48, 1);
      ctx.restore();
    }
  }

  _drawTargetPointerArrow(ctx, metrics, targetPlayerId, orbitRadius, color, elapsed) {
    if (!targetPlayerId) return;
    const anchor = metrics.anchors.get(targetPlayerId);
    if (!anchor) return;
    const dx = anchor.x - metrics.centerX;
    const dy = anchor.y - metrics.centerY;
    const angle = Math.atan2(dy, dx);
    const bounce = this.reducedMotion ? 0 : Math.sin(elapsed * 0.018) * 5;

    ctx.save();
    ctx.rotate(angle);
    ctx.translate(orbitRadius + bounce, 0);

    // Sleek small pointer triangle + stem pointing directly toward the player
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-4, -10);
    ctx.lineTo(-1, -4);
    ctx.lineTo(-12, -4);
    ctx.lineTo(-12, 4);
    ctx.lineTo(-1, 4);
    ctx.lineTo(-4, 10);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#FFF9EC';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  }

  _computeZoomShake(prog) {
    if (this.reducedMotion) {
      return { scale: 1, shakeX: 0, shakeY: 0, rot: 0 };
    }
    if (prog < 0.16) {
      const t = prog / 0.16;
      return { scale: 0.28 + easeOutBack(t) * 0.88, shakeX: 0, shakeY: 0, rot: 0 };
    }
    if (prog < 0.68) {
      const sp = (prog - 0.16) / 0.52;
      const decay = (1 - sp) ** 1.3;
      return {
        scale: 1.04 + Math.sin(sp * Math.PI * 6) * 0.11 * decay,
        shakeX: Math.sin(sp * Math.PI * 10) * 9 * decay,
        shakeY: Math.cos(sp * Math.PI * 8) * 5 * decay,
        rot: Math.sin(sp * Math.PI * 9) * 0.085 * decay
      };
    }
    if (prog > 0.78) {
      const ep = (prog - 0.78) / 0.22;
      return { scale: 1 - ep * 0.22, shakeX: 0, shakeY: 0, rot: 0 };
    }
    return { scale: 1, shakeX: 0, shakeY: 0, rot: 0 };
  }

  _drawRevealStrip(ctx, metrics, now) {
    const strip = this.revealStrip;
    if (!strip || !Array.isArray(strip.cards) || strip.cards.length === 0) return;
    if (now < strip.startTime) return;
    const elapsed = now - strip.startTime;
    const prog = Math.max(0, Math.min(1, elapsed / strip.duration));
    const alpha = prog > 0.86 ? Math.max(0, 1 - (prog - 0.86) / 0.14) : 1;

    const stepMs = strip.stepMs || 430;
    const revealedSoFarCount = Math.max(1, Math.min(strip.cards.length, Math.floor(elapsed / stepMs) + 1));
    const isFinishedReveal = revealedSoFarCount >= strip.cards.length;
    const revealedSlice = strip.cards.slice(0, revealedSoFarCount);

    const maxShow = metrics.isMobile ? 5 : 7;
    const shown = revealedSlice.slice(-maxShow);
    const extraCount = Math.max(0, revealedSlice.length - shown.length);
    const cw = metrics.isCompactLandscape ? 30 : metrics.isMobile ? 36 : 46;
    const ch = metrics.isCompactLandscape ? 42 : metrics.isMobile ? 52 : 66;
    const gap = metrics.isCompactLandscape ? 5 : 7;
    const cardsW = shown.length * cw + Math.max(0, shown.length - 1) * gap + (extraCount > 0 ? 32 : 0);
    const boxW = Math.max(metrics.isCompactLandscape ? 210 : metrics.isMobile ? 245 : 330, cardsW + 28);
    const boxH = ch + (metrics.isCompactLandscape ? 28 : 38);
    const bx = Math.max(12, Math.min(this.width - boxW - 12, metrics.centerX - boxW / 2));
    const handLimitY = (this.handAreaBox ? this.handAreaBox.y : this.height - metrics.handCardH) - boxH - 10;
    const rawBy = metrics.isCompactLandscape
      ? Math.min(handLimitY, metrics.centerY + metrics.centerCardH * 0.44)
      : Math.min(handLimitY, metrics.centerY + metrics.centerCardH * 0.66);
    const by = Math.max(metrics.isCompactLandscape ? 42 : 84, rawBy);

    ctx.save();
    ctx.globalAlpha = alpha;
    drawRoundedRect(ctx, bx, by, boxW, boxH, 16);
    ctx.fillStyle = 'rgba(22, 13, 8, 0.96)';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = strip.targetColor || '#FFD067';
    ctx.stroke();

    const headerTitle = isFinishedReveal
      ? `COLOR ROULETTE (${strip.colorLabel}) · ${strip.victimName} +${strip.totalCount}!`
      : `MENGGALI WARNA ${strip.colorLabel}... (+${revealedSoFarCount})`;

    ctx.fillStyle = '#FFD067';
    ctx.font = `800 ${metrics.isMobile ? 10.5 : 12}px "Nunito", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(headerTitle, bx + boxW / 2, by + 7, boxW - 22);

    let sx = bx + (boxW - cardsW) / 2;
    const sy = by + 27;
    if (extraCount > 0) {
      ctx.fillStyle = '#FFF7E4';
      ctx.font = '800 12px "Baloo 2", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+${extraCount}`, sx + 14, sy + ch / 2);
      sx += 36;
    }

    const enable07Rules = Boolean(this.state?.config?.enable07Rules);
    for (let i = 0; i < shown.length; i += 1) {
      const globalIdx = revealedSoFarCount - shown.length + i;
      const cardAge = elapsed - globalIdx * stepMs;
      const popT = Math.max(0, Math.min(1, cardAge / 240));
      const popScale = this.reducedMotion ? 1 : 0.72 + 0.28 * easeOutBack(popT);
      const slideY = this.reducedMotion ? 0 : (1 - easeOutCubic(popT)) * -12;
      const isHitCard =
        isFinishedReveal &&
        globalIdx === strip.cards.length - 1 &&
        (!strip.targetColorKey || shown[i].color === strip.targetColorKey);

      const cx = sx + i * (cw + gap) + cw / 2;
      const cy = sy + ch / 2 + slideY;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(popScale, popScale);
      drawUnoCardFace(ctx, shown[i], -cw / 2, -ch / 2, cw, ch, {
        playable: isHitCard,
        isViewerTurn: false,
        selected: isHitCard,
        enable07Rules,
        dpr: this.dpr
      });
      if (isHitCard) {
        drawRoundedRect(ctx, -cw / 2 - 2, -ch / 2 - 2, cw + 4, ch + 4, 8);
        ctx.strokeStyle = '#FFD067';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  _drawCenterBanner(ctx, metrics, now) {
    const b = this.centerBanner;
    if (!b || now < b.startTime) return;
    const elapsed = now - b.startTime;
    const prog = Math.max(0, Math.min(1, elapsed / b.duration));
    const alpha = prog > 0.78 ? Math.max(0, 1 - (prog - 0.78) / 0.22) : 1;
    const isMobile = metrics.isMobile;

    // 1. Dramatic "UNO!" Zoom-Shake Stamp with Directional Pointer Arrow
    if (b.style === 'uno_zoom') {
      const zs = this._computeZoomShake(prog);
      const orbitR = isMobile ? 74 : 98;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(metrics.centerX, metrics.centerY);

      // Directional arrow toward the UNO caller (drawn unshaken around center)
      this._drawTargetPointerArrow(ctx, metrics, b.targetPlayerId, orbitR, '#FFD467', elapsed);

      // Apply Zoom Shake transform to the big UNO! display stamp
      ctx.translate(zs.shakeX, zs.shakeY);
      ctx.rotate(zs.rot);
      ctx.scale(zs.scale, zs.scale);

      // Glowing radial sunburst halo
      const haloR = isMobile ? 64 : 88;
      const halo = ctx.createRadialGradient(0, 0, 10, 0, 0, haloR);
      halo.addColorStop(0, 'rgba(255, 214, 92, 0.75)');
      halo.addColorStop(0.55, 'rgba(217, 40, 32, 0.45)');
      halo.addColorStop(1, 'rgba(217, 40, 32, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Big tilted UNO! text
      ctx.save();
      ctx.rotate(-0.15);
      const unoFont = isMobile ? '800 48px "Baloo 2", sans-serif' : '800 68px "Baloo 2", sans-serif';
      ctx.font = unoFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = isMobile ? 9 : 12;
      ctx.strokeStyle = '#3A180D';
      ctx.strokeText('UNO!', 0, -4);

      const textGrad = ctx.createLinearGradient(0, -34, 0, 26);
      textGrad.addColorStop(0, '#FFF4B8');
      textGrad.addColorStop(0.45, '#FFD048');
      textGrad.addColorStop(1, '#F26B21');
      ctx.fillStyle = textGrad;
      ctx.fillText('UNO!', 0, -4);
      ctx.restore();

      // Player name pill right beneath UNO!
      if (b.subtitle) {
        ctx.font = isMobile ? '800 12px "Nunito", sans-serif' : '800 14px "Nunito", sans-serif';
        const sw = ctx.measureText(b.subtitle).width;
        const pw = Math.max(84, sw + 28);
        const ph = isMobile ? 24 : 28;
        const py = isMobile ? 26 : 36;
        drawRoundedRect(ctx, -pw / 2, py, pw, ph, 999);
        ctx.fillStyle = 'rgba(43, 24, 14, 0.94)';
        ctx.fill();
        ctx.strokeStyle = '#FFD467';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#FFF7E4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.subtitle, 0, py + ph / 2 + 0.5);
      }

      ctx.restore();
      return;
    }

    // 2. Dramatic Large REVERSE Loop Logo (matching 2-arrow circular glyph) + Zoom Shake + Directional Spin
    if (b.style === 'reverse_zoom') {
      const zs = this._computeZoomShake(prog);
      const r = isMobile ? 38 : 50;
      const dir = b.direction >= 0 ? 1 : -1;
      const spinTurn = this.reducedMotion ? 0 : dir * easeOutCubic(Math.min(1, prog / 0.72)) * Math.PI * 2;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(metrics.centerX + zs.shakeX, metrics.centerY - 8 + zs.shakeY);
      ctx.scale(zs.scale, zs.scale);

      // Warm radial glow halo behind spinning reverse disc
      const halo = ctx.createRadialGradient(0, 0, 8, 0, 0, r * 1.65);
      halo.addColorStop(0, 'rgba(255, 212, 103, 0.56)');
      halo.addColorStop(1, 'rgba(255, 212, 103, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.65, 0, Math.PI * 2);
      ctx.fill();

      // Spinning warm walnut-and-brass tabletop medallion with glowing ivory-gold curved arrows
      ctx.save();
      ctx.rotate(spinTurn + zs.rot * 0.45);

      // Outer antique brass bezel with soft drop shadow
      ctx.shadowColor = 'rgba(0, 0, 0, 0.56)';
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 7;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      const bezelGrad = ctx.createLinearGradient(-r, -r, r, r);
      bezelGrad.addColorStop(0, '#FFF1BA');
      bezelGrad.addColorStop(0.45, '#E3A42B');
      bezelGrad.addColorStop(1, '#8C540E');
      ctx.fillStyle = bezelGrad;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.lineWidth = isMobile ? 2.2 : 2.8;
      ctx.strokeStyle = '#FFF8EA';
      ctx.stroke();

      // Inner deep roasted walnut face matching Meja Main's wood & felt palette
      const innerR = r * 0.84;
      ctx.beginPath();
      ctx.arc(0, 0, innerR, 0, Math.PI * 2);
      const faceGrad = ctx.createRadialGradient(-innerR * 0.28, -innerR * 0.3, 3, 0, 0, innerR);
      faceGrad.addColorStop(0, '#5A341B');
      faceGrad.addColorStop(0.6, '#361E10');
      faceGrad.addColorStop(1, '#1E1008');
      ctx.fillStyle = faceGrad;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(255, 212, 103, 0.52)';
      ctx.stroke();

      // Subtle inner brass hairline compass ring
      ctx.beginPath();
      ctx.arc(0, 0, innerR * 0.86, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 226, 150, 0.22)';
      ctx.stroke();

      // Orient sleek curved ivory-gold arrows with actual spin direction
      ctx.save();
      ctx.scale(dir, 1);
      const rOut = innerR * 0.67;
      const rIn = innerR * 0.44;
      const rMid = (rOut + rIn) / 2;
      const headWing = innerR * 0.21;
      const arrowGrad = ctx.createLinearGradient(-rOut, -rOut, rOut, rOut);
      arrowGrad.addColorStop(0, '#FFFBF0');
      arrowGrad.addColorStop(0.55, '#FFE08A');
      arrowGrad.addColorStop(1, '#E6A229');

      for (let k = 0; k < 2; k += 1) {
        ctx.save();
        ctx.rotate(k * Math.PI);
        const aStart = 0.16;
        const aEnd = Math.PI * 0.72;
        const aTip = Math.PI * 0.94;

        ctx.beginPath();
        ctx.arc(0, 0, rOut, aStart, aEnd, false);
        ctx.lineTo(Math.cos(aEnd) * (rMid + headWing), Math.sin(aEnd) * (rMid + headWing));
        ctx.lineTo(Math.cos(aTip) * rMid, Math.sin(aTip) * rMid);
        ctx.lineTo(Math.cos(aEnd) * Math.max(4, rMid - headWing), Math.sin(aEnd) * Math.max(4, rMid - headWing));
        ctx.arc(0, 0, rIn, aEnd, aStart, true);
        ctx.closePath();

        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = arrowGrad;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255, 252, 240, 0.7)';
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
      ctx.restore();

      if (b.subtitle) {
        ctx.font = isMobile ? '800 11.5px "Nunito", sans-serif' : '800 13px "Nunito", sans-serif';
        const sw = ctx.measureText(b.subtitle).width;
        const pw = Math.max(108, sw + 26);
        const ph = isMobile ? 23 : 26;
        const py = r + 10;
        drawRoundedRect(ctx, -pw / 2, py, pw, ph, 999);
        ctx.fillStyle = 'rgba(43, 24, 14, 0.94)';
        ctx.fill();
        ctx.strokeStyle = '#FFD067';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#FFF7E4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.subtitle, 0, py + ph / 2 + 0.5);
      }

      ctx.restore();
      return;
    }

    // 3. Dramatic Large SKIP Emblem + Zoom Shake + Directional Pointer Arrow
    if (b.style === 'skip_zoom') {
      const zs = this._computeZoomShake(prog);
      const r = isMobile ? 34 : 46;
      const orbitR = isMobile ? 68 : 88;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(metrics.centerX, metrics.centerY);

      // Directional arrow toward the skipped player
      this._drawTargetPointerArrow(ctx, metrics, b.targetPlayerId, orbitR, '#FF6B52', elapsed);

      // Apply Zoom Shake transform to the large SKIP logo
      ctx.translate(zs.shakeX, zs.shakeY);
      ctx.rotate(zs.rot);
      ctx.scale(zs.scale, zs.scale);

      // Large vivid crimson SKIP medallion
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.beginPath();
      ctx.arc(0, -10, r, 0, Math.PI * 2);
      ctx.fillStyle = '#C8362B';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.lineWidth = isMobile ? 4 : 5;
      ctx.strokeStyle = '#FFF8EA';
      ctx.stroke();

      // Inner prohibited ring + slash
      const ir = r * 0.62;
      ctx.beginPath();
      ctx.arc(0, -10, ir, 0, Math.PI * 2);
      ctx.lineWidth = isMobile ? 6 : 8;
      ctx.strokeStyle = '#FFF8EA';
      ctx.stroke();

      ctx.beginPath();
      const diag = ir * 0.72;
      ctx.moveTo(-diag, -10 + diag);
      ctx.lineTo(diag, -10 - diag);
      ctx.lineWidth = isMobile ? 6 : 8;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#FFF8EA';
      ctx.stroke();

      // Bold label pill directly under the SKIP emblem
      const pillText = b.subtitle || b.title;
      ctx.font = isMobile ? '800 12px "Nunito", sans-serif' : '800 14px "Nunito", sans-serif';
      const sw = ctx.measureText(pillText).width;
      const pw = Math.max(110, sw + 28);
      const ph = isMobile ? 26 : 30;
      const py = r - 2;
      drawRoundedRect(ctx, -pw / 2, py, pw, ph, 999);
      ctx.fillStyle = 'rgba(92, 22, 18, 0.96)';
      ctx.fill();
      ctx.strokeStyle = '#FFD467';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.fillStyle = '#FFF9EC';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, 0, py + ph / 2 + 0.5);

      ctx.restore();
      return;
    }

    // 3. Standard informative center stamp (Reverse, Penalty, Wild Color, Challenge)
    let displayTitle = b.title;
    let displaySubtitle = b.subtitle;
    if (b.liveRoulette && this.revealStrip && now >= this.revealStrip.startTime) {
      const st = this.revealStrip;
      const rStep = st.stepMs || 430;
      const rShown = Math.max(1, Math.min(st.cards.length, Math.floor((now - st.startTime) / rStep) + 1));
      const rDone = rShown >= st.cards.length;
      if (rDone) {
        displayTitle = `COLOR ROULETTE · +${st.totalCount}!`;
        displaySubtitle = `${st.victimName} mendapat warna ${st.colorName || st.colorLabel} (+${st.totalCount} kartu)!`;
      } else {
        displayTitle = 'COLOR ROULETTE!';
        displaySubtitle = `${st.victimName} menggali warna ${st.colorName || st.colorLabel}... (+${rShown})`;
      }
    }
    const enterT = Math.min(1, prog / 0.16);
    const scale = this.reducedMotion ? 1 : easeOutBack(enterT);

    const titleFont = isMobile ? '800 15px "Baloo 2", sans-serif' : '800 20px "Baloo 2", sans-serif';
    const subFont = isMobile ? '700 11px "Nunito", sans-serif' : '700 13px "Nunito", sans-serif';

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = titleFont;
    const titleW = ctx.measureText(displayTitle).width;
    ctx.font = subFont;
    const subW = displaySubtitle ? ctx.measureText(displaySubtitle).width : 0;

    const iconPad = 36;
    const boxW = Math.min(this.width - 28, Math.max(210, Math.max(titleW, subW) + iconPad + 44));
    const boxH = displaySubtitle ? (isMobile ? 54 : 64) : isMobile ? 40 : 46;
    const cy =
      b.placement === 'top'
        ? Math.max(metrics.isCompactLandscape ? 64 : isMobile ? 128 : 136, metrics.pileY - boxH * 0.65 - 8)
        : metrics.centerY;

    ctx.translate(metrics.centerX, cy);
    ctx.scale(scale, scale);

    // Shadow backdrop pill
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 16);
    ctx.fillStyle = b.bg;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = b.accent;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Crisp vector icon badge on left
    const iconX = -boxW / 2 + 26;
    ctx.save();
    ctx.translate(iconX, 0);
    if (b.icon === 'skip') {
      ctx.strokeStyle = '#FF755D';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-8, 8);
      ctx.lineTo(8, -8);
      ctx.stroke();
    } else if (b.icon === 'reverse') {
      ctx.strokeStyle = '#FFD067';
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-10, -4);
      ctx.lineTo(9, -4);
      ctx.lineTo(4, -9);
      ctx.moveTo(10, 4);
      ctx.lineTo(-9, 4);
      ctx.lineTo(-4, 9);
      ctx.stroke();
    } else if (b.icon === 'penalty') {
      ctx.fillStyle = '#FF6B52';
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFF9EC';
      ctx.font = '800 15px "Baloo 2", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', 0, 1);
    } else if (b.icon === 'wild') {
      ctx.fillStyle = b.accent;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFF9EC';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = b.accent;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2B1A0F';
      ctx.font = '800 13px "Baloo 2", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', 0, 0.5);
    }
    ctx.restore();

    const textCenterX = 14;
    ctx.fillStyle = '#FFF9EC';
    ctx.font = titleFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayTitle, textCenterX, displaySubtitle ? -9 : 0.5, boxW - 56);

    if (displaySubtitle) {
      ctx.fillStyle = '#F5DFB8';
      ctx.font = subFont;
      ctx.fillText(displaySubtitle, textCenterX, 12, boxW - 56);
    }

    ctx.restore();
  }

  _draw(now = performance.now()) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width * this.dpr, this.height * this.dpr);
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    if (!this.state || !this.state.players?.length) {
      ctx.restore();
      return;
    }

    const state = this.state;
    const metrics = this._computeTableMetrics(state);
    this.seatAnchors = metrics.anchors;

    const vIdx = this._getViewerIndex(state);
    const viewerPlayer = state.players[vIdx];
    const isViewerTurn =
      viewerPlayer &&
      state.currentPlayerId === viewerPlayer.id &&
      !viewerPlayer.surrendered &&
      !viewerPlayer.eliminated &&
      !viewerPlayer.finished;
    const opponents = this._getRelativeOpponents(state);
    const vulnIds = Array.isArray(state.unoVulnerablePlayerIds)
      ? state.unoVulnerablePlayerIds
      : state.unoVulnerablePlayerId
        ? [state.unoVulnerablePlayerId]
        : [];

    // Draw opponent seats
    opponents.forEach((opp) => {
      const anchor = metrics.anchors.get(opp.player.id);
      if (!anchor) return;
      this._drawOpponentSeat(
        ctx,
        opp,
        anchor,
        {
          isActiveTurn:
            state.currentPlayerId === opp.player.id &&
            !opp.player.surrendered &&
            !opp.player.eliminated &&
            !opp.player.finished,
          isVulnerable: vulnIds.includes(opp.player.id)
        },
        now
      );
    });

    // Draw Center Draw + Discard + Direction + Active Color
    this._drawCenterTable(ctx, state, metrics, isViewerTurn, now);

    // Draw expanding ripples around piles/center
    this._drawRipples(ctx, now);

    // Draw Viewer Hand at Bottom
    const canPlayFromHand = isViewerTurn || Boolean(state.playableCardIds?.length);
    this._drawViewerHand(ctx, state, this._getViewerHand(state), canPlayFromHand, metrics, now);

    // Draw airborne flying cards & Swap/Pass hand-packet transfers above piles & hand
    this._drawHandTransfers(ctx, now);
    this._drawFlights(ctx, now);

    // Draw player emote speech bubbles
    this._drawEmoteBubbles(ctx, metrics, now);

    // Draw public card-reveal strip (Wild Roulette / Wild Gali)
    this._drawRevealStrip(ctx, metrics, now);

    // Draw unmistakable center event stamp (UNO!, SKIP!, BALIK ARAH!, KENA +2!, WARNA!)
    this._drawCenterBanner(ctx, metrics, now);

    ctx.restore();
  }

  dispose() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this._onResize);
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('keydown', this._onKeyDown);
    this.canvas.removeEventListener('focus', this._onFocus);
    this.canvas.removeEventListener('blur', this._onBlur);
  }
}

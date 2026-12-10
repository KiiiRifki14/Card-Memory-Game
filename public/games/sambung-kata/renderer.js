const SEAT_COLORS = ['#C89B3C', '#2D7D46', '#B9382C', '#2B6CB0', '#8B5CF6', '#D97706'];

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class SambungKataRenderer {
  constructor(els) {
    this.els = els;
    this.lastCountdownKey = '';
  }

  renderState(state, { isSpectator = false } = {}) {
    if (!state) return;
    this._renderSeats(state);
    this._renderWordBoard(state);
    this._renderChain(state);
    this._renderHeaderMeta(state, isSpectator);
    this.updateTimer(state, state.turnRemainingMs ?? state.turnDurationMs ?? 0);
  }

  _renderHeaderMeta(state, isSpectator) {
    const modeLabel = state.mode === 'solo'
      ? 'Solo vs Bot'
      : (state.mode === 'local_multi' ? 'Lokal 1 Layar' : 'Room Online');
    const prefixLabel = state.config?.prefixMode === '2' ? '2 Huruf Akhir' : '1 Huruf Akhir';
    if (this.els.playMeta) {
      this.els.playMeta.textContent = `${modeLabel} · ${prefixLabel} · Ronde ${state.roundNumber || 1}`;
    }
    if (this.els.spectatorBadge) {
      this.els.spectatorBadge.hidden = !isSpectator;
    }
    if (this.els.prefixBadge) {
      this.els.prefixBadge.textContent = String(state.requiredPrefix || '').toUpperCase();
    }
    if (this.els.prefixHint) {
      const pLen = String(state.requiredPrefix || '').toUpperCase();
      const minLen = state.minWordLength || 3;
      this.els.prefixHint.textContent = `Sambung awalan "${pLen}" (min. ${minLen} huruf)`;
    }
  }

  _renderSeats(state) {
    const container = this.els.seatsGrid;
    if (!container) return;
    const players = state.players || [];
    container.dataset.count = String(players.length);

    container.innerHTML = players.map((p, idx) => {
      const isActive = state.phase === 'playing' && idx === state.currentTurn && p.alive;
      const isEliminated = !p.alive || p.surrendered;
      const color = SEAT_COLORS[idx % SEAT_COLORS.length];
      const maxLives = Math.max(1, Number(p.maxLives || state.config?.initialLives || 3));
      const lives = Math.max(0, Number(p.lives || 0));
      const hearts = Array.from({ length: maxLives }, (_, i) => (
        `<span class="sambung-heart ${i < lives ? 'is-full' : 'is-empty'}" aria-hidden="true">${i < lives ? '♥' : '♡'}</span>`
      )).join('');

      const badge = p.isBot ? '<span class="sambung-bot-pill">BOT</span>' : '';
      const streakBadge = p.streak >= 3 ? `<span class="sambung-streak-pill">${p.streak}x</span>` : '';
      const lastWordHtml = p.lastWord
        ? `<div class="sambung-seat-word">"${escapeHtml(p.lastWord.toUpperCase())}"</div>`
        : `<div class="sambung-seat-word is-muted">${isEliminated ? (p.surrendered ? 'Menyerah' : 'Gugur') : 'Siap'}</div>`;

      return `
        <article class="sambung-seat-card${isActive ? ' is-active' : ''}${isEliminated ? ' is-eliminated' : ''}" style="--seat-accent:${color}">
          <div class="sambung-seat-top">
            <span class="sambung-seat-dot"></span>
            <span class="sambung-seat-name">${escapeHtml(p.name)}</span>
            ${badge}
            ${streakBadge}
          </div>
          <div class="sambung-seat-mid">
            <div class="sambung-seat-hearts" aria-label="${lives} nyawa">${hearts}</div>
            <span class="sambung-seat-score">${Number(p.score || 0)} poin</span>
          </div>
          ${lastWordHtml}
        </article>
      `;
    }).join('');
  }

  _renderWordBoard(state) {
    const tilesEl = this.els.wordTiles;
    if (!tilesEl) return;
    const word = String(state.currentWord || '').toUpperCase();
    const prefixLen = Math.max(1, String(state.requiredPrefix || '').length);
    const splitAt = Math.max(0, word.length - prefixLen);

    tilesEl.innerHTML = word.split('').map((ch, idx) => {
      const isPrefixTail = idx >= splitAt;
      return `<span class="sambung-letter-tile${isPrefixTail ? ' is-prefix' : ''}">${escapeHtml(ch)}</span>`;
    }).join('');

    if (this.els.usedCount) {
      this.els.usedCount.textContent = `${Number(state.usedWordsCount || 1)} kata terpakai`;
    }

    const activePlayer = state.players?.[state.currentTurn];
    if (this.els.turnBanner) {
      if (state.phase === 'finished') {
        const winner = state.players?.find((p) => p.id === state.winnerId);
        this.els.turnBanner.textContent = winner
          ? `${winner.name} bertahan paling akhir!`
          : 'Permainan selesai!';
      } else if (activePlayer) {
        this.els.turnBanner.textContent = activePlayer.isBot
          ? `${activePlayer.name} sedang memikirkan kata…`
          : `Giliran ${activePlayer.name} menyambung "${String(state.requiredPrefix || '').toUpperCase()}"`;
      }
    }
  }

  _renderChain(state) {
    const listEl = this.els.chainList;
    if (!listEl) return;
    const items = (state.history || []).slice(-8).reverse();
    if (!items.length) {
      listEl.innerHTML = '<div class="sambung-chain-empty">Menunggu kata pertama…</div>';
      return;
    }

    listEl.innerHTML = items.map((item) => {
      if (item.event === 'word') {
        const speedTag = item.speedBonus ? '<span class="sambung-kilat-tag">Kilat!</span>' : '';
        return `
          <div class="sambung-chain-item is-word">
            <span class="sambung-chain-who">${escapeHtml(item.playerName)}</span>
            <strong class="sambung-chain-word">${escapeHtml(String(item.word || '').toUpperCase())}</strong>
            ${speedTag}
            <span class="sambung-chain-pts">+${Number(item.points || 0)}</span>
          </div>
        `;
      }
      const kindClass = item.event === 'timeout' || item.event === 'surrender' ? 'is-danger' : 'is-notice';
      return `<div class="sambung-chain-item ${kindClass}">${escapeHtml(item.message)}</div>`;
    }).join('');
  }

  updateTimer(state, remainingMs, sound) {
    const duration = Math.max(1000, Number(state?.turnDurationMs || 15000));
    const clamped = state?.phase === 'playing' ? Math.max(0, Math.min(duration, Number(remainingMs || 0))) : 0;
    const pct = Math.max(0, Math.min(100, (clamped / duration) * 100));
    const secs = Math.ceil(clamped / 1000);

    if (this.els.timerBar) {
      this.els.timerBar.style.width = `${pct.toFixed(1)}%`;
      this.els.timerBar.classList.toggle('is-warn', secs <= 5 && secs > 3);
      this.els.timerBar.classList.toggle('is-danger', secs <= 3);
    }
    if (this.els.timerText) {
      this.els.timerText.textContent = state?.phase === 'playing' ? `${secs} dtk` : '--';
      this.els.timerText.classList.toggle('is-danger', state?.phase === 'playing' && secs <= 3);
    }

    if (sound && state?.phase === 'playing' && secs > 0 && secs <= 3) {
      const tickKey = `${state.roundNumber}:${secs}`;
      if (this.lastCountdownKey !== tickKey) {
        this.lastCountdownKey = tickKey;
        sound.playCountdownTick?.(secs === 1);
      }
    }
  }

  showCallout(text, kind = 'info') {
    const el = this.els.callout;
    if (!el || !text) return;
    el.textContent = text;
    el.dataset.kind = kind;
    el.hidden = false;
  }

  hideCallout() {
    if (this.els.callout) this.els.callout.hidden = true;
  }
}

const SEAT_COLORS = ['#C89B3C', '#2D7D46', '#B9382C', '#2B6CB0', '#8B5CF6', '#D97706'];

const CATEGORY_LABELS = {
  STANDARD_ID: 'Baku KBBI',
  DAILY_LANGUAGE: 'Percakapan',
  SLANG: 'Gaul/Slang',
  DIGITAL: 'Digital',
  GAMING: 'Gaming',
  REGIONAL: 'Bahasa Daerah',
  ANIMAL: 'Hewan',
  PLANT: 'Tumbuhan',
  FRUIT: 'Buah',
  VEGETABLE: 'Sayuran',
  GEOGRAPHY: 'Geografi',
  CITY: 'Kota/Kab',
  PROVINCE: 'Provinsi',
  COUNTRY: 'Negara',
  FOOD: 'Kuliner',
  TECH: 'Teknologi',
  SPORTS: 'Olahraga',
  PROFESSION: 'Profesi',
  MUSIC: 'Musik',
  VEHICLE: 'Kendaraan',
  COLOR: 'Warna',
  CLOTHING: 'Pakaian',
  CULTURE: 'Budaya',
  SCIENCE: 'Sains',
  ASTRONOMY: 'Astronomi',
  ANATOMY: 'Anatomi',
  ENVIRONMENT: 'Lingkungan',
  MYTHOLOGY: 'Mitologi',
  HOBBY: 'Hobi',
  BRAND: 'Merek',
  ACRONYM: 'Akronim',
  ECONOMY: 'Ekonomi',
  HOUSEHOLD: 'Benda Harian',
  PLACE: 'Tempat Umum',
  TOURISM: 'Wisata',
  ENTERTAINMENT: 'Hiburan',
  HEALTH: 'Kesehatan',
  HISTORY: 'Sejarah',
  EDUCATION: 'Pendidikan',
  TREND: 'Tren Modern'
};

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStreakTierDisplay(streak) {
  const s = Number(streak || 0);
  if (s >= 20) return { tier: 'godlike', badge: `👑 ${s}x GODLIKE` };
  if (s >= 15) return { tier: 'legendary', badge: `👑 ${s}x LEGENDARY` };
  if (s >= 10) return { tier: 'unstoppable', badge: `⚡ ${s}x UNSTOPPABLE` };
  if (s >= 5) return { tier: 'on-fire', badge: `🔥 ${s}x ON FIRE` };
  if (s >= 3) return { tier: 'nice', badge: `🔥 ${s}x STREAK` };
  return null;
}

export class SambungKataRenderer {
  constructor(els) {
    this.els = els;
    this.lastCountdownKey = '';
    this.comboTimer = null;
    this.floatTimer = null;
  }

  renderState(state, { isSpectator = false } = {}) {
    if (!state) return;
    this._renderSeats(state);
    this._renderWordBoard(state);
    this._renderWordMeta(state);
    this._renderChain(state);
    this._renderHeaderMeta(state, isSpectator);
    this.updateTimer(state, state.turnRemainingMs ?? state.turnDurationMs ?? 0);
  }

  _renderHeaderMeta(state, isSpectator) {
    const modeLabel = state.mode === 'solo'
      ? 'Solo vs Bot'
      : (state.mode === 'local_multi' ? 'Lokal 1 Layar' : 'Room Online');
    const gameMode = String(state.config?.gameMode || 'bebas').toUpperCase();
    const modePrefix = state.config?.prefixMode;
    const prefixLabel = modePrefix === '2'
      ? '2 Huruf Akhir'
      : (modePrefix === '1' ? '1 Huruf Akhir' : 'Otomatis (1–2 Huruf)');
    if (this.els.playMeta) {
      this.els.playMeta.textContent = `${modeLabel} · Mode ${gameMode} · ${prefixLabel} · Ronde ${state.roundNumber || 1}`;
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
      const curStreak = Number(p.currentStreak ?? p.streak ?? 0);
      const streakInfo = getStreakTierDisplay(curStreak);
      const streakBadge = streakInfo
        ? `<span class="sambung-streak-pill is-${streakInfo.tier}">${escapeHtml(streakInfo.badge)}</span>`
        : (curStreak >= 2 ? `<span class="sambung-streak-pill">${curStreak}x</span>` : '');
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
    const wordLen = word.length;
    tilesEl.style.setProperty('--word-len', String(wordLen));
    tilesEl.dataset.lenTier = wordLen >= 10 ? 'xl' : (wordLen >= 8 ? 'lg' : (wordLen >= 6 ? 'md' : 'sm'));

    const prefixLen = Math.max(1, String(state.requiredPrefix || '').length);
    const splitAt = Math.max(0, wordLen - prefixLen);

    tilesEl.innerHTML = word.split('').map((ch, idx) => {
      const isPrefixTail = idx >= splitAt;
      if (ch === ' ') {
        return '<span class="sambung-letter-gap" aria-hidden="true"></span>';
      }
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

  _renderWordMeta(state) {
    const metaEl = this.els.wordMeta;
    if (!metaEl) return;
    const meta = state.currentWordMeta;
    if (!meta || (!meta.categories?.length && !meta.meaning)) {
      metaEl.hidden = true;
      return;
    }
    const cats = (meta.categories || []).slice(0, 3).map((cat) => {
      const label = CATEGORY_LABELS[cat] || cat;
      return `<span class="sambung-cat-badge">${escapeHtml(label)}</span>`;
    }).join('');
    const regionTag = meta.region
      ? `<span class="sambung-region-badge">${escapeHtml(meta.region)}</span>`
      : (meta.language && meta.language !== 'id' ? `<span class="sambung-region-badge">${escapeHtml(meta.language.toUpperCase())}</span>` : '');
    const newBadge = meta.isNewWord ? '<span class="sambung-new-badge">📚 KATA BARU</span>' : '';
    const meaningHtml = meta.meaning ? `<span class="sambung-meaning-text">${escapeHtml(meta.meaning)}</span>` : '';

    metaEl.innerHTML = `<div class="sambung-meta-badges">${newBadge}${cats}${regionTag}</div>${meaningHtml}`;
    metaEl.hidden = false;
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
        const tags = [];
        if (item.isNewWord) tags.push('<span class="sambung-new-tag">Baru</span>');
        if (item.speedBonus) tags.push('<span class="sambung-kilat-tag">Kilat!</span>');
        if (item.streakBonus > 0) tags.push(`<span class="sambung-chain-streak-tag">🔥${Number(item.streak || 0)}x</span>`);
        const firstCat = item.categories?.[0];
        const catChip = firstCat && firstCat !== 'STANDARD_ID'
          ? `<span class="sambung-chain-cat">${escapeHtml(CATEGORY_LABELS[firstCat] || firstCat)}</span>`
          : '';
        return `
          <div class="sambung-chain-item is-word">
            <span class="sambung-chain-who">${escapeHtml(item.playerName)}</span>
            <strong class="sambung-chain-word">${escapeHtml(String(item.word || '').toUpperCase())}</strong>
            ${catChip}
            ${tags.join('')}
            <span class="sambung-chain-pts">+${Number(item.points || 0)}</span>
          </div>
        `;
      }
      const kindClass = item.event === 'timeout' || item.event === 'surrender' ? 'is-danger' : 'is-notice';
      return `<div class="sambung-chain-item ${kindClass}">${escapeHtml(item.message)}</div>`;
    }).join('');
  }

  showBonusToast(ev) {
    if (!ev || ev.event !== 'word') return;
    if (this.els.floatBonus) {
      const parts = [`+${Number(ev.basePoints || 10)} Jawaban`];
      if (ev.lengthBonus > 0) parts.push(`+${Number(ev.lengthBonus)} Panjang`);
      if (ev.speedBonusValue > 0) parts.push(`+${Number(ev.speedBonusValue)} Kilat`);
      if (ev.streakBonus > 0) parts.push(`+${Number(ev.streakBonus)} Streak`);
      if (ev.contributionBonus > 0) parts.push(`+${Number(ev.contributionBonus)} Kata Baru`);
      this.els.floatBonus.textContent = parts.join(' · ');
      this.els.floatBonus.hidden = false;
      this.els.floatBonus.classList.remove('is-pop');
      void this.els.floatBonus.offsetWidth;
      this.els.floatBonus.classList.add('is-pop');
      clearTimeout(this.floatTimer);
      this.floatTimer = setTimeout(() => {
        if (this.els.floatBonus) this.els.floatBonus.hidden = true;
      }, 2100);
    }

    if (this.els.comboBanner && (ev.isNewWord || (ev.streak >= 3 && ev.streakMilestone))) {
      const info = getStreakTierDisplay(ev.streak);
      const label = ev.isNewWord
        ? `📚 KATA BARU DITEMUKAN! ${info ? `· ${info.badge}` : ''}`
        : `${info?.badge || `🔥 ${ev.streak}x STREAK`}`;
      this.els.comboBanner.textContent = label;
      this.els.comboBanner.hidden = false;
      this.els.comboBanner.classList.remove('is-pop');
      void this.els.comboBanner.offsetWidth;
      this.els.comboBanner.classList.add('is-pop');
      clearTimeout(this.comboTimer);
      this.comboTimer = setTimeout(() => {
        if (this.els.comboBanner) this.els.comboBanner.hidden = true;
      }, 2400);
    }
  }

  setValidating(active) {
    if (this.els.validatingPill) {
      this.els.validatingPill.hidden = !active;
    }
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

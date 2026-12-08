use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use rand::seq::SliceRandom;
use rand::Rng;
use serde::Serialize;
use serde_json::{json, Value};

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

pub const MISMATCH_REVEAL_MS: u64 = 950;
pub const SKILL_HINT_DURATION_MS: u64 = 2300;
pub const SKILLS_PER_PLAYER: usize = 3;

const ALL_SKILLS: &[(&str, &str)] = &[
    ("radar", "Radar Pasang"),
    ("kilas", "Kilas Meja"),
    ("baris", "Intip Sebaris"),
    ("magnet", "Magnet Jodoh"),
    ("buka_pasti", "Buka Pasti"),
    ("poin_ganda", "Poin Ganda 2x"),
    ("tameng", "Tameng Giliran"),
    ("tambah_waktu", "Tambah Waktu"),
    ("seri_instan", "Seri Instan"),
    ("acak_posisi", "Acak Posisi"),
    ("curi_poin", "Curi Poin"),
    ("tekanan_waktu", "Tekanan Waktu"),
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillSlot {
    pub id: String,
    pub used: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerBuffs {
    pub double_points: bool,
    pub shield: bool,
}

#[derive(Debug, Clone, Default)]
pub struct MemoryPlayerState {
    pub score: u32,
    pub pairs: u32,
    pub max_streak: u32,
    pub waiting_next_round: bool,
    pub skills: Vec<SkillSlot>,
    pub buffs: PlayerBuffs,
}

#[derive(Debug, Clone)]
pub struct MemoryCard {
    pub index: usize,
    pub symbol_id: u16,
    pub face_up: bool,
    pub matched_by: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct MemoryHint {
    pub indices: Vec<usize>,
    pub owner_index: usize,
    pub expires_at: Instant,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedCard {
    index: usize,
    face_up: bool,
    matched_by: Option<usize>,
    hinted: bool,
    symbol_id: Option<u16>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedMemoryPlayer {
    name: String,
    score: u32,
    pairs: u32,
    max_streak: u32,
    connected: bool,
    rematch_ready: bool,
    surrendered: bool,
    waiting_next_round: bool,
    skills: Vec<SkillSlot>,
    buffs: PlayerBuffs,
}

pub struct MejaMemoriEngine {
    pub status: String,
    pub card_count: usize,
    pub peek_seconds: f32,
    pub peek_duration_ms: u64,
    pub peek_ends_at: Option<Instant>,
    pub turn_seconds: u16,
    pub turn_duration_ms: u64,
    pub turn_ends_at: Option<Instant>,
    pub next_turn_penalty_sec: u16,
    pub max_players: usize,
    pub skills_enabled: bool,
    pub round: u32,
    pub starting_player: usize,
    pub current_turn: usize,
    pub streak: u32,
    pub resolving: bool,
    pub mismatch_ends_at: Option<Instant>,
    pub mismatch_shield_saved: bool,
    pub moves: u32,
    pub deck: Vec<MemoryCard>,
    pub open_indices: Vec<usize>,
    pub player_states: HashMap<String, MemoryPlayerState>,
    pub active_hint: Option<MemoryHint>,
    pub winner: Value,
    pub winners: Vec<usize>,
    pub ended_by_surrender: bool,
    pub last_event: Value,
    pub event_seq: u64,
    pub tournament_mode: bool,
    pub clocks_paused: bool,
    pub pause_started_at: Option<Instant>,
}

impl MejaMemoriEngine {
    pub fn new(max_players: usize, config: &Value) -> Result<Self, GameError> {
        let mut engine = Self {
            status: "waiting".to_string(),
            card_count: 16,
            peek_seconds: 3.0,
            peek_duration_ms: 0,
            peek_ends_at: None,
            turn_seconds: 7,
            turn_duration_ms: 0,
            turn_ends_at: None,
            next_turn_penalty_sec: 0,
            max_players: max_players.clamp(2, 4),
            skills_enabled: true,
            round: 0,
            starting_player: 0,
            current_turn: 0,
            streak: 0,
            resolving: false,
            mismatch_ends_at: None,
            mismatch_shield_saved: false,
            moves: 0,
            deck: Vec::new(),
            open_indices: Vec::new(),
            player_states: HashMap::new(),
            active_hint: None,
            winner: Value::Null,
            winners: Vec::new(),
            ended_by_surrender: false,
            last_event: Value::Null,
            event_seq: 0,
            tournament_mode: false,
            clocks_paused: false,
            pause_started_at: None,
        };
        engine.update_config(config, max_players)?;
        Ok(engine)
    }

    fn next_event_id(&mut self) -> u64 {
        self.event_seq += 1;
        self.event_seq
    }

    fn apply_config_fields(&mut self, config: &Value) -> Result<(), GameError> {
        if let Some(val) = config.get("cardCount").filter(|v| !v.is_null()) {
            let cc = val.as_u64().ok_or_else(|| {
                GameError::new(
                    "INVALID_CARD_COUNT",
                    "Jumlah kartu harus genap antara 4 hingga 200.",
                    400,
                )
            })? as usize;
            if !(4..=200).contains(&cc) || cc % 2 != 0 {
                return Err(GameError::new(
                    "INVALID_CARD_COUNT",
                    "Jumlah kartu harus genap antara 4 hingga 200.",
                    400,
                ));
            }
            self.card_count = cc;
        }
        if let Some(val) = config.get("peekSeconds").filter(|v| !v.is_null()) {
            let ps = val.as_f64().ok_or_else(|| {
                GameError::new(
                    "INVALID_PEEK_SECONDS",
                    "Durasi intip harus antara 0 hingga 30 detik.",
                    400,
                )
            })?;
            if !ps.is_finite() || !(0.0..=30.0).contains(&ps) {
                return Err(GameError::new(
                    "INVALID_PEEK_SECONDS",
                    "Durasi intip harus antara 0 hingga 30 detik.",
                    400,
                ));
            }
            self.peek_seconds = ((ps * 2.0).round() / 2.0) as f32;
        }
        if let Some(val) = config.get("turnSeconds").filter(|v| !v.is_null()) {
            let ts = val.as_u64().ok_or_else(|| {
                GameError::new(
                    "INVALID_TURN_SECONDS",
                    "Batas waktu jawab harus antara 0 hingga 60 detik.",
                    400,
                )
            })?;
            if ts > 60 {
                return Err(GameError::new(
                    "INVALID_TURN_SECONDS",
                    "Batas waktu jawab harus antara 0 hingga 60 detik.",
                    400,
                ));
            }
            self.turn_seconds = ts as u16;
        }
        if let Some(se) = config.get("skillsEnabled").and_then(|v| v.as_bool()) {
            self.skills_enabled = se;
        }
        Ok(())
    }

    fn clear_timers(&mut self) {
        self.peek_ends_at = None;
        self.peek_duration_ms = 0;
        self.turn_ends_at = None;
        self.turn_duration_ms = 0;
        self.mismatch_ends_at = None;
        self.active_hint = None;
    }

    fn start_turn_timer(&mut self, consume_penalty: bool) {
        self.turn_ends_at = None;
        self.turn_duration_ms = 0;
        if self.status != "playing" || self.resolving || self.turn_seconds == 0 {
            return;
        }
        let mut effective_sec = self.turn_seconds;
        if consume_penalty && self.next_turn_penalty_sec > 0 {
            effective_sec = effective_sec
                .saturating_sub(self.next_turn_penalty_sec)
                .max(3);
            self.next_turn_penalty_sec = 0;
        }
        let ms = (effective_sec as u64 * 1000).max(15);
        self.turn_duration_ms = ms;
        self.turn_ends_at = Some(Instant::now() + Duration::from_millis(ms));
    }

    fn is_active_player(&self, player: &RoomPlayerMeta) -> bool {
        !player.surrendered
            && !self
                .player_states
                .get(&player.id)
                .is_some_and(|s| s.waiting_next_round)
    }

    fn find_next_active_player(&self, players: &[RoomPlayerMeta], from_index: usize) -> usize {
        if players.is_empty() {
            return 0;
        }
        let len = players.len();
        for step in 1..=len {
            let candidate = (from_index + step) % len;
            if self.is_active_player(&players[candidate]) {
                return candidate;
            }
        }
        from_index % len
    }

    fn compute_winners(&self, players: &[RoomPlayerMeta]) -> (Value, Vec<usize>) {
        if players.is_empty() {
            return (json!("draw"), Vec::new());
        }
        let mut pool: Vec<(usize, u32)> = players
            .iter()
            .enumerate()
            .filter(|(_, p)| self.is_active_player(p))
            .map(|(i, p)| {
                let score = self.player_states.get(&p.id).map(|s| s.score).unwrap_or(0);
                (i, score)
            })
            .collect();

        if pool.is_empty() {
            pool = players
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    let score = self.player_states.get(&p.id).map(|s| s.score).unwrap_or(0);
                    (i, score)
                })
                .collect();
        }

        if pool.len() == 1 {
            let idx = pool[0].0;
            return (json!(idx), vec![idx]);
        }

        let max_score = pool.iter().map(|(_, s)| *s).max().unwrap_or(0);
        let winners: Vec<usize> = pool
            .into_iter()
            .filter(|(_, s)| *s == max_score)
            .map(|(i, _)| i)
            .collect();

        let winner = if winners.len() == 1 {
            json!(winners[0])
        } else {
            json!("draw")
        };
        (winner, winners)
    }

    fn create_shuffled_deck(card_count: usize) -> Vec<MemoryCard> {
        let pair_count = card_count / 2;
        let mut symbols = Vec::with_capacity(card_count);
        for s in 0..pair_count {
            symbols.push(s as u16);
            symbols.push(s as u16);
        }
        let mut rng = rand::rng();
        symbols.shuffle(&mut rng);
        symbols
            .into_iter()
            .enumerate()
            .map(|(index, symbol_id)| MemoryCard {
                index,
                symbol_id,
                face_up: false,
                matched_by: None,
            })
            .collect()
    }

    fn deal_random_skills() -> Vec<SkillSlot> {
        let mut pool: Vec<&str> = ALL_SKILLS.iter().map(|(id, _)| *id).collect();
        let mut rng = rand::rng();
        pool.shuffle(&mut rng);
        pool.into_iter()
            .take(SKILLS_PER_PLAYER)
            .map(|id| SkillSlot {
                id: id.to_string(),
                used: false,
            })
            .collect()
    }

    fn skill_name(skill_id: &str) -> &str {
        ALL_SKILLS
            .iter()
            .find(|(id, _)| *id == skill_id)
            .map(|(_, name)| *name)
            .unwrap_or(skill_id)
    }

    fn pick_random_hidden_pair(&self) -> Option<(usize, usize)> {
        let mut by_symbol: HashMap<u16, Vec<usize>> = HashMap::new();
        for card in &self.deck {
            if !card.face_up && card.matched_by.is_none() {
                by_symbol.entry(card.symbol_id).or_default().push(card.index);
            }
        }
        let pairs: Vec<(usize, usize)> = by_symbol
            .into_values()
            .filter(|idxs| idxs.len() >= 2)
            .map(|idxs| (idxs[0], idxs[1]))
            .collect();
        if pairs.is_empty() {
            return None;
        }
        let idx = rand::rng().random_range(0..pairs.len());
        Some(pairs[idx])
    }

    fn set_hint(&mut self, indices: Vec<usize>, owner_index: usize) {
        let mut seen = HashSet::new();
        let deduped: Vec<usize> = indices
            .into_iter()
            .filter(|i| seen.insert(*i))
            .collect();
        self.active_hint = Some(MemoryHint {
            indices: deduped,
            owner_index,
            expires_at: Instant::now() + Duration::from_millis(SKILL_HINT_DURATION_MS),
        });
    }

    fn award_match_pair(
        &mut self,
        player_idx: usize,
        first_idx: usize,
        second_idx: usize,
        players: &[RoomPlayerMeta],
        extra_via_skill: Option<(&str, String)>,
    ) {
        self.deck[first_idx].face_up = true;
        self.deck[second_idx].face_up = true;
        self.deck[first_idx].matched_by = Some(player_idx);
        self.deck[second_idx].matched_by = Some(player_idx);

        self.streak += 1;
        let base_points = 10 + (self.streak.saturating_sub(1)) * 5;
        let pid = &players[player_idx].id;
        let state = self.player_states.entry(pid.clone()).or_default();
        let doubled = state.buffs.double_points;
        state.buffs.double_points = false;
        let points = if doubled { base_points * 2 } else { base_points };

        state.score += points;
        state.pairs += 1;
        if self.streak > state.max_streak {
            state.max_streak = self.streak;
        }

        self.open_indices.clear();

        let total_pairs = (self.deck.len() / 2) as u32;
        let matched_pairs: u32 = players
            .iter()
            .map(|p| self.player_states.get(&p.id).map(|s| s.pairs).unwrap_or(0))
            .sum();

        let ev_id = self.next_event_id();
        let mut ev = json!({
            "id": ev_id,
            "type": "match",
            "indices": [first_idx, second_idx],
            "playerIndex": player_idx,
            "points": points,
            "doubled": doubled,
            "streak": self.streak,
        });
        if let Some((via, msg)) = extra_via_skill {
            if let Some(map) = ev.as_object_mut() {
                map.insert("viaSkill".into(), json!(via));
                map.insert("message".into(), json!(msg));
            }
        }
        self.last_event = ev;

        if matched_pairs >= total_pairs {
            self.status = "finished".to_string();
            self.clear_timers();
            let (winner, winners) = self.compute_winners(players);
            self.winner = winner;
            self.winners = winners;
        } else {
            self.start_turn_timer(false);
        }
    }

    pub fn flip_card(
        &mut self,
        player_id: &str,
        card_index: usize,
        players: &[RoomPlayerMeta],
    ) -> Result<EngineStepResult, GameError> {
        let player_idx = players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("FORBIDDEN", "Pemain tidak terdaftar di room ini.", 403))?;

        if self.status == "peeking" {
            return Err(GameError::new(
                "PEEKING",
                "Tunggu waktu intip kartu selesai sebelum memilih.",
                409,
            ));
        }
        if self.status != "playing" {
            return Err(GameError::new("NOT_PLAYING", "Pertandingan belum dimulai.", 409));
        }
        if self.resolving {
            return Err(GameError::new(
                "RESOLVING",
                "Sedang menampilkan pasangan kartu sebelumnya.",
                409,
            ));
        }
        if !self.is_active_player(&players[player_idx]) {
            return Err(GameError::new(
                "SURRENDERED",
                "Anda tidak sedang aktif pada ronde ini.",
                403,
            ));
        }
        if player_idx != self.current_turn {
            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 403));
        }
        if card_index >= self.deck.len() {
            return Err(GameError::new("INVALID_INDEX", "Indeks kartu tidak valid.", 400));
        }
        if self.deck[card_index].face_up || self.deck[card_index].matched_by.is_some() {
            return Err(GameError::new("ALREADY_OPEN", "Kartu sudah terbuka.", 409));
        }

        self.deck[card_index].face_up = true;
        self.open_indices.push(card_index);

        if self.open_indices.len() == 1 {
            let id = self.next_event_id();
            self.last_event = json!({
                "id": id,
                "type": "card_flipped",
                "cardIndex": card_index,
                "playerIndex": player_idx,
            });
            return Ok(EngineStepResult::changed());
        }

        let first_idx = self.open_indices[0];
        let second_idx = self.open_indices[1];
        self.moves += 1;

        if self.deck[first_idx].symbol_id == self.deck[second_idx].symbol_id {
            self.award_match_pair(player_idx, first_idx, second_idx, players, None);
            return Ok(EngineStepResult::changed());
        }

        // Mismatch
        let shield_saved = self
            .player_states
            .get(player_id)
            .is_some_and(|s| s.buffs.shield);
        self.turn_ends_at = None;
        self.turn_duration_ms = 0;
        self.resolving = true;
        self.mismatch_shield_saved = shield_saved;
        self.mismatch_ends_at = Some(Instant::now() + Duration::from_millis(MISMATCH_REVEAL_MS));

        let id = self.next_event_id();
        self.last_event = json!({
            "id": id,
            "type": "mismatch",
            "indices": [first_idx, second_idx],
            "playerIndex": player_idx,
            "shieldSaved": shield_saved,
        });

        Ok(EngineStepResult::changed())
    }

    pub fn use_skill(
        &mut self,
        player_id: &str,
        skill_id: &str,
        players: &[RoomPlayerMeta],
    ) -> Result<EngineStepResult, GameError> {
        let player_idx = players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("FORBIDDEN", "Pemain tidak terdaftar di room ini.", 403))?;

        if !self.skills_enabled {
            return Err(GameError::new(
                "SKILLS_DISABLED",
                "Mode skill tidak aktif di room ini.",
                409,
            ));
        }
        if self.status != "playing" {
            return Err(GameError::new(
                "NOT_PLAYING",
                "Skill hanya dapat digunakan saat permainan berlangsung.",
                409,
            ));
        }
        if self.resolving {
            return Err(GameError::new(
                "RESOLVING",
                "Tunggu kartu selesai ditutup sebelum memakai skill.",
                409,
            ));
        }
        if !self.is_active_player(&players[player_idx]) {
            return Err(GameError::new(
                "SURRENDERED",
                "Anda tidak sedang aktif pada ronde ini.",
                403,
            ));
        }
        if player_idx != self.current_turn {
            return Err(GameError::new(
                "NOT_YOUR_TURN",
                "Skill hanya bisa dipakai saat giliran Anda.",
                403,
            ));
        }

        let player_name = players[player_idx].name.clone();
        let has_unused = self
            .player_states
            .get(player_id)
            .is_some_and(|s| s.skills.iter().any(|sk| sk.id == skill_id && !sk.used));
        if !has_unused {
            return Err(GameError::new(
                "SKILL_UNAVAILABLE",
                "Skill tidak tersedia atau sudah terpakai.",
                409,
            ));
        }

        let mut extra_shuffled = false;
        let message: String;

        match skill_id {
            "radar" => {
                let Some((a, b)) = self.pick_random_hidden_pair() else {
                    return Err(GameError::new(
                        "NO_HIDDEN_PAIR",
                        "Tidak ada pasangan kartu tertutup yang tersisa.",
                        409,
                    ));
                };
                self.set_hint(vec![a, b], player_idx);
                message = format!("{player_name} mengaktifkan Radar Pasang!");
            }
            "kilas" => {
                let mut hidden: Vec<usize> = self
                    .deck
                    .iter()
                    .filter(|c| !c.face_up && c.matched_by.is_none())
                    .map(|c| c.index)
                    .collect();
                if hidden.is_empty() {
                    return Err(GameError::new(
                        "NO_HIDDEN_CARD",
                        "Tidak ada kartu tertutup tersisa.",
                        409,
                    ));
                }
                hidden.shuffle(&mut rand::rng());
                hidden.truncate(4);
                self.set_hint(hidden, player_idx);
                message = format!("{player_name} memakai Kilas Meja!");
            }
            "baris" => {
                let hidden: Vec<usize> = self
                    .deck
                    .iter()
                    .filter(|c| !c.face_up && c.matched_by.is_none())
                    .map(|c| c.index)
                    .collect();
                if hidden.is_empty() {
                    return Err(GameError::new(
                        "NO_HIDDEN_CARD",
                        "Tidak ada kartu tertutup tersisa.",
                        409,
                    ));
                }
                let max_start = hidden.len().saturating_sub(6);
                let start = rand::rng().random_range(0..=max_start);
                let end = (start + 6).min(hidden.len());
                self.set_hint(hidden[start..end].to_vec(), player_idx);
                message = format!("{player_name} memakai Intip Sebaris!");
            }
            "magnet" => {
                if self.open_indices.len() == 1 {
                    let open_idx = self.open_indices[0];
                    let open_sym = self.deck[open_idx].symbol_id;
                    let partner = self
                        .deck
                        .iter()
                        .find(|c| c.index != open_idx && c.symbol_id == open_sym && c.matched_by.is_none())
                        .map(|c| c.index)
                        .ok_or_else(|| {
                            GameError::new("NO_PARTNER", "Pasangan kartu tidak ditemukan.", 409)
                        })?;
                    self.set_hint(vec![partner], player_idx);
                } else {
                    let Some((a, b)) = self.pick_random_hidden_pair() else {
                        return Err(GameError::new(
                            "NO_HIDDEN_PAIR",
                            "Tidak ada pasangan tertutup tersisa.",
                            409,
                        ));
                    };
                    self.set_hint(vec![a, b], player_idx);
                }
                message = format!("{player_name} memakai Magnet Jodoh!");
            }
            "buka_pasti" => {
                let (first_idx, second_idx) = if self.open_indices.len() == 1 {
                    let open_idx = self.open_indices[0];
                    let open_sym = self.deck[open_idx].symbol_id;
                    let partner = self
                        .deck
                        .iter()
                        .find(|c| c.index != open_idx && c.symbol_id == open_sym && c.matched_by.is_none())
                        .map(|c| c.index)
                        .ok_or_else(|| {
                            GameError::new("NO_PARTNER", "Pasangan kartu tidak ditemukan.", 409)
                        })?;
                    (open_idx, partner)
                } else {
                    self.pick_random_hidden_pair().ok_or_else(|| {
                        GameError::new(
                            "NO_HIDDEN_PAIR",
                            "Tidak ada pasangan tertutup tersisa.",
                            409,
                        )
                    })?
                };
                if let Some(st) = self.player_states.get_mut(player_id) {
                    if let Some(slot) = st.skills.iter_mut().find(|s| s.id == "buka_pasti" && !s.used) {
                        slot.used = true;
                    }
                }
                self.moves += 1;
                let msg = format!("{player_name} memakai Buka Pasti dan langsung cocok!");
                self.award_match_pair(
                    player_idx,
                    first_idx,
                    second_idx,
                    players,
                    Some(("buka_pasti", msg)),
                );
                return Ok(EngineStepResult::changed());
            }
            "poin_ganda" => {
                let st = self.player_states.entry(player_id.to_string()).or_default();
                if st.buffs.double_points {
                    return Err(GameError::new(
                        "BUFF_ACTIVE",
                        "Poin Ganda 2x sudah aktif pada giliran ini.",
                        409,
                    ));
                }
                st.buffs.double_points = true;
                message = format!("{player_name} mengaktifkan Poin Ganda 2x!");
            }
            "tameng" => {
                let st = self.player_states.entry(player_id.to_string()).or_default();
                if st.buffs.shield {
                    return Err(GameError::new(
                        "BUFF_ACTIVE",
                        "Tameng Giliran sudah aktif.",
                        409,
                    ));
                }
                st.buffs.shield = true;
                message = format!("{player_name} memasang Tameng Giliran!");
            }
            "tambah_waktu" => {
                if self.turn_seconds > 0 {
                    if let Some(ends_at) = self.turn_ends_at {
                        let now = Instant::now();
                        let remaining = ends_at.saturating_duration_since(now);
                        let new_dur = remaining + Duration::from_secs(8);
                        self.turn_duration_ms = new_dur.as_millis() as u64;
                        self.turn_ends_at = Some(now + new_dur);
                        message = format!("{player_name} menambah +8 detik waktu berpikir!");
                    } else {
                        self.player_states.entry(player_id.to_string()).or_default().score += 5;
                        message = format!("{player_name} memakai Tambah Waktu (+5 poin)!");
                    }
                } else {
                    self.player_states.entry(player_id.to_string()).or_default().score += 5;
                    message = format!("{player_name} memakai Tambah Waktu (Mode Bebas -> +5 poin)!");
                }
            }
            "seri_instan" => {
                self.streak += 2;
                message = format!(
                    "{player_name} memakai Seri Instan (Seri sekarang {}x)!",
                    self.streak
                );
            }
            "acak_posisi" => {
                let hidden_indices: Vec<usize> = self
                    .deck
                    .iter()
                    .filter(|c| !c.face_up && c.matched_by.is_none())
                    .map(|c| c.index)
                    .collect();
                if hidden_indices.len() < 2 {
                    return Err(GameError::new(
                        "NOT_ENOUGH_CARDS",
                        "Tidak cukup kartu tertutup untuk diacak.",
                        409,
                    ));
                }
                let mut symbols: Vec<u16> = hidden_indices
                    .iter()
                    .map(|&idx| self.deck[idx].symbol_id)
                    .collect();
                symbols.shuffle(&mut rand::rng());
                for (pos, idx) in hidden_indices.into_iter().enumerate() {
                    self.deck[idx].symbol_id = symbols[pos];
                }
                self.active_hint = None;
                extra_shuffled = true;
                message = format!("{player_name} mengacak ulang semua kartu yang tertutup!");
            }
            "curi_poin" => {
                let top_opp_id = players
                    .iter()
                    .enumerate()
                    .filter(|(idx, p)| *idx != player_idx && self.is_active_player(p))
                    .max_by_key(|(_, p)| {
                        self.player_states.get(&p.id).map(|s| s.score).unwrap_or(0)
                    })
                    .map(|(_, p)| (p.id.clone(), p.name.clone()));

                if let Some((opp_id, opp_name)) = top_opp_id {
                    let opp_score = self.player_states.get(&opp_id).map(|s| s.score).unwrap_or(0);
                    if opp_score > 0 {
                        let stolen = opp_score.min(10);
                        if let Some(opp_st) = self.player_states.get_mut(&opp_id) {
                            opp_st.score -= stolen;
                        }
                        self.player_states.entry(player_id.to_string()).or_default().score += stolen;
                        message = format!("{player_name} mencuri {stolen} poin dari {opp_name}!");
                    } else {
                        self.player_states.entry(player_id.to_string()).or_default().score += 5;
                        message = format!("{player_name} memakai Curi Poin (skor lawan 0 -> +5 poin)!");
                    }
                } else {
                    self.player_states.entry(player_id.to_string()).or_default().score += 5;
                    message = format!("{player_name} memakai Curi Poin (+5 poin)!");
                }
            }
            "tekanan_waktu" => {
                if self.turn_seconds > 0 {
                    let max_pen = self.turn_seconds.saturating_sub(3);
                    self.next_turn_penalty_sec = (self.next_turn_penalty_sec + 3).min(max_pen);
                    message = format!(
                        "{player_name} memasang Tekanan Waktu (-3d untuk giliran lawan berikutnya)!"
                    );
                } else {
                    self.player_states.entry(player_id.to_string()).or_default().score += 5;
                    message = format!("{player_name} memakai Tekanan Waktu (Mode Bebas -> +5 poin)!");
                }
            }
            _ => return Err(GameError::new("UNKNOWN_SKILL", "Skill tidak dikenal.", 400)),
        }

        if let Some(st) = self.player_states.get_mut(player_id) {
            if let Some(slot) = st.skills.iter_mut().find(|s| s.id == skill_id && !s.used) {
                slot.used = true;
            }
        }

        let id = self.next_event_id();
        let mut ev = json!({
            "id": id,
            "type": "skill_used",
            "skillId": skill_id,
            "skillName": Self::skill_name(skill_id),
            "playerIndex": player_idx,
            "message": message,
        });
        if extra_shuffled {
            if let Some(map) = ev.as_object_mut() {
                map.insert("shuffled".into(), json!(true));
            }
        }
        self.last_event = ev;

        Ok(EngineStepResult::changed())
    }
}

impl GameEngine for MejaMemoriEngine {
    fn game_id(&self) -> GameId {
        GameId::MejaMemori
    }

    fn status_str(&self) -> String {
        self.status.clone()
    }

    fn summary_status(&self) -> &'static str {
        match self.status.as_str() {
            "waiting" => "lobby",
            "finished" => "finished",
            _ => "playing",
        }
    }

    fn is_lobby(&self) -> bool {
        self.status == "waiting" || self.status == "finished"
    }

    fn summary_extra(&self) -> Value {
        json!({
            "cardCount": self.card_count,
            "peekSeconds": self.peek_seconds,
            "turnSeconds": self.turn_seconds,
            "skillsEnabled": self.skills_enabled,
        })
    }

    fn on_player_joined(&mut self, player: &RoomPlayerMeta) {
        let mid_game = self.status != "waiting" && self.status != "finished";
        self.player_states.insert(
            player.id.clone(),
            MemoryPlayerState {
                waiting_next_round: mid_game,
                ..MemoryPlayerState::default()
            },
        );
        let id = self.next_event_id();
        self.last_event = json!({
            "id": id,
            "type": "player_joined",
            "playerName": player.name,
        });
    }

    fn on_player_renamed(&mut self, _player_id: &str, _new_name: &str) {}

    fn on_player_left_lobby(&mut self, player_id: &str) {
        self.player_states.remove(player_id);
        let id = self.next_event_id();
        self.last_event = json!({
            "id": id,
            "type": "player_left",
        });
    }

    fn on_player_surrender(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if self.status != "playing" && self.status != "peeking" {
            return EngineStepResult::unchanged();
        }
        let Some(player_idx) = players.iter().position(|p| p.id == player_id) else {
            return EngineStepResult::unchanged();
        };
        if self.player_states.get(player_id).is_some_and(|s| s.waiting_next_round) {
            return EngineStepResult::unchanged();
        }

        players[player_idx].surrendered = true;
        if let Some(st) = self.player_states.get_mut(player_id) {
            st.buffs = PlayerBuffs::default();
        }

        let active_indices: Vec<usize> = players
            .iter()
            .enumerate()
            .filter(|(_, p)| self.is_active_player(p))
            .map(|(i, _)| i)
            .collect();

        if active_indices.len() <= 1 {
            self.clear_timers();
            for card in &mut self.deck {
                card.face_up = true;
            }
            self.status = "finished".to_string();
            self.resolving = false;
            self.open_indices.clear();
            self.streak = 0;
            self.ended_by_surrender = true;
            self.winner = active_indices
                .first()
                .map(|&i| json!(i))
                .unwrap_or_else(|| json!("draw"));
            self.winners = active_indices;
            let id = self.next_event_id();
            self.last_event = json!({
                "id": id,
                "type": "surrender_end",
                "surrenderedPlayer": player_idx,
                "winner": self.winner,
            });
            return EngineStepResult::changed();
        }

        if player_idx == self.current_turn && !self.resolving {
            if self.status == "playing" {
                for &idx in &self.open_indices {
                    if let Some(card) = self.deck.get_mut(idx) {
                        if card.matched_by.is_none() {
                            card.face_up = false;
                        }
                    }
                }
                self.open_indices.clear();
                self.streak = 0;
                self.current_turn = self.find_next_active_player(players, player_idx);
                self.start_turn_timer(true);
            } else {
                self.current_turn = self.find_next_active_player(players, player_idx);
            }
        }

        let id = self.next_event_id();
        self.last_event = json!({
            "id": id,
            "type": "player_surrendered",
            "surrenderedPlayer": player_idx,
            "currentTurn": self.current_turn,
        });
        EngineStepResult::changed()
    }

    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>) {
        self.clear_timers();
        self.status = "waiting".to_string();
        self.next_turn_penalty_sec = 0;
        self.deck.clear();
        self.open_indices.clear();
        self.resolving = false;
        self.streak = 0;
        self.current_turn = 0;
        self.starting_player = 0;
        self.winner = Value::Null;
        self.winners.clear();
        self.ended_by_surrender = false;
        self.round = 0;
        for p in players.iter_mut() {
            p.ready = false;
            p.surrendered = false;
            self.player_states.insert(p.id.clone(), MemoryPlayerState::default());
        }
    }

    fn update_config(&mut self, config: &Value, max_players: usize) -> Result<(), GameError> {
        if !(2..=4).contains(&max_players) {
            return Err(GameError::new(
                "INVALID_MAX_PLAYERS",
                "Jumlah pemain harus antara 2 hingga 4 orang.",
                400,
            ));
        }
        self.max_players = max_players;
        self.apply_config_fields(config)?;
        let id = self.next_event_id();
        self.last_event = json!({
            "id": id,
            "type": "config_updated",
            "cardCount": self.card_count,
            "peekSeconds": self.peek_seconds,
            "turnSeconds": self.turn_seconds,
            "maxPlayers": self.max_players,
            "skillsEnabled": self.skills_enabled,
        });
        Ok(())
    }

    fn set_ready(&mut self, _player_id: &str, _ready: Option<bool>) -> Result<bool, GameError> {
        if self.status != "finished" {
            return Err(GameError::new(
                "INVALID_STATE",
                "Status siap main lagi hanya tersedia setelah ronde selesai.",
                409,
            ));
        }
        Ok(true)
    }

    fn start_game(&mut self, players: &mut Vec<RoomPlayerMeta>, config: &Value) -> Result<EngineStepResult, GameError> {
        if players.len() < 2 {
            return Err(GameError::new(
                "MIN_PLAYERS",
                "Minimal 2 pemain diperlukan untuk memulai.",
                409,
            ));
        }
        if self.status != "waiting" && self.status != "finished" {
            return Err(GameError::new(
                "ALREADY_PLAYING",
                "Pertandingan sedang berlangsung.",
                409,
            ));
        }

        self.apply_config_fields(config)?;
        self.clear_timers();

        let next_round = self.round + 1;
        let next_starter = if self.round == 0 {
            0
        } else {
            (self.starting_player + 1) % players.len()
        };

        self.round = next_round;
        self.starting_player = next_starter;
        self.current_turn = next_starter;
        self.streak = 0;
        self.resolving = false;
        self.moves = 0;
        self.winner = Value::Null;
        self.winners.clear();
        self.ended_by_surrender = false;
        self.next_turn_penalty_sec = 0;
        self.open_indices.clear();
        self.deck = Self::create_shuffled_deck(self.card_count);

        for p in players.iter_mut() {
            p.ready = false;
            p.surrendered = false;
            let skills = if self.skills_enabled {
                Self::deal_random_skills()
            } else {
                Vec::new()
            };
            self.player_states.insert(
                p.id.clone(),
                MemoryPlayerState {
                    score: 0,
                    pairs: 0,
                    max_streak: 0,
                    skills,
                    buffs: PlayerBuffs::default(),
                    waiting_next_round: false,
                },
            );
        }

        if self.peek_seconds > 0.0 {
            let peek_ms = (self.peek_seconds as f64 * 1000.0).round().max(15.0) as u64;
            for card in &mut self.deck {
                card.face_up = true;
            }
            self.status = "peeking".to_string();
            self.peek_duration_ms = peek_ms;
            self.peek_ends_at = Some(Instant::now() + Duration::from_millis(peek_ms));
            let id = self.next_event_id();
            self.last_event = json!({
                "id": id,
                "type": "peek_started",
                "round": self.round,
                "cardCount": self.card_count,
                "peekSeconds": self.peek_seconds,
                "turnSeconds": self.turn_seconds,
                "currentTurn": self.current_turn,
            });
        } else {
            self.status = "playing".to_string();
            self.peek_duration_ms = 0;
            self.peek_ends_at = None;
            let id = self.next_event_id();
            self.last_event = json!({
                "id": id,
                "type": "game_started",
                "round": self.round,
                "cardCount": self.card_count,
                "turnSeconds": self.turn_seconds,
                "currentTurn": self.current_turn,
            });
            self.start_turn_timer(false);
        }

        Ok(EngineStepResult::changed())
    }

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        players: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError> {
        match msg {
            ClientMessage::FlipCard { card_index } => {
                self.flip_card(player_id, *card_index, players)
            }
            ClientMessage::UseSkill { skill_id, .. } => {
                self.use_skill(player_id, skill_id, players)
            }
            _ => Err(GameError::new(
                "INVALID_ACTION",
                "Aksi tidak valid untuk Meja Memori.",
                400,
            )),
        }
    }

    fn on_timer(&mut self, players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        if self.clocks_paused {
            return EngineStepResult::unchanged();
        }
        let now = Instant::now();
        let mut changed = false;

        if let Some(hint) = &self.active_hint {
            if now >= hint.expires_at {
                self.active_hint = None;
                changed = true;
            }
        }

        if let Some(peek_end) = self.peek_ends_at {
            if now >= peek_end && self.status == "peeking" {
                self.peek_ends_at = None;
                self.peek_duration_ms = 0;
                for card in &mut self.deck {
                    card.face_up = false;
                }
                self.status = "playing".to_string();
                let id = self.next_event_id();
                self.last_event = json!({
                    "id": id,
                    "type": "peek_ended",
                    "currentTurn": self.current_turn,
                });
                self.start_turn_timer(false);
                changed = true;
            }
        }

        if let Some(mismatch_end) = self.mismatch_ends_at {
            if now >= mismatch_end && self.resolving {
                self.mismatch_ends_at = None;
                for &idx in &self.open_indices {
                    if let Some(card) = self.deck.get_mut(idx) {
                        if card.matched_by.is_none() {
                            card.face_up = false;
                        }
                    }
                }
                self.open_indices.clear();
                self.resolving = false;

                let cur_idx = self.current_turn;
                let cur_surrendered = players.get(cur_idx).is_some_and(|p| p.surrendered);
                if self.mismatch_shield_saved && !cur_surrendered {
                    if let Some(pid) = players.get(cur_idx).map(|p| p.id.clone()) {
                        if let Some(st) = self.player_states.get_mut(&pid) {
                            st.buffs.shield = false;
                        }
                    }
                    let id = self.next_event_id();
                    self.last_event = json!({
                        "id": id,
                        "type": "shield_saved",
                        "playerIndex": cur_idx,
                        "currentTurn": cur_idx,
                    });
                    self.start_turn_timer(false);
                } else {
                    if let Some(pid) = players.get(cur_idx).map(|p| p.id.clone()) {
                        if let Some(st) = self.player_states.get_mut(&pid) {
                            st.buffs = PlayerBuffs::default();
                        }
                    }
                    self.streak = 0;
                    self.current_turn = self.find_next_active_player(players, cur_idx);
                    let id = self.next_event_id();
                    self.last_event = json!({
                        "id": id,
                        "type": "turn_change",
                        "currentTurn": self.current_turn,
                    });
                    self.start_turn_timer(true);
                }
                self.mismatch_shield_saved = false;
                changed = true;
            }
        }

        if let Some(turn_end) = self.turn_ends_at {
            if now >= turn_end && self.status == "playing" && !self.resolving {
                self.turn_ends_at = None;
                self.turn_duration_ms = 0;
                for &idx in &self.open_indices {
                    if let Some(card) = self.deck.get_mut(idx) {
                        if card.matched_by.is_none() {
                            card.face_up = false;
                        }
                    }
                }
                self.open_indices.clear();
                self.streak = 0;
                self.moves += 1;

                let timed_out = self.current_turn;
                if let Some(pid) = players.get(timed_out).map(|p| p.id.clone()) {
                    if let Some(st) = self.player_states.get_mut(&pid) {
                        st.buffs = PlayerBuffs::default();
                    }
                }
                self.current_turn = self.find_next_active_player(players, timed_out);
                let id = self.next_event_id();
                self.last_event = json!({
                    "id": id,
                    "type": "turn_timeout",
                    "timedOutPlayer": timed_out,
                    "currentTurn": self.current_turn,
                });
                self.start_turn_timer(true);
                changed = true;
            }
        }

        if changed {
            EngineStepResult::changed()
        } else {
            EngineStepResult::unchanged()
        }
    }

    fn next_deadline(&self) -> Option<Instant> {
        if self.clocks_paused {
            return None;
        }
        [
            self.peek_ends_at,
            self.mismatch_ends_at,
            self.turn_ends_at,
            self.active_hint.as_ref().map(|h| h.expires_at),
        ]
        .into_iter()
        .flatten()
        .min()
    }

    fn set_tournament_mode(&mut self, enabled: bool) {
        self.tournament_mode = enabled;
    }

    fn set_clocks_paused(&mut self, paused: bool) {
        if self.clocks_paused == paused {
            return;
        }
        let now = Instant::now();
        if paused {
            self.clocks_paused = true;
            self.pause_started_at = Some(now);
        } else {
            self.clocks_paused = false;
            if let Some(started) = self.pause_started_at.take() {
                let delta = now.saturating_duration_since(started);
                if let Some(dl) = self.peek_ends_at.as_mut() {
                    *dl += delta;
                }
                if let Some(dl) = self.mismatch_ends_at.as_mut() {
                    *dl += delta;
                }
                if let Some(dl) = self.turn_ends_at.as_mut() {
                    *dl += delta;
                }
                if let Some(hint) = self.active_hint.as_mut() {
                    hint.expires_at += delta;
                }
            }
        }
    }

    fn start_tournament_game(
        &mut self,
        players: &mut Vec<RoomPlayerMeta>,
        config: &Value,
    ) -> Result<EngineStepResult, GameError> {
        self.tournament_mode = true;
        self.status = "waiting".to_string();
        let res = self.start_game(players, config)?;
        if self.clocks_paused {
            self.pause_started_at = Some(Instant::now());
        }
        Ok(res)
    }

    fn game_outcome(&self, players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        if self.status != "finished" {
            return None;
        }
        let mut ranked: Vec<(usize, u32, u32)> = players
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let st = self.player_states.get(&p.id);
                let score = if p.surrendered { 0 } else { st.map(|s| s.score).unwrap_or(0) };
                let pairs = if p.surrendered { 0 } else { st.map(|s| s.pairs).unwrap_or(0) };
                (i, score, pairs)
            })
            .collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2)));
        let placements: Vec<String> = ranked
            .iter()
            .filter_map(|(i, _, _)| players.get(*i).map(|p| p.id.clone()))
            .collect();
        let is_draw = self.winner == json!("draw") || self.winners.len() > 1;
        let winner_id = if is_draw {
            None
        } else {
            self.winners
                .first()
                .and_then(|&idx| players.get(idx).map(|p| p.id.clone()))
                .or_else(|| placements.first().cloned())
        };
        let reason = if self.ended_by_surrender {
            "LAWAN_MENYERAH"
        } else if is_draw {
            "DRAW"
        } else {
            "MENANG_BIASA"
        }
        .to_string();
        Some(GameOutcome {
            winner_id,
            placements,
            is_draw,
            reason,
        })
    }

    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players: &[RoomPlayerMeta]) -> Value {
        let now = Instant::now();
        let viewer_index = viewer_id
            .and_then(|vid| players.iter().position(|p| p.id == vid))
            .map(|i| i as isize)
            .unwrap_or(-1);

        let peek_remaining_ms = if self.status == "peeking" {
            self.peek_ends_at
                .map(|dl| dl.saturating_duration_since(now).as_millis() as u64)
                .unwrap_or(0)
        } else {
            0
        };

        let turn_remaining_ms = if self.status == "playing" && !self.resolving {
            self.turn_ends_at
                .map(|dl| dl.saturating_duration_since(now).as_millis() as u64)
                .unwrap_or(0)
        } else {
            0
        };

        let hint_indices: Option<HashSet<usize>> = self.active_hint.as_ref().and_then(|h| {
            if viewer_index >= 0 && h.owner_index == viewer_index as usize && now < h.expires_at {
                Some(h.indices.iter().copied().collect())
            } else {
                None
            }
        });

        let deck: Vec<SerializedCard> = self
            .deck
            .iter()
            .map(|card| {
                let is_hinted = hint_indices
                    .as_ref()
                    .is_some_and(|set| set.contains(&card.index) && !card.face_up && card.matched_by.is_none());
                let reveal_symbol = card.face_up || card.matched_by.is_some() || is_hinted;
                SerializedCard {
                    index: card.index,
                    face_up: card.face_up,
                    matched_by: card.matched_by,
                    hinted: is_hinted,
                    symbol_id: if reveal_symbol { Some(card.symbol_id) } else { None },
                }
            })
            .collect();

        let serialized_players: Vec<SerializedMemoryPlayer> = players
            .iter()
            .map(|p| {
                let st = self.player_states.get(&p.id).cloned().unwrap_or_default();
                SerializedMemoryPlayer {
                    name: p.name.clone(),
                    score: st.score,
                    pairs: st.pairs,
                    max_streak: st.max_streak,
                    connected: p.connected,
                    rematch_ready: p.ready,
                    surrendered: p.surrendered,
                    waiting_next_round: st.waiting_next_round,
                    skills: st.skills,
                    buffs: st.buffs,
                }
            })
            .collect();

        json!({
            "gameId": GameId::MejaMemori.as_str(),
            "gameName": GameId::MejaMemori.display_name(),
            "status": self.status,
            "maxPlayers": self.max_players,
            "skillsEnabled": self.skills_enabled,
            "cardCount": self.card_count,
            "peekSeconds": self.peek_seconds,
            "peekDurationMs": self.peek_duration_ms,
            "peekRemainingMs": peek_remaining_ms,
            "turnSeconds": self.turn_seconds,
            "turnDurationMs": self.turn_duration_ms,
            "turnRemainingMs": turn_remaining_ms,
            "nextTurnPenaltySec": self.next_turn_penalty_sec,
            "round": self.round,
            "startingPlayer": self.starting_player,
            "currentTurn": self.current_turn,
            "streak": self.streak,
            "resolving": self.resolving,
            "moves": self.moves,
            "winner": self.winner,
            "winners": self.winners,
            "endedBySurrender": self.ended_by_surrender,
            "yourIndex": viewer_index,
            "players": serialized_players,
            "deck": deck,
            "lastEvent": self.last_event,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two_players() -> Vec<RoomPlayerMeta> {
        vec![
            RoomPlayerMeta {
                id: "p1".into(),
                name: "Budi".into(),
                is_bot: false,
                connected: true,
                ready: false,
                surrendered: false,
            },
            RoomPlayerMeta {
                id: "p2".into(),
                name: "Sari".into(),
                is_bot: false,
                connected: true,
                ready: false,
                surrendered: false,
            },
        ]
    }

    #[test]
    fn start_game_deals_200_cards_and_3_unique_skills() {
        let mut players = two_players();
        let mut engine = MejaMemoriEngine::new(
            2,
            &json!({ "cardCount": 200, "peekSeconds": 2.5, "turnSeconds": 10, "skillsEnabled": true }),
        )
        .unwrap();

        engine.start_game(&mut players, &json!({})).unwrap();
        assert_eq!(engine.status, "peeking");
        assert_eq!(engine.deck.len(), 200);
        assert_eq!(engine.peek_duration_ms, 2500);

        let mut sym_counts: HashMap<u16, usize> = HashMap::new();
        for c in &engine.deck {
            assert!(c.face_up);
            *sym_counts.entry(c.symbol_id).or_default() += 1;
        }
        assert_eq!(sym_counts.len(), 100);
        assert!(sym_counts.values().all(|&n| n == 2));

        for p in &players {
            let st = &engine.player_states[&p.id];
            assert_eq!(st.skills.len(), 3);
            let uniq: HashSet<&str> = st.skills.iter().map(|s| s.id.as_str()).collect();
            assert_eq!(uniq.len(), 3);
        }

        // Flipping during peek must return 409
        let err = engine.flip_card("p1", 0, &players).err().unwrap();
        assert_eq!(err.status, 409);
    }

    #[test]
    fn match_keeps_turn_and_mismatch_switches_after_950ms() {
        let mut players = two_players();
        let mut engine = MejaMemoriEngine::new(
            2,
            &json!({ "cardCount": 4, "peekSeconds": 0, "turnSeconds": 0, "skillsEnabled": false }),
        )
        .unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();
        assert_eq!(engine.status, "playing");

        // Closed cards must redact symbolId
        let snap = engine.serialize_for_viewer(Some("p1"), &players);
        assert!(snap["deck"].as_array().unwrap().iter().all(|c| c["symbolId"].is_null()));

        // Force deterministic layout: [0, 0, 1, 1]
        engine.deck[0].symbol_id = 0;
        engine.deck[1].symbol_id = 0;
        engine.deck[2].symbol_id = 1;
        engine.deck[3].symbol_id = 1;

        // Mismatch: 0 and 2
        engine.flip_card("p1", 0, &players).unwrap();
        engine.flip_card("p1", 2, &players).unwrap();
        assert!(engine.resolving);

        // Simulate 950ms elapsed
        engine.mismatch_ends_at = Some(Instant::now() - Duration::from_millis(5));
        let step = engine.on_timer(&mut players);
        assert!(step.state_changed);
        assert!(!engine.resolving);
        assert_eq!(engine.current_turn, 1);

        // P2 matches pair 0+1 (+10) and pair 2+3 (+15) -> finishes
        engine.flip_card("p2", 0, &players).unwrap();
        engine.flip_card("p2", 1, &players).unwrap();
        assert_eq!(engine.player_states["p2"].score, 10);
        assert_eq!(engine.current_turn, 1);

        engine.flip_card("p2", 2, &players).unwrap();
        engine.flip_card("p2", 3, &players).unwrap();
        assert_eq!(engine.player_states["p2"].score, 25);
        assert_eq!(engine.status, "finished");
        assert_eq!(engine.winner, json!(1));
    }

    #[test]
    fn skills_shield_double_points_buka_pasti_and_surrender_work() {
        let mut players = two_players();
        let mut engine = MejaMemoriEngine::new(
            2,
            &json!({ "cardCount": 8, "peekSeconds": 0, "turnSeconds": 10, "skillsEnabled": true }),
        )
        .unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();

        // Give P1 specific skills to test
        engine.player_states.get_mut("p1").unwrap().skills = vec![
            SkillSlot { id: "tameng".into(), used: false },
            SkillSlot { id: "poin_ganda".into(), used: false },
            SkillSlot { id: "buka_pasti".into(), used: false },
        ];
        engine.deck[0].symbol_id = 0;
        engine.deck[1].symbol_id = 1;
        engine.deck[2].symbol_id = 0;
        engine.deck[3].symbol_id = 1;

        engine.use_skill("p1", "tameng", &players).unwrap();
        engine.flip_card("p1", 0, &players).unwrap();
        engine.flip_card("p1", 1, &players).unwrap();
        engine.mismatch_ends_at = Some(Instant::now() - Duration::from_millis(1));
        engine.on_timer(&mut players);
        // Shield saved P1's turn!
        assert_eq!(engine.current_turn, 0);

        engine.use_skill("p1", "poin_ganda", &players).unwrap();
        engine.use_skill("p1", "buka_pasti", &players).unwrap();
        assert_eq!(engine.player_states["p1"].score, 20);

        // Surrender ends 2-player game immediately
        let res = engine.on_player_surrender("p1", &mut players);
        assert!(res.state_changed);
        assert_eq!(engine.status, "finished");
        assert!(engine.ended_by_surrender);
        assert_eq!(engine.winner, json!(1));
    }
}

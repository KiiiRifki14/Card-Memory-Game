use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rand::Rng;
use serde::Serialize;
use serde_json::{json, Value};

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

const RAW_WORDS: &str = include_str!(concat!(env!("OUT_DIR"), "/sambung_kata_words.txt"));
const PLAYER_COLORS: [&str; 6] = ["#C89B3C", "#2D7D46", "#B9382C", "#2B6CB0", "#8B5CF6", "#D97706"];
const SMART_TWO_LETTER_MIN_WORDS: usize = 20;
const MAX_WORD_LENGTH: usize = 24;

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct WordDictionary {
    pub words: Vec<&'static str>,
    pub word_set: HashSet<&'static str>,
    pub by_prefix1: HashMap<u8, Vec<&'static str>>,
    pub by_prefix2: HashMap<(u8, u8), Vec<&'static str>>,
    pub starter_words: Vec<&'static str>,
}

static DICT: OnceLock<WordDictionary> = OnceLock::new();

pub fn dictionary() -> &'static WordDictionary {
    DICT.get_or_init(|| WordDictionary::from_raw(RAW_WORDS))
}

impl WordDictionary {
    pub fn from_raw(raw: &'static str) -> Self {
        let mut words: Vec<&'static str> = Vec::with_capacity(20_000);
        let mut word_set: HashSet<&'static str> = HashSet::with_capacity(20_000);
        let mut by_prefix1: HashMap<u8, Vec<&'static str>> = HashMap::new();
        let mut by_prefix2: HashMap<(u8, u8), Vec<&'static str>> = HashMap::new();

        for line in raw.lines() {
            let w = line.trim();
            if w.len() < 3 || w.len() > 12 || !w.bytes().all(|b| b.is_ascii_lowercase()) {
                continue;
            }
            if !word_set.insert(w) {
                continue;
            }
            words.push(w);
            let bytes = w.as_bytes();
            by_prefix1.entry(bytes[0]).or_default().push(w);
            by_prefix2.entry((bytes[0], bytes[1])).or_default().push(w);
        }

        let starter_words: Vec<&'static str> = words
            .iter()
            .copied()
            .filter(|w| {
                let len = w.len();
                if !(4..=7).contains(&len) {
                    return false;
                }
                let b = w.as_bytes();
                let tail1 = b[len - 1];
                let tail2 = (b[len - 2], b[len - 1]);
                let c1 = by_prefix1.get(&tail1).map_or(0, Vec::len);
                let c2 = by_prefix2.get(&tail2).map_or(0, Vec::len);
                c1 >= 25 && c2 >= 15
            })
            .collect();

        Self {
            words,
            word_set,
            by_prefix1,
            by_prefix2,
            starter_words,
        }
    }

    pub fn has(&self, word: &str) -> bool {
        self.word_set.contains(word)
    }

    fn bucket(&self, prefix: &str) -> &[&'static str] {
        let b = prefix.as_bytes();
        if b.len() == 1 {
            self.by_prefix1.get(&b[0]).map(Vec::as_slice).unwrap_or(&[])
        } else if b.len() >= 2 {
            self.by_prefix2
                .get(&(b[0], b[1]))
                .map(Vec::as_slice)
                .unwrap_or(&[])
        } else {
            &[]
        }
    }

    pub fn get_candidates(&self, prefix: &str, used: &HashSet<String>, min_len: usize) -> Vec<&'static str> {
        let eff_min = min_len.max(3);
        self.bucket(prefix)
            .iter()
            .copied()
            .filter(|w| w.len() >= eff_min && w.starts_with(prefix) && !used.contains(*w))
            .collect()
    }

    pub fn count_continuations(&self, prefix: &str, used: &HashSet<String>, min_len: usize) -> usize {
        let eff_min = min_len.max(3);
        self.bucket(prefix)
            .iter()
            .copied()
            .filter(|w| w.len() >= eff_min && w.starts_with(prefix) && !used.contains(*w))
            .count()
    }

    pub fn has_continuation(&self, prefix: &str, used: &HashSet<String>, min_len: usize) -> bool {
        let eff_min = min_len.max(3);
        self.bucket(prefix)
            .iter()
            .copied()
            .any(|w| w.len() >= eff_min && w.starts_with(prefix) && !used.contains(w))
    }

    pub fn pick_starter(&self, used: &HashSet<String>, prefix_len: usize) -> &'static str {
        let mut rng = rand::rng();
        let min_next_len = (prefix_len + 1).max(3);
        let preferred: Vec<&'static str> = self
            .starter_words
            .iter()
            .copied()
            .filter(|w| {
                if used.contains(*w) {
                    return false;
                }
                let tail = &w[w.len().saturating_sub(prefix_len)..];
                self.has_continuation(tail, used, min_next_len)
            })
            .collect();

        if !preferred.is_empty() {
            return preferred[rng.random_range(0..preferred.len())];
        }

        let fallback: Vec<&'static str> = self
            .words
            .iter()
            .copied()
            .filter(|w| {
                if used.contains(*w) || w.len() < prefix_len {
                    return false;
                }
                let tail = &w[w.len() - prefix_len..];
                self.has_continuation(tail, used, min_next_len)
            })
            .collect();

        if !fallback.is_empty() {
            return fallback[rng.random_range(0..fallback.len())];
        }

        if !self.starter_words.is_empty() {
            self.starter_words[rng.random_range(0..self.starter_words.len())]
        } else {
            self.words.first().copied().unwrap_or("meja")
        }
    }
}

fn resolve_next_prefix(
    word: &str,
    prefix_mode: &str,
    dict: &WordDictionary,
    used: &HashSet<String>,
) -> String {
    if word.is_empty() {
        return String::new();
    }
    match prefix_mode {
        "1" => word[word.len().saturating_sub(1)..].to_string(),
        "2" => word[word.len().saturating_sub(2)..].to_string(),
        _ => {
            if word.len() >= 2 {
                let p2 = &word[word.len() - 2..];
                if dict.count_continuations(p2, used, 3) >= SMART_TWO_LETTER_MIN_WORDS {
                    return p2.to_string();
                }
            }
            word[word.len().saturating_sub(1)..].to_string()
        }
    }
}

fn compute_streak_bonus(streak: u32, enabled: bool) -> (u32, &'static str, bool) {
    if !enabled || streak == 0 {
        return (0, "Normal", false);
    }
    let (bonus, label, milestone) = match streak {
        0..=2 => (0, "Normal", false),
        3..=4 => (5, "Nice Streak", streak == 3),
        5..=9 => (10, "On Fire", streak == 5),
        10..=14 => (20, "Unstoppable", streak == 10),
        15..=19 => (30, "Legendary", streak == 15),
        _ => (50, "Godlike", streak == 20),
    };
    (bonus.min(50), label, milestone)
}

#[derive(Debug, Clone)]
pub struct SambungKataConfig {
    pub prefix_mode: String,
    pub game_mode: String,
    pub streak_enabled: bool,
    pub turn_timer_seconds: u64,
    pub initial_lives: u32,
    pub accelerate_timer: bool,
    pub bot_difficulty: String,
    pub fill_with_bots: bool,
}

impl Default for SambungKataConfig {
    fn default() -> Self {
        Self {
            prefix_mode: "smart".to_string(),
            game_mode: "bebas".to_string(),
            streak_enabled: true,
            turn_timer_seconds: 15,
            initial_lives: 3,
            accelerate_timer: true,
            bot_difficulty: "normal".to_string(),
            fill_with_bots: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SambungKataPlayer {
    pub id: String,
    pub name: String,
    pub is_bot: bool,
    pub connected: bool,
    pub ready: bool,
    pub surrendered: bool,
    pub lives: u32,
    pub max_lives: u32,
    pub score: u32,
    pub words_accepted: u32,
    pub streak: u32,
    pub current_streak: u32,
    pub highest_streak: u32,
    pub total_streak_bonus: u32,
    pub streak_label: String,
    pub last_word: String,
    pub alive: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SambungKataEvent {
    pub event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub word: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub player_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub player_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub points: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_points: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub length_bonus: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed_bonus_value: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed_bonus: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streak: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streak_bonus: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streak_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streak_milestone: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lives_left: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eliminated: Option<bool>,
    pub message: String,
}

#[derive(Debug, Clone)]
struct SambungKataMatch {
    players: Vec<SambungKataPlayer>,
    used_words: HashSet<String>,
    current_word: String,
    required_prefix: String,
    current_turn: usize,
    successful_turns: u32,
    consecutive_timeouts: u32,
    round_number: u32,
    turn_duration_ms: u64,
    turn_started_instant: Instant,
    turn_started_epoch_ms: u64,
    history: Vec<SambungKataEvent>,
    last_event: Option<SambungKataEvent>,
    eliminated_order: Vec<String>,
    phase: String,
    winner: Value,
    winner_id: Option<String>,
    winners: Vec<usize>,
    placements: Vec<String>,
    ended_by_surrender: bool,
}

pub struct SambungKataEngine {
    max_players: usize,
    room_status: String,
    config: SambungKataConfig,
    match_state: Option<SambungKataMatch>,
    turn_deadline: Option<Instant>,
    bot_deadline: Option<Instant>,
    clocks_paused: bool,
    pause_started_at: Option<Instant>,
    tournament_mode: bool,
}

impl SambungKataEngine {
    pub fn new(max_players: usize, raw_config: &Value) -> Result<Self, GameError> {
        let mut engine = Self {
            max_players: max_players.clamp(2, 6),
            room_status: "lobby".to_string(),
            config: SambungKataConfig::default(),
            match_state: None,
            turn_deadline: None,
            bot_deadline: None,
            clocks_paused: false,
            pause_started_at: None,
            tournament_mode: false,
        };
        engine.update_config(raw_config, engine.max_players)?;
        Ok(engine)
    }

    fn compute_turn_duration_ms(cfg: &SambungKataConfig, successful_turns: u32) -> u64 {
        let secs = if cfg.accelerate_timer {
            cfg.turn_timer_seconds
                .saturating_sub((successful_turns / 5) as u64)
                .max(6)
        } else {
            cfg.turn_timer_seconds
        };
        secs * 1000
    }

    fn find_next_alive_index(players: &[SambungKataPlayer], from: usize) -> usize {
        if players.is_empty() {
            return 0;
        }
        for offset in 1..=players.len() {
            let idx = (from + offset) % players.len();
            if players[idx].alive {
                return idx;
            }
        }
        from
    }

    fn build_placements(players: &[SambungKataPlayer], eliminated_order: &[String]) -> Vec<String> {
        let mut alive: Vec<&SambungKataPlayer> = players.iter().filter(|p| p.alive).collect();
        alive.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| b.lives.cmp(&a.lives)));
        let mut out: Vec<String> = alive.into_iter().map(|p| p.id.clone()).collect();
        for id in eliminated_order.iter().rev() {
            if !out.contains(id) {
                out.push(id.clone());
            }
        }
        for p in players {
            if !out.contains(&p.id) {
                out.push(p.id.clone());
            }
        }
        out
    }

    fn push_event(ms: &mut SambungKataMatch, ev: SambungKataEvent) {
        ms.last_event = Some(ev.clone());
        ms.history.push(ev);
        if ms.history.len() > 20 {
            let drain = ms.history.len() - 20;
            ms.history.drain(0..drain);
        }
    }

    fn finish_match(&mut self, ended_by_surrender: bool) {
        if let Some(ms) = self.match_state.as_mut() {
            let alive: Vec<&SambungKataPlayer> = ms.players.iter().filter(|p| p.alive).collect();
            let placements = Self::build_placements(&ms.players, &ms.eliminated_order);
            let winner_id = if alive.len() == 1 {
                Some(alive[0].id.clone())
            } else if alive.is_empty() {
                placements.first().cloned()
            } else {
                None
            };
            let winner_idx = winner_id
                .as_ref()
                .and_then(|wid| ms.players.iter().position(|p| &p.id == wid));
            ms.phase = "finished".to_string();
            ms.winner = winner_idx.map(|i| json!(i)).unwrap_or_else(|| json!("draw"));
            ms.winner_id = winner_id;
            ms.winners = winner_idx.into_iter().collect();
            ms.placements = placements;
            ms.ended_by_surrender = ended_by_surrender;
        }
        self.room_status = "finished".to_string();
        self.turn_deadline = None;
        self.bot_deadline = None;
    }

    fn schedule_turn_deadlines(&mut self) {
        self.turn_deadline = None;
        self.bot_deadline = None;
        let Some(ms) = self.match_state.as_ref() else {
            return;
        };
        if ms.phase != "playing" {
            return;
        }
        let now = Instant::now();
        let turn_dl = ms.turn_started_instant + Duration::from_millis(ms.turn_duration_ms);
        self.turn_deadline = Some(turn_dl);

        if ms.players.get(ms.current_turn).is_some_and(|p| p.is_bot && p.alive) {
            let mut rng = rand::rng();
            let (base_min_ms, base_max_ms) = match self.config.bot_difficulty.as_str() {
                "santai" => (4200.0f64, 7200.0f64),
                "cerdas" => (2400.0f64, 4400.0f64),
                "master" => (1700.0f64, 3200.0f64),
                _ => (3200.0f64, 5800.0f64),
            };
            let duration_f = (ms.turn_duration_ms.max(4000)) as f64;
            let scale = (duration_f / 15000.0).clamp(0.52, 1.0);
            let min_ms = (base_min_ms * scale).round() as u64;
            let max_ms = ((base_max_ms * scale).round() as u64).max(min_ms + 1);
            let raw_delay = rng.random_range(min_ms..max_ms);
            let safe_max = ms.turn_duration_ms.saturating_sub(950).max(600);
            let think_ms = raw_delay.min(safe_max);
            self.bot_deadline = Some((now + Duration::from_millis(think_ms)).min(turn_dl));
        }
    }

    fn spawn_match(&mut self, players: &[RoomPlayerMeta]) {
        let dict = dictionary();
        let starter_prefix_len = if self.config.prefix_mode == "2" { 2 } else { 1 };
        let mut used_words = HashSet::new();
        let starter = dict.pick_starter(&used_words, starter_prefix_len).to_string();
        used_words.insert(starter.clone());
        let required_prefix =
            resolve_next_prefix(&starter, &self.config.prefix_mode, dict, &used_words);

        let mut list: Vec<(String, String, bool, bool)> = players
            .iter()
            .filter(|p| !p.is_bot)
            .map(|p| (p.id.clone(), p.name.clone(), false, p.connected))
            .collect();

        if self.config.fill_with_bots && !self.tournament_mode {
            let mut bot_num = 1;
            while list.len() < self.max_players {
                list.push((
                    format!("bot_sk_{bot_num}"),
                    format!("Bot Kayu {bot_num}"),
                    true,
                    true,
                ));
                bot_num += 1;
            }
        }

        let sk_players: Vec<SambungKataPlayer> = list
            .into_iter()
            .map(|(id, name, is_bot, connected)| SambungKataPlayer {
                id,
                name,
                is_bot,
                connected,
                ready: true,
                surrendered: false,
                lives: self.config.initial_lives,
                max_lives: self.config.initial_lives,
                score: 0,
                words_accepted: 0,
                streak: 0,
                current_streak: 0,
                highest_streak: 0,
                total_streak_bonus: 0,
                streak_label: "Normal".to_string(),
                last_word: String::new(),
                alive: true,
            })
            .collect();

        let turn_duration_ms = Self::compute_turn_duration_ms(&self.config, 0);
        let starter_event = SambungKataEvent {
            event: "starter".to_string(),
            word: Some(starter.clone()),
            prefix: Some(required_prefix.clone()),
            player_id: None,
            player_name: None,
            points: None,
            base_points: None,
            length_bonus: None,
            speed_bonus_value: None,
            speed_bonus: None,
            streak: None,
            streak_bonus: None,
            streak_label: None,
            streak_milestone: None,
            lives_left: None,
            eliminated: None,
            message: format!("Kata pemantik awal: \"{}\"", starter.to_uppercase()),
        };

        self.match_state = Some(SambungKataMatch {
            players: sk_players,
            used_words,
            current_word: starter,
            required_prefix,
            current_turn: 0,
            successful_turns: 0,
            consecutive_timeouts: 0,
            round_number: 1,
            turn_duration_ms,
            turn_started_instant: Instant::now(),
            turn_started_epoch_ms: now_epoch_ms(),
            history: vec![starter_event.clone()],
            last_event: Some(starter_event),
            eliminated_order: Vec::new(),
            phase: "playing".to_string(),
            winner: Value::Null,
            winner_id: None,
            winners: Vec::new(),
            placements: Vec::new(),
            ended_by_surrender: false,
        });
        self.room_status = "playing".to_string();
        self.clocks_paused = false;
        self.pause_started_at = None;
        self.schedule_turn_deadlines();
    }

    fn apply_submit_word(&mut self, player_id: &str, raw_word: &str) -> Result<(), GameError> {
        let Some(ms) = self.match_state.as_mut() else {
            return Err(GameError::new(
                "GAME_NOT_ACTIVE",
                "Pertandingan belum aktif.",
                409,
            ));
        };
        if ms.phase != "playing" {
            return Err(GameError::new(
                "GAME_NOT_ACTIVE",
                "Permainan sudah selesai atau belum dimulai.",
                409,
            ));
        }
        let Some(cur) = ms.players.get(ms.current_turn) else {
            return Err(GameError::new("GAME_NOT_ACTIVE", "Pemain tidak ditemukan.", 409));
        };
        if cur.id != player_id {
            return Err(GameError::new(
                "NOT_YOUR_TURN",
                "Bukan giliranmu menjawab.",
                403,
            ));
        }

        let word = raw_word.trim().to_ascii_lowercase();
        if word.len() > MAX_WORD_LENGTH {
            return Err(GameError::new(
                "WORD_TOO_LONG",
                "Kata terlalu panjang (maks. 24 huruf).",
                400,
            ));
        }
        if word.is_empty() || !word.bytes().all(|b| b.is_ascii_lowercase()) {
            return Err(GameError::new(
                "INVALID_WORD_CHARS",
                "Gunakan huruf alfabet A-Z saja tanpa spasi atau angka.",
                400,
            ));
        }

        let min_len = (ms.required_prefix.len() + 1).max(3);
        if word.len() < min_len {
            return Err(GameError::new(
                "WORD_TOO_SHORT",
                format!("Kata minimal {min_len} huruf."),
                400,
            ));
        }
        if !word.starts_with(&ms.required_prefix) {
            return Err(GameError::new(
                "WRONG_PREFIX",
                format!("Kata harus diawali '{}'.", ms.required_prefix.to_uppercase()),
                400,
            ));
        }
        if ms.used_words.contains(&word) {
            return Err(GameError::new(
                "WORD_ALREADY_USED",
                "Kata sudah dipakai di ronde ini.",
                400,
            ));
        }

        let dict = dictionary();
        if !dict.has(&word) {
            return Err(GameError::new(
                "WORD_NOT_IN_DICTIONARY",
                "Kata tidak ditemukan di kamus Meja Main.",
                400,
            ));
        }

        let elapsed_ms = ms.turn_started_instant.elapsed().as_millis() as u64;
        let base_points = 10u32;
        let length_bonus = ((word.len().saturating_sub(4)) * 2).min(10) as u32;
        let speed_bonus = if elapsed_ms < 4000 { 5 } else { 0 };
        let streak_enabled = self.config.streak_enabled;

        let (p_id, p_name, points, new_streak, streak_bonus, streak_label, streak_milestone) = {
            let p = &mut ms.players[ms.current_turn];
            p.streak += 1;
            p.current_streak = p.streak;
            if p.current_streak > p.highest_streak {
                p.highest_streak = p.current_streak;
            }
            let (s_bonus, s_label, s_milestone) = compute_streak_bonus(p.current_streak, streak_enabled);
            let total_pts = base_points + length_bonus + speed_bonus + s_bonus;
            p.score += total_pts;
            p.words_accepted += 1;
            p.total_streak_bonus += s_bonus;
            p.streak_label = s_label.to_string();
            p.last_word = word.clone();
            (
                p.id.clone(),
                p.name.clone(),
                total_pts,
                p.current_streak,
                s_bonus,
                s_label.to_string(),
                s_milestone,
            )
        };

        ms.used_words.insert(word.clone());
        ms.successful_turns += 1;
        ms.consecutive_timeouts = 0;

        let word_event = SambungKataEvent {
            event: "word".to_string(),
            word: Some(word.clone()),
            prefix: None,
            player_id: Some(p_id),
            player_name: Some(p_name.clone()),
            points: Some(points),
            base_points: Some(base_points),
            length_bonus: Some(length_bonus),
            speed_bonus_value: Some(speed_bonus),
            speed_bonus: Some(speed_bonus > 0),
            streak: Some(new_streak),
            streak_bonus: Some(streak_bonus),
            streak_label: Some(streak_label),
            streak_milestone: Some(streak_milestone),
            lives_left: None,
            eliminated: None,
            message: format!("{}: \"{}\" (+{})", p_name, word.to_uppercase(), points),
        };
        Self::push_event(ms, word_event);

        let next_prefix = resolve_next_prefix(&word, &self.config.prefix_mode, dict, &ms.used_words);
        let min_next_len = (next_prefix.len() + 1).max(3);
        if !dict.has_continuation(&next_prefix, &ms.used_words, min_next_len) {
            let starter_prefix_len = if self.config.prefix_mode == "2" { 2 } else { 1 };
            let new_starter = dict.pick_starter(&ms.used_words, starter_prefix_len).to_string();
            ms.used_words.insert(new_starter.clone());
            let new_prefix = resolve_next_prefix(&new_starter, &self.config.prefix_mode, dict, &ms.used_words);
            ms.current_word = new_starter.clone();
            ms.required_prefix = new_prefix.clone();
            Self::push_event(
                ms,
                SambungKataEvent {
                    event: "dead_end_reset".to_string(),
                    word: Some(new_starter.clone()),
                    prefix: Some(new_prefix),
                    player_id: None,
                    player_name: None,
                    points: None,
                    base_points: None,
                    length_bonus: None,
                    speed_bonus_value: None,
                    speed_bonus: None,
                    streak: None,
                    streak_bonus: None,
                    streak_label: None,
                    streak_milestone: None,
                    lives_left: None,
                    eliminated: None,
                    message: format!(
                        "Akhiran buntu! Kata pemantik baru: \"{}\"",
                        new_starter.to_uppercase()
                    ),
                },
            );
        } else {
            ms.current_word = word;
            ms.required_prefix = next_prefix;
        }

        ms.current_turn = Self::find_next_alive_index(&ms.players, ms.current_turn);
        ms.round_number += 1;
        ms.turn_duration_ms = Self::compute_turn_duration_ms(&self.config, ms.successful_turns);
        ms.turn_started_instant = Instant::now();
        ms.turn_started_epoch_ms = now_epoch_ms();

        self.schedule_turn_deadlines();
        Ok(())
    }

    fn apply_timeout(&mut self) -> bool {
        let Some(ms) = self.match_state.as_mut() else {
            return false;
        };
        if ms.phase != "playing" {
            return false;
        }
        let Some(p) = ms.players.get_mut(ms.current_turn) else {
            self.finish_match(false);
            return true;
        };

        p.lives = p.lives.saturating_sub(1);
        p.streak = 0;
        p.current_streak = 0;
        p.streak_label = "Normal".to_string();
        let eliminated = p.lives == 0;
        if eliminated {
            p.alive = false;
            ms.eliminated_order.push(p.id.clone());
        }
        let p_id = p.id.clone();
        let p_name = p.name.clone();
        let lives_left = p.lives;
        ms.consecutive_timeouts += 1;

        let msg = if eliminated {
            format!("{p_name} kehabisan waktu & gugur!")
        } else {
            format!("{p_name} kehabisan waktu (-1 nyawa)")
        };
        Self::push_event(
            ms,
            SambungKataEvent {
                event: "timeout".to_string(),
                word: None,
                prefix: None,
                player_id: Some(p_id),
                player_name: Some(p_name),
                points: None,
                base_points: None,
                length_bonus: None,
                speed_bonus_value: None,
                speed_bonus: None,
                streak: None,
                streak_bonus: None,
                streak_label: None,
                streak_milestone: None,
                lives_left: Some(lives_left),
                eliminated: Some(eliminated),
                message: msg,
            },
        );

        let alive_count = ms.players.iter().filter(|pl| pl.alive).count();
        if alive_count <= 1 {
            self.finish_match(false);
            return true;
        }

        if ms.consecutive_timeouts >= 2 {
            let starter_prefix_len = if self.config.prefix_mode == "2" { 2 } else { 1 };
            let dict = dictionary();
            let new_starter = dict.pick_starter(&ms.used_words, starter_prefix_len).to_string();
            ms.used_words.insert(new_starter.clone());
            let new_prefix = resolve_next_prefix(&new_starter, &self.config.prefix_mode, dict, &ms.used_words);
            ms.current_word = new_starter.clone();
            ms.required_prefix = new_prefix.clone();
            ms.consecutive_timeouts = 0;
            Self::push_event(
                ms,
                SambungKataEvent {
                    event: "stale_reset".to_string(),
                    word: Some(new_starter.clone()),
                    prefix: Some(new_prefix),
                    player_id: None,
                    player_name: None,
                    points: None,
                    base_points: None,
                    length_bonus: None,
                    speed_bonus_value: None,
                    speed_bonus: None,
                    streak: None,
                    streak_bonus: None,
                    streak_label: None,
                    streak_milestone: None,
                    lives_left: None,
                    eliminated: None,
                    message: format!(
                        "Dua kali habis waktu — kata diganti ke \"{}\"",
                        new_starter.to_uppercase()
                    ),
                },
            );
        }

        ms.current_turn = Self::find_next_alive_index(&ms.players, ms.current_turn);
        ms.round_number += 1;
        ms.turn_duration_ms = Self::compute_turn_duration_ms(&self.config, ms.successful_turns);
        ms.turn_started_instant = Instant::now();
        ms.turn_started_epoch_ms = now_epoch_ms();
        self.schedule_turn_deadlines();
        true
    }

    fn choose_bot_word(&self) -> Option<String> {
        let ms = self.match_state.as_ref()?;
        if ms.phase != "playing" {
            return None;
        }
        let min_len = (ms.required_prefix.len() + 1).max(3);
        let dict = dictionary();
        let candidates = dict.get_candidates(&ms.required_prefix, &ms.used_words, min_len);
        if candidates.is_empty() {
            return None;
        }
        let mut rng = rand::rng();
        let round_fatigue = ((ms.round_number / 10) as f64 * 0.015).min(0.12);
        let is_blitz = ms.turn_duration_ms <= 8000;
        let blank_chance: f64 = match self.config.bot_difficulty.as_str() {
            "santai" => ((if is_blitz { 0.24 } else { 0.18 }) + round_fatigue).min(0.32),
            "normal" => ((if is_blitz { 0.14 } else { 0.10 }) + round_fatigue * 0.7).min(0.22),
            "cerdas" => if is_blitz { 0.08 } else { 0.05 },
            "master" => if ms.round_number >= 12 { 0.03 } else { 0.015 },
            _ => 0.10,
        };
        if blank_chance > 0.0 && rng.random::<f64>() < blank_chance {
            return None;
        }

        match self.config.bot_difficulty.as_str() {
            "santai" => {
                let short: Vec<&str> = candidates.iter().copied().filter(|w| w.len() <= 6).collect();
                let pool = if short.is_empty() { &candidates } else { &short };
                Some(pool[rng.random_range(0..pool.len())].to_string())
            }
            "normal" => {
                let med: Vec<&str> = candidates
                    .iter()
                    .copied()
                    .filter(|w| (4..=8).contains(&w.len()))
                    .collect();
                let pool = if med.is_empty() { &candidates } else { &med };
                Some(pool[rng.random_range(0..pool.len())].to_string())
            }
            _ => {
                let sample_step = (candidates.len() / 60).max(1);
                let mut scored: Vec<(&str, i32)> = candidates
                    .iter()
                    .step_by(sample_step)
                    .map(|&w| {
                        let tail = resolve_next_prefix(w, &self.config.prefix_mode, dict, &ms.used_words);
                        let tail_min_len = (tail.len() + 1).max(3);
                        let cont = dict.get_candidates(&tail, &ms.used_words, tail_min_len).len() as i32;
                        let tactic = if cont == 0 { -50 } else { (40 - cont).max(0) };
                        let len_score = (w.len() as i32 * 2).min(20);
                        (w, tactic + len_score)
                    })
                    .collect();
                scored.sort_by(|a, b| b.1.cmp(&a.1));
                let top_n = scored.len().min(5);
                Some(scored[rng.random_range(0..top_n)].0.to_string())
            }
        }
    }
}

impl GameEngine for SambungKataEngine {
    fn game_id(&self) -> GameId {
        GameId::SambungKata
    }

    fn status_str(&self) -> String {
        self.room_status.clone()
    }

    fn summary_status(&self) -> &'static str {
        match self.room_status.as_str() {
            "lobby" => "lobby",
            "finished" => "finished",
            _ => "playing",
        }
    }

    fn is_lobby(&self) -> bool {
        self.room_status == "lobby"
    }

    fn summary_extra(&self) -> Value {
        json!({
            "prefixMode": self.config.prefix_mode,
            "turnTimerSeconds": self.config.turn_timer_seconds,
            "initialLives": self.config.initial_lives,
        })
    }

    fn on_player_joined(&mut self, _player: &RoomPlayerMeta) {}
    fn on_player_renamed(&mut self, _player_id: &str, _new_name: &str) {}
    fn on_player_left_lobby(&mut self, _player_id: &str) {}

    fn on_player_surrender(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if let Some(p) = players.iter_mut().find(|p| p.id == player_id) {
            p.surrendered = true;
        }
        let Some(ms) = self.match_state.as_mut() else {
            return EngineStepResult::unchanged();
        };
        if ms.phase != "playing" {
            return EngineStepResult::unchanged();
        }
        let Some(idx) = ms.players.iter().position(|p| p.id == player_id) else {
            return EngineStepResult::unchanged();
        };
        if !ms.players[idx].alive {
            return EngineStepResult::unchanged();
        }

        let was_turn = idx == ms.current_turn;
        let p_name = ms.players[idx].name.clone();
        ms.players[idx].surrendered = true;
        ms.players[idx].lives = 0;
        ms.players[idx].alive = false;
        ms.players[idx].streak = 0;
        ms.players[idx].current_streak = 0;
        ms.players[idx].streak_label = "Normal".to_string();
        ms.eliminated_order.push(player_id.to_string());

        Self::push_event(
            ms,
            SambungKataEvent {
                event: "surrender".to_string(),
                word: None,
                prefix: None,
                player_id: Some(player_id.to_string()),
                player_name: Some(p_name.clone()),
                points: None,
                base_points: None,
                length_bonus: None,
                speed_bonus_value: None,
                speed_bonus: None,
                streak: None,
                streak_bonus: None,
                streak_label: None,
                streak_milestone: None,
                lives_left: Some(0),
                eliminated: Some(true),
                message: format!("{p_name} menyerah."),
            },
        );

        let alive_count = ms.players.iter().filter(|p| p.alive).count();
        if alive_count <= 1 {
            self.finish_match(true);
            return EngineStepResult::changed();
        }

        if was_turn {
            ms.current_turn = Self::find_next_alive_index(&ms.players, ms.current_turn);
            ms.round_number += 1;
            ms.turn_duration_ms = Self::compute_turn_duration_ms(&self.config, ms.successful_turns);
            ms.turn_started_instant = Instant::now();
            ms.turn_started_epoch_ms = now_epoch_ms();
            self.schedule_turn_deadlines();
        }
        EngineStepResult::changed()
    }

    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>) {
        self.room_status = "lobby".to_string();
        self.match_state = None;
        self.turn_deadline = None;
        self.bot_deadline = None;
        self.clocks_paused = false;
        self.pause_started_at = None;
        for p in players.iter_mut() {
            p.surrendered = false;
            p.ready = false;
        }
    }

    fn update_config(&mut self, raw: &Value, max_players: usize) -> Result<(), GameError> {
        self.max_players = max_players.clamp(2, 6);
        let cfg = raw.get("config").unwrap_or(raw);
        if cfg.is_null() {
            return Ok(());
        }
        if !cfg.is_object() {
            return Err(GameError::new(
                "INVALID_CONFIG",
                "Konfigurasi Sambung Kata harus berupa objek.",
                400,
            ));
        }

        if let Some(v) = cfg.get("prefixMode") {
            let mode = v
                .as_str()
                .map(|s| s.trim().to_ascii_lowercase())
                .or_else(|| v.as_u64().map(|n| n.to_string()))
                .unwrap_or_default();
            if !matches!(mode.as_str(), "smart" | "1" | "2") {
                return Err(GameError::new(
                    "INVALID_PREFIX_MODE",
                    "Mode awalan harus smart (otomatis 1-2), 1, atau 2 huruf terakhir.",
                    400,
                ));
            }
            self.config.prefix_mode = mode;
        }
        if let Some(v) = cfg.get("turnTimerSeconds").and_then(Value::as_u64) {
            if !matches!(v, 10 | 15 | 25) {
                return Err(GameError::new(
                    "INVALID_TIMER",
                    "Durasi giliran harus 10, 15, atau 25 detik.",
                    400,
                ));
            }
            self.config.turn_timer_seconds = v;
        }
        if let Some(v) = cfg.get("initialLives").and_then(Value::as_u64) {
            if !matches!(v, 2 | 3 | 5) {
                return Err(GameError::new(
                    "INVALID_LIVES",
                    "Nyawa awal harus 2, 3, atau 5.",
                    400,
                ));
            }
            self.config.initial_lives = v as u32;
        }
        if let Some(v) = cfg.get("accelerateTimer").and_then(Value::as_bool) {
            self.config.accelerate_timer = v;
        }
        if let Some(v) = cfg.get("gameMode").and_then(Value::as_str) {
            let gm = v.trim().to_ascii_lowercase();
            if matches!(gm.as_str(), "bebas" | "klasik" | "santai" | "kategori" | "custom") {
                self.config.game_mode = gm;
            }
        }
        if let Some(v) = cfg.get("streakEnabled").and_then(Value::as_bool) {
            self.config.streak_enabled = v;
        }
        if let Some(v) = cfg.get("botDifficulty").and_then(Value::as_str) {
            let diff = v.trim().to_ascii_lowercase();
            if !matches!(diff.as_str(), "santai" | "normal" | "cerdas" | "master") {
                return Err(GameError::new(
                    "INVALID_BOT_DIFFICULTY",
                    "Kesulitan bot harus santai, normal, cerdas, atau master.",
                    400,
                ));
            }
            self.config.bot_difficulty = diff;
        }
        if let Some(v) = cfg.get("fillWithBots").and_then(Value::as_bool) {
            self.config.fill_with_bots = v;
        }

        Ok(())
    }

    fn set_ready(&mut self, _player_id: &str, _ready: Option<bool>) -> Result<bool, GameError> {
        Ok(true)
    }

    fn start_game(&mut self, players: &mut Vec<RoomPlayerMeta>, config: &Value) -> Result<EngineStepResult, GameError> {
        if !matches!(self.room_status.as_str(), "lobby" | "finished") {
            return Err(GameError::new(
                "INVALID_PHASE",
                "Pertandingan sudah berlangsung.",
                409,
            ));
        }
        if self.room_status == "lobby" {
            self.update_config(config, self.max_players)?;
        }
        let humans = players.iter().filter(|p| !p.is_bot && p.connected).count();
        if !self.config.fill_with_bots && humans < 2 {
            return Err(GameError::new(
                "CONFIG_INVALID",
                "Minimal 2 pemain terhubung atau aktifkan Bot Pengisi.",
                400,
            ));
        }
        for p in players.iter_mut() {
            p.surrendered = false;
        }
        self.spawn_match(players);
        Ok(EngineStepResult::changed())
    }

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        players: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError> {
        match msg {
            ClientMessage::SambungKataSubmitWord { word } => {
                self.apply_submit_word(player_id, word)?;
                Ok(EngineStepResult::changed())
            }
            ClientMessage::SambungKataRematch => {
                if self.room_status != "finished" {
                    return Err(GameError::new(
                        "INVALID_PHASE",
                        "Rematch hanya tersedia setelah pertandingan selesai.",
                        409,
                    ));
                }
                for p in players.iter_mut() {
                    p.surrendered = false;
                }
                self.spawn_match(players);
                Ok(EngineStepResult::changed())
            }
            _ => Err(GameError::new(
                "INVALID_ACTION",
                "Aksi tidak valid untuk Sambung Kata.",
                400,
            )),
        }
    }

    fn on_timer(&mut self, _players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        if self.clocks_paused {
            return EngineStepResult::unchanged();
        }
        let now = Instant::now();

        if let Some(bot_dl) = self.bot_deadline {
            if now >= bot_dl {
                self.bot_deadline = None;
                let bot_id = self
                    .match_state
                    .as_ref()
                    .and_then(|ms| ms.players.get(ms.current_turn))
                    .filter(|p| p.is_bot && p.alive)
                    .map(|p| p.id.clone());
                if let Some(bid) = bot_id {
                    if let Some(word) = self.choose_bot_word() {
                        if self.apply_submit_word(&bid, &word).is_ok() {
                            return EngineStepResult::changed();
                        }
                    }
                }
                // Jika bot gagal memilih kata, biarkan turn_deadline berjalan alami.
                if self.turn_deadline.is_none_or(|dl| now < dl) {
                    return EngineStepResult::unchanged();
                }
            }
        }

        if let Some(turn_dl) = self.turn_deadline {
            if now >= turn_dl {
                return if self.apply_timeout() {
                    EngineStepResult::changed()
                } else {
                    EngineStepResult::unchanged()
                };
            }
        }

        EngineStepResult::unchanged()
    }

    fn next_deadline(&self) -> Option<Instant> {
        if self.clocks_paused {
            return None;
        }
        match (self.turn_deadline, self.bot_deadline) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }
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
                if let Some(dl) = self.turn_deadline.as_mut() {
                    *dl += delta;
                }
                if let Some(dl) = self.bot_deadline.as_mut() {
                    *dl += delta;
                }
                if let Some(ms) = self.match_state.as_mut() {
                    ms.turn_started_instant += delta;
                    ms.turn_started_epoch_ms += delta.as_millis() as u64;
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
        self.room_status = "lobby".to_string();
        self.config.fill_with_bots = false;
        self.update_config(config, players.len().clamp(2, 6))?;
        for p in players.iter_mut() {
            p.surrendered = false;
            p.ready = true;
        }
        self.spawn_match(players);
        if self.clocks_paused {
            self.pause_started_at = Some(Instant::now());
        }
        Ok(EngineStepResult::changed())
    }

    fn game_outcome(&self, _players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        let ms = self.match_state.as_ref()?;
        if ms.phase != "finished" {
            return None;
        }
        let reason = if ms.winner_id.is_none() {
            "TANPA_PEMENANG"
        } else if ms.ended_by_surrender {
            "LAWAN_MENYERAH"
        } else {
            "MENANG_BIASA"
        }
        .to_string();

        Some(GameOutcome {
            is_draw: ms.winner_id.is_none(),
            winner_id: ms.winner_id.clone(),
            placements: ms.placements.clone(),
            reason,
        })
    }

    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players: &[RoomPlayerMeta]) -> Value {
        let viewer_index = viewer_id
            .and_then(|vid| players.iter().position(|p| p.id == vid))
            .map(|i| i as isize)
            .unwrap_or(-1);

        let serialized_players: Vec<Value> = players
            .iter()
            .enumerate()
            .map(|(idx, p)| {
                json!({
                    "id": p.id,
                    "name": p.name,
                    "seatIndex": idx,
                    "isBot": p.is_bot,
                    "ready": p.ready,
                    "connected": p.connected,
                    "color": PLAYER_COLORS[idx % PLAYER_COLORS.len()],
                })
            })
            .collect();

        let cfg_json = json!({
            "prefixMode": self.config.prefix_mode,
            "gameMode": self.config.game_mode,
            "streakEnabled": self.config.streak_enabled,
            "turnTimerSeconds": self.config.turn_timer_seconds,
            "initialLives": self.config.initial_lives,
            "accelerateTimer": self.config.accelerate_timer,
            "botDifficulty": self.config.bot_difficulty,
            "fillWithBots": self.config.fill_with_bots,
        });

        let ref_now = self.pause_started_at.unwrap_or_else(Instant::now);
        let game_val = if let Some(ms) = &self.match_state {
            let match_viewer_idx = viewer_id
                .and_then(|vid| ms.players.iter().position(|p| p.id == vid))
                .map(|i| i as isize)
                .unwrap_or(-1);
            let turn_remaining_ms = if ms.phase == "playing" {
                self.turn_deadline
                    .map(|dl| dl.saturating_duration_since(ref_now).as_millis() as u64)
                    .unwrap_or(0)
            } else {
                0
            };
            let min_word_len = (ms.required_prefix.len() + 1).max(3);
            let current_turn_player_id = if ms.phase == "playing" {
                ms.players.get(ms.current_turn).map(|p| p.id.clone())
            } else {
                None
            };

            json!({
                "gameId": GameId::SambungKata.as_str(),
                "gameName": GameId::SambungKata.display_name(),
                "mode": "online",
                "config": cfg_json,
                "phase": ms.phase,
                "players": ms.players,
                "currentWord": ms.current_word,
                "requiredPrefix": ms.required_prefix,
                "currentTurn": ms.current_turn,
                "currentTurnPlayerId": current_turn_player_id,
                "successfulTurns": ms.successful_turns,
                "roundNumber": ms.round_number,
                "turnDurationMs": ms.turn_duration_ms,
                "turnRemainingMs": turn_remaining_ms,
                "minWordLength": min_word_len,
                "usedWordsCount": ms.used_words.len(),
                "history": ms.history,
                "lastEvent": ms.last_event,
                "winner": ms.winner,
                "winnerId": ms.winner_id,
                "winners": ms.winners,
                "placements": ms.placements,
                "endedBySurrender": ms.ended_by_surrender,
                "yourIndex": match_viewer_idx,
            })
        } else {
            Value::Null
        };

        json!({
            "gameId": GameId::SambungKata.as_str(),
            "gameName": GameId::SambungKata.display_name(),
            "status": self.room_status,
            "maxPlayers": self.max_players,
            "viewerIndex": viewer_index,
            "yourIndex": viewer_index,
            "players": serialized_players,
            "config": cfg_json,
            "game": game_val,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_players(n: usize) -> Vec<RoomPlayerMeta> {
        (1..=n)
            .map(|i| RoomPlayerMeta {
                id: format!("p{i}"),
                name: format!("Pemain {i}"),
                is_bot: false,
                connected: true,
                ready: true,
                surrendered: false,
            })
            .collect()
    }

    #[test]
    fn dictionary_loads_and_has_starters() {
        let d = dictionary();
        assert_eq!(d.words.len(), 18_279);
        assert!(d.starter_words.len() >= 100);
        for s in &d.starter_words {
            let tail1 = &s[s.len() - 1..];
            let tail2 = &s[s.len() - 2..];
            assert!(d.has_continuation(tail1, &HashSet::new(), 3));
            assert!(d.has_continuation(tail2, &HashSet::new(), 3));
        }
    }

    #[test]
    fn validates_prefix_duplicates_and_preserves_life_on_invalid_input() {
        let mut players = test_players(2);
        let mut engine = SambungKataEngine::new(2, &json!({ "prefixMode": "1", "initialLives": 3 })).unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();

        let prefix = engine.match_state.as_ref().unwrap().required_prefix.clone();
        let starter = engine.match_state.as_ref().unwrap().current_word.clone();

        // Wrong prefix fails without deducting life
        let wrong_prefix_char = if prefix.starts_with('a') { "b" } else { "a" };
        let err = match engine.handle_action(
            "p1",
            &ClientMessage::SambungKataSubmitWord {
                word: format!("{wrong_prefix_char}aaa"),
            },
            &mut players,
        ) {
            Err(e) => e,
            Ok(_) => panic!("expected wrong prefix error"),
        };
        assert_eq!(err.code, "WRONG_PREFIX");
        assert_eq!(engine.match_state.as_ref().unwrap().players[0].lives, 3);
        assert_eq!(engine.match_state.as_ref().unwrap().current_turn, 0);

        // Duplicate word fails
        if starter.starts_with(&prefix) {
            let err_dup = match engine.handle_action(
                "p1",
                &ClientMessage::SambungKataSubmitWord { word: starter.clone() },
                &mut players,
            ) {
                Err(e) => e,
                Ok(_) => panic!("expected duplicate word error"),
            };
            assert_eq!(err_dup.code, "WORD_ALREADY_USED");
        }

        // Valid candidate advances turn and scores
        let candidate = {
            let ms = engine.match_state.as_ref().unwrap();
            dictionary()
                .get_candidates(&ms.required_prefix, &ms.used_words, 3)
                .into_iter()
                .next()
                .unwrap()
                .to_string()
        };
        engine
            .handle_action(
                "p1",
                &ClientMessage::SambungKataSubmitWord { word: candidate },
                &mut players,
            )
            .unwrap();
        let ms = engine.match_state.as_ref().unwrap();
        assert_eq!(ms.current_turn, 1);
        assert!(ms.players[0].score >= 10);
    }

    #[test]
    fn timeout_eliminates_and_finishes_game() {
        let mut players = test_players(2);
        let mut engine = SambungKataEngine::new(2, &json!({ "initialLives": 2 })).unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();

        assert!(engine.apply_timeout());
        assert_eq!(engine.match_state.as_ref().unwrap().players[0].lives, 1);
        assert_eq!(engine.match_state.as_ref().unwrap().current_turn, 1);

        assert!(engine.apply_timeout());
        assert_eq!(engine.match_state.as_ref().unwrap().players[1].lives, 1);
        assert_eq!(engine.match_state.as_ref().unwrap().current_turn, 0);

        // Second timeout for p1 eliminates p1 and declares p2 winner
        assert!(engine.apply_timeout());
        let ms = engine.match_state.as_ref().unwrap();
        assert_eq!(ms.phase, "finished");
        assert_eq!(ms.winner_id.as_deref(), Some("p2"));
        assert!(!ms.players[0].alive);
        let outcome = engine.game_outcome(&players).unwrap();
        assert_eq!(outcome.winner_id.as_deref(), Some("p2"));
        assert_eq!(outcome.reason, "MENANG_BIASA");
    }

    #[test]
    fn surrender_and_pause_resume_clocks_work() {
        let mut players = test_players(2);
        let mut engine = SambungKataEngine::new(2, &json!({})).unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();

        engine.set_clocks_paused(true);
        assert!(engine.next_deadline().is_none());
        engine.set_clocks_paused(false);
        assert!(engine.next_deadline().is_some());

        let step = engine.on_player_surrender("p1", &mut players);
        assert!(step.state_changed);
        let outcome = engine.game_outcome(&players).unwrap();
        assert_eq!(outcome.winner_id.as_deref(), Some("p2"));
        assert_eq!(outcome.reason, "LAWAN_MENYERAH");
    }

    #[test]
    fn smart_prefix_mode_uses_two_letters_when_common_and_falls_back_to_one() {
        let dict = dictionary();
        let used = HashSet::new();
        assert_eq!(resolve_next_prefix("toge", "smart", dict, &used), "ge");
        assert_eq!(resolve_next_prefix("kelasi", "smart", dict, &used), "si");
        assert_eq!(resolve_next_prefix("rumah", "smart", dict, &used), "h");
        assert_eq!(resolve_next_prefix("nyanyi", "smart", dict, &used), "i");
    }
}

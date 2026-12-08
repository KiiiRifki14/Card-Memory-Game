use std::collections::HashSet;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rand::Rng;
use serde::Serialize;
use serde_json::{json, Value};

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

const PLAYER_COLORS: [&str; 4] = ["RED", "GREEN", "YELLOW", "BLUE"];
const SAFE_GLOBAL_INDICES: [usize; 8] = [0, 8, 13, 21, 26, 34, 39, 47];

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn start_offset_of(color: &str) -> usize {
    match color {
        "RED" => 0,
        "GREEN" => 13,
        "YELLOW" => 26,
        "BLUE" => 39,
        _ => 0,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LudoToken {
    id: String,
    color: String,
    step_progress: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LudoPlayer {
    id: String,
    name: String,
    color: String,
    is_bot: bool,
    start_offset: usize,
    tokens: Vec<LudoToken>,
    captures: u32,
    is_finished: bool,
    forfeited: bool,
    forfeited_at: Option<u64>,
    rank: Option<usize>,
    ranking_status: String,
    rolls: u32,
    sixes_rolled: u32,
}

#[derive(Debug, Clone)]
struct LudoConfig {
    quick_mode: bool,
    tokens_per_player: usize,
    triple_six_penalty: bool,
    safe_same_color_stack: bool,
    wajib_makan: bool,
    turn_timer_seconds: u64,
    end_on_first_winner: bool,
    fill_with_bots: bool,
    bot_difficulty: String,
    diagonal_pair: String,
}

impl Default for LudoConfig {
    fn default() -> Self {
        Self {
            quick_mode: false,
            tokens_per_player: 4,
            triple_six_penalty: true,
            safe_same_color_stack: true,
            wajib_makan: false,
            turn_timer_seconds: 15,
            end_on_first_winner: false,
            fill_with_bots: false,
            bot_difficulty: "MEDIUM".to_string(),
            diagonal_pair: "RED_YELLOW".to_string(),
        }
    }
}

struct LudoMatch {
    match_id: String,
    revision: u64,
    created_at: u64,
    started_at: u64,
    ended_at: Option<u64>,
    phase: String,
    result_reason: Option<String>,
    winner_id: Option<String>,
    players: Vec<LudoPlayer>,
    current_player_index: usize,
    dice_value: Option<u8>,
    consecutive_sixes: u8,
    valid_token_ids: Vec<String>,
    rankings: Vec<String>,
    last_resolution: Value,
    activity_log: Vec<String>,
}

pub struct LudoEngine {
    room_status: String,
    max_players: usize,
    config: LudoConfig,
    match_state: Option<LudoMatch>,
    deadline: Option<Instant>,
    seen_actions: HashSet<String>,
    tournament_mode: bool,
    clocks_paused: bool,
    pause_started_at: Option<Instant>,
}

impl LudoEngine {
    pub fn new(max_players: usize, config: &Value) -> Result<Self, GameError> {
        let mut engine = Self {
            room_status: "lobby".to_string(),
            max_players: max_players.clamp(2, 4),
            config: LudoConfig::default(),
            match_state: None,
            deadline: None,
            seen_actions: HashSet::new(),
            tournament_mode: false,
            clocks_paused: false,
            pause_started_at: None,
        };
        engine.update_config(config, max_players)?;
        Ok(engine)
    }

    fn global_idx(player: &LudoPlayer, progress: i32) -> Option<usize> {
        if (0..=50).contains(&progress) {
            Some((player.start_offset + progress as usize) % 52)
        } else {
            None
        }
    }

    fn target_progress_with(wajib_makan: bool, player: &LudoPlayer, token: &LudoToken, dice: u8) -> Option<i32> {
        if token.step_progress == 56 {
            return None;
        }
        if token.step_progress == -1 {
            return if dice == 6 { Some(0) } else { None };
        }
        let raw = token.step_progress + dice as i32;
        if wajib_makan && player.captures == 0 && token.step_progress <= 50 {
            return Some(if raw <= 50 { raw } else { raw % 51 });
        }
        if raw <= 56 {
            Some(raw)
        } else {
            None
        }
    }

    fn target_progress(&self, player: &LudoPlayer, token: &LudoToken, dice: u8) -> Option<i32> {
        Self::target_progress_with(self.config.wajib_makan, player, token, dice)
    }

    fn valid_tokens_for(&self, ms: &LudoMatch, dice: u8) -> Vec<String> {
        let Some(p) = ms.players.get(ms.current_player_index) else {
            return Vec::new();
        };
        if p.is_finished || p.forfeited {
            return Vec::new();
        }
        p.tokens
            .iter()
            .filter(|t| self.target_progress(p, t, dice).is_some())
            .map(|t| t.id.clone())
            .collect()
    }

    fn build_step_path(&self, player: &LudoPlayer, token: &LudoToken, dice: u8) -> Vec<i32> {
        if token.step_progress == -1 {
            return if dice == 6 { vec![0] } else { Vec::new() };
        }
        let mut path = Vec::with_capacity(dice as usize);
        let mut cur = token.step_progress;
        for _ in 0..dice {
            if self.config.wajib_makan && player.captures == 0 && cur <= 50 {
                cur = if cur + 1 > 50 { (cur + 1) % 51 } else { cur + 1 };
            } else {
                cur += 1;
            }
            path.push(cur);
        }
        path
    }

    fn find_next_active(players: &[LudoPlayer], from: usize) -> Option<usize> {
        let len = players.len();
        for step in 1..=len {
            let idx = (from + step) % len;
            if let Some(p) = players.get(idx) {
                if !p.is_finished && !p.forfeited {
                    return Some(idx);
                }
            }
        }
        None
    }

    fn finalize_rankings(&self, ms: &mut LudoMatch) {
        let mut order = ms.rankings.clone();
        if !self.config.end_on_first_winner {
            for p in &ms.players {
                if !p.is_finished && !p.forfeited && !order.contains(&p.id) {
                    order.push(p.id.clone());
                }
            }
        }
        let mut forfeited: Vec<&LudoPlayer> = ms.players.iter().filter(|p| p.forfeited).collect();
        forfeited.sort_by(|a, b| a.forfeited_at.cmp(&b.forfeited_at).then(a.id.cmp(&b.id)));
        for p in forfeited {
            if !order.contains(&p.id) {
                order.push(p.id.clone());
            }
        }

        for p in &mut ms.players {
            if self.config.end_on_first_winner && !p.is_finished && !p.forfeited {
                p.rank = None;
                p.ranking_status = "UNRANKED".to_string();
            } else if let Some(idx) = order.iter().position(|id| id == &p.id) {
                p.rank = Some(idx + 1);
                p.ranking_status = if p.forfeited {
                    "FORFEIT".to_string()
                } else {
                    "RANKED".to_string()
                };
            }
        }
        ms.rankings = order;
        ms.winner_id = ms.rankings.first().cloned();
    }

    fn schedule_timer(&mut self) {
        self.deadline = None;
        let Some(ms) = &self.match_state else { return };
        if ms.phase == "GAME_OVER" {
            return;
        }
        let Some(cur) = ms.players.get(ms.current_player_index) else {
            return;
        };
        if cur.is_bot {
            self.deadline = Some(Instant::now() + Duration::from_millis(650));
        } else if self.config.turn_timer_seconds > 0 {
            self.deadline = Some(Instant::now() + Duration::from_secs(self.config.turn_timer_seconds));
        }
    }

    fn push_log(ms: &mut LudoMatch, msg: String) {
        ms.activity_log.insert(0, msg);
        if ms.activity_log.len() > 16 {
            ms.activity_log.truncate(16);
        }
    }

    fn do_roll(&mut self, player_id: &str) -> Result<(), GameError> {
        let ms = self
            .match_state
            .as_mut()
            .ok_or_else(|| GameError::new("INVALID_PHASE", "Pertandingan belum dimulai.", 409))?;
        if ms.phase != "WAITING_FOR_ROLL" {
            return Err(GameError::new("INVALID_PHASE", "Belum waktunya melempar dadu.", 409));
        }
        let idx = ms.current_player_index;
        if ms.players.get(idx).is_none_or(|p| p.id != player_id) {
            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 403));
        }

        let rolled = rand::rng().random_range(1u8..=6u8);
        ms.players[idx].rolls += 1;
        if rolled == 6 {
            ms.players[idx].sixes_rolled += 1;
            ms.consecutive_sixes += 1;
        } else {
            ms.consecutive_sixes = 0;
        }
        ms.dice_value = Some(rolled);

        let pname = ms.players[idx].name.clone();
        if self.config.triple_six_penalty && ms.consecutive_sixes == 3 {
            ms.consecutive_sixes = 0;
            ms.valid_token_ids.clear();
            ms.last_resolution = json!({
                "type": "TRIPLE_SIX_FORFEIT",
                "playerId": player_id,
                "diceValue": 6,
                "stepPath": [],
                "capturedTokens": []
            });
            Self::push_log(ms, format!("{pname} dapat 6 tiga kali beruntun! Giliran hangus."));
            if let Some(next_idx) = Self::find_next_active(&ms.players, idx) {
                ms.current_player_index = next_idx;
                ms.phase = "WAITING_FOR_ROLL".to_string();
            } else {
                ms.phase = "GAME_OVER".to_string();
                ms.result_reason = Some("NO_ACTIVE_PLAYER".to_string());
                ms.ended_at = Some(now_epoch_ms());
                self.room_status = "finished".to_string();
            }
            ms.revision += 1;
            return Ok(());
        }

        let wajib_makan = self.config.wajib_makan;
        let valid: Vec<String> = {
            let p = &ms.players[idx];
            if p.is_finished || p.forfeited {
                Vec::new()
            } else {
                p.tokens
                    .iter()
                    .filter(|t| Self::target_progress_with(wajib_makan, p, t, rolled).is_some())
                    .map(|t| t.id.clone())
                    .collect()
            }
        };
        ms.valid_token_ids = valid.clone();

        if valid.is_empty() {
            ms.consecutive_sixes = 0;
            ms.last_resolution = json!({
                "type": "NO_VALID_MOVE",
                "playerId": player_id,
                "diceValue": rolled,
                "stepPath": [],
                "capturedTokens": []
            });
            Self::push_log(ms, format!("{pname} melempar {rolled}, tidak ada pion valid."));
            if let Some(next_idx) = Self::find_next_active(&ms.players, idx) {
                ms.current_player_index = next_idx;
                ms.phase = "WAITING_FOR_ROLL".to_string();
            } else {
                ms.phase = "GAME_OVER".to_string();
                ms.result_reason = Some("NO_ACTIVE_PLAYER".to_string());
                ms.ended_at = Some(now_epoch_ms());
                self.room_status = "finished".to_string();
            }
        } else {
            ms.phase = "SELECTING_TOKEN".to_string();
            ms.last_resolution = json!({
                "type": "DICE_ROLLED",
                "playerId": player_id,
                "diceValue": rolled,
                "validTokenIds": valid,
            });
        }
        ms.revision += 1;
        Ok(())
    }

    fn do_move(&mut self, player_id: &str, token_id: &str) -> Result<(), GameError> {
        let valid_move = {
            let ms = self
                .match_state
                .as_ref()
                .ok_or_else(|| GameError::new("INVALID_PHASE", "Pertandingan belum dimulai.", 409))?;
            if ms.phase != "SELECTING_TOKEN" {
                return Err(GameError::new("INVALID_PHASE", "Lempar dadu dulu.", 409));
            }
            let cur = ms
                .players
                .get(ms.current_player_index)
                .ok_or_else(|| GameError::new("INVALID_PHASE", "Pemain aktif tidak ditemukan.", 409))?;
            if cur.id != player_id {
                return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 403));
            }
            if !ms.valid_token_ids.iter().any(|id| id == token_id) {
                return Err(GameError::new("INVALID_ACTION", "Pion tidak valid.", 400));
            }
            let dice = ms.dice_value.unwrap_or(1);
            let tok = cur
                .tokens
                .iter()
                .find(|t| t.id == token_id)
                .ok_or_else(|| GameError::new("INVALID_ACTION", "Pion tidak ditemukan.", 400))?;
            let target = self
                .target_progress(cur, tok, dice)
                .ok_or_else(|| GameError::new("INVALID_ACTION", "Langkah melebihi batas.", 400))?;
            let path = self.build_step_path(cur, tok, dice);
            (dice, tok.step_progress, target, path)
        };

        let (dice, from_prog, target_prog, step_path) = valid_move;
        let ms = self.match_state.as_mut().unwrap();
        let idx = ms.current_player_index;
        let mover_color = ms.players[idx].color.clone();
        let mover_name = ms.players[idx].name.clone();
        let mover_start = ms.players[idx].start_offset;

        if let Some(tok) = ms.players[idx].tokens.iter_mut().find(|t| t.id == token_id) {
            tok.step_progress = target_prog;
        }
        let reached_finish = target_prog == 56;

        // Capture check
        let mut captured_list = Vec::new();
        if (0..=50).contains(&target_prog) {
            let g_idx = (mover_start + target_prog as usize) % 52;
            if !SAFE_GLOBAL_INDICES.contains(&g_idx) {
                for (oi, other) in ms.players.iter_mut().enumerate() {
                    if oi == idx || other.forfeited {
                        continue;
                    }
                    let matching_indices: Vec<usize> = other
                        .tokens
                        .iter()
                        .enumerate()
                        .filter_map(|(ti, t)| {
                            if (0..=50).contains(&t.step_progress)
                                && (other.start_offset + t.step_progress as usize) % 52 == g_idx
                            {
                                Some(ti)
                            } else {
                                None
                            }
                        })
                        .collect();
                    if matching_indices.is_empty()
                        || (self.config.safe_same_color_stack && matching_indices.len() >= 2)
                    {
                        continue;
                    }
                    for ti in matching_indices {
                        other.tokens[ti].step_progress = -1;
                        captured_list.push(json!({
                            "playerId": other.id,
                            "color": other.color,
                            "tokenId": other.tokens[ti].id,
                        }));
                    }
                }
                ms.players[idx].captures += captured_list.len() as u32;
            }
        }
        let did_capture = !captured_list.is_empty();

        if from_prog == -1 {
            Self::push_log(ms, format!("{mover_name} mengeluarkan pion dari kandang!"));
        } else if reached_finish {
            Self::push_log(ms, format!("{mover_name} memasukkan 1 pion ke Finish!"));
        } else if did_capture {
            Self::push_log(ms, format!("{mover_name} memakan {} pion lawan!", captured_list.len()));
        } else {
            Self::push_log(ms, format!("{mover_name} memajukan pion {dice} langkah."));
        }

        if ms.players[idx].tokens.iter().all(|t| t.step_progress == 56) {
            ms.players[idx].is_finished = true;
            if !ms.rankings.contains(&ms.players[idx].id) {
                ms.rankings.push(ms.players[idx].id.clone());
            }
            Self::push_log(ms, format!("{mover_name} finis peringkat #{}!", ms.rankings.len()));
        }

        let active_left = ms
            .players
            .iter()
            .filter(|p| !p.is_finished && !p.forfeited)
            .count();
        let game_ended = (ms.players.len() == 2 && ms.players[idx].is_finished)
            || (self.config.end_on_first_winner && ms.players[idx].is_finished)
            || active_left <= 1;

        let earned_extra = !ms.players[idx].is_finished && (dice == 6 || did_capture || reached_finish);
        ms.last_resolution = json!({
            "type": "TOKEN_MOVED",
            "playerId": player_id,
            "color": mover_color,
            "tokenId": token_id,
            "diceValue": dice,
            "fromProgress": from_prog,
            "toProgress": target_prog,
            "stepPath": step_path,
            "reachedFinish": reached_finish,
            "capturedTokens": captured_list,
            "didCapture": did_capture,
            "earnedExtraTurn": earned_extra && !game_ended,
        });

        if game_ended {
            ms.phase = "GAME_OVER".to_string();
            ms.result_reason = Some("FINISHED".to_string());
            ms.ended_at = Some(now_epoch_ms());
            ms.valid_token_ids.clear();
            ms.consecutive_sixes = 0;
            self.room_status = "finished".to_string();
            let mut snapshot_ms = std::mem::replace(
                ms,
                LudoMatch {
                    match_id: String::new(),
                    revision: 0,
                    created_at: 0,
                    started_at: 0,
                    ended_at: None,
                    phase: String::new(),
                    result_reason: None,
                    winner_id: None,
                    players: Vec::new(),
                    current_player_index: 0,
                    dice_value: None,
                    consecutive_sixes: 0,
                    valid_token_ids: Vec::new(),
                    rankings: Vec::new(),
                    last_resolution: Value::Null,
                    activity_log: Vec::new(),
                },
            );
            self.finalize_rankings(&mut snapshot_ms);
            snapshot_ms.revision += 1;
            self.match_state = Some(snapshot_ms);
            return Ok(());
        }

        if earned_extra {
            if dice != 6 {
                ms.consecutive_sixes = 0;
            }
            ms.phase = "WAITING_FOR_ROLL".to_string();
            ms.dice_value = None;
            ms.valid_token_ids.clear();
        } else {
            ms.consecutive_sixes = 0;
            ms.dice_value = None;
            ms.valid_token_ids.clear();
            if let Some(next_idx) = Self::find_next_active(&ms.players, idx) {
                ms.current_player_index = next_idx;
                ms.phase = "WAITING_FOR_ROLL".to_string();
            } else {
                ms.phase = "GAME_OVER".to_string();
                ms.result_reason = Some("NO_ACTIVE_PLAYER".to_string());
                ms.ended_at = Some(now_epoch_ms());
                self.room_status = "finished".to_string();
            }
        }
        ms.revision += 1;
        Ok(())
    }

    fn choose_bot_token(&self, ms: &LudoMatch) -> Option<String> {
        let valid = &ms.valid_token_ids;
        if valid.is_empty() {
            return None;
        }
        if valid.len() == 1 {
            return Some(valid[0].clone());
        }
        let player = &ms.players[ms.current_player_index];
        let dice = ms.dice_value.unwrap_or(1);
        let mut best_id = valid[0].clone();
        let mut best_score = i32::MIN;
        for vid in valid {
            let Some(tok) = player.tokens.iter().find(|t| &t.id == vid) else { continue };
            let Some(target) = self.target_progress(player, tok, dice) else { continue };
            let mut score = tok.step_progress;
            if target == 56 {
                score += 85;
            } else if tok.step_progress <= 50 && target >= 51 {
                score += 70;
            } else if tok.step_progress == -1 && target == 0 {
                score += 60;
            }
            if let Some(g) = Self::global_idx(player, target) {
                if SAFE_GLOBAL_INDICES.contains(&g) {
                    score += 50;
                } else {
                    for enemy in &ms.players {
                        if enemy.id == player.id || enemy.forfeited {
                            continue;
                        }
                        let cnt = enemy
                            .tokens
                            .iter()
                            .filter(|et| Self::global_idx(enemy, et.step_progress) == Some(g))
                            .count();
                        if cnt > 0 && !(self.config.safe_same_color_stack && cnt >= 2) {
                            score += 100;
                            break;
                        }
                    }
                }
            }
            if score > best_score {
                best_score = score;
                best_id = vid.clone();
            }
        }
        Some(best_id)
    }

    fn spawn_match(&mut self, players: &[RoomPlayerMeta]) {
        let mut list: Vec<(String, String, bool)> = players
            .iter()
            .filter(|p| !p.is_bot)
            .map(|p| (p.id.clone(), p.name.clone(), false))
            .collect();
        if self.config.fill_with_bots {
            let mut bot_num = 1;
            while list.len() < self.max_players {
                list.push((format!("bot_ludo_{bot_num}"), format!("Bot {bot_num}"), true));
                bot_num += 1;
            }
        }
        let colors: Vec<&str> = match list.len() {
            2 => {
                if self.config.diagonal_pair == "GREEN_BLUE" {
                    vec!["GREEN", "BLUE"]
                } else {
                    vec!["RED", "YELLOW"]
                }
            }
            3 => vec!["RED", "GREEN", "YELLOW"],
            _ => PLAYER_COLORS.to_vec(),
        };

        let mut ludo_players: Vec<LudoPlayer> = list
            .into_iter()
            .enumerate()
            .map(|(idx, (id, name, is_bot))| {
                let color = colors[idx % colors.len()].to_string();
                let mut tokens = Vec::with_capacity(self.config.tokens_per_player);
                for t in 0..self.config.tokens_per_player {
                    let prog = if self.config.quick_mode && t == 0 { 0 } else { -1 };
                    tokens.push(LudoToken {
                        id: format!("{color}_{t}"),
                        color: color.clone(),
                        step_progress: prog,
                    });
                }
                LudoPlayer {
                    id,
                    name,
                    start_offset: start_offset_of(&color),
                    color,
                    is_bot,
                    tokens,
                    captures: 0,
                    is_finished: false,
                    forfeited: false,
                    forfeited_at: None,
                    rank: None,
                    ranking_status: "ACTIVE".to_string(),
                    rolls: 0,
                    sixes_rolled: 0,
                }
            })
            .collect();

        ludo_players.sort_by_key(|p| {
            PLAYER_COLORS
                .iter()
                .position(|&c| c == p.color)
                .unwrap_or(0)
        });

        let now_ms = now_epoch_ms();
        self.match_state = Some(LudoMatch {
            match_id: format!("ludo_{now_ms}"),
            revision: 0,
            created_at: now_ms,
            started_at: now_ms,
            ended_at: None,
            phase: "WAITING_FOR_ROLL".to_string(),
            result_reason: None,
            winner_id: None,
            players: ludo_players,
            current_player_index: 0,
            dice_value: None,
            consecutive_sixes: 0,
            valid_token_ids: Vec::new(),
            rankings: Vec::new(),
            last_resolution: Value::Null,
            activity_log: vec!["Permainan Ludo Kayu dimulai!".to_string()],
        });
        self.room_status = "playing".to_string();
        self.seen_actions.clear();
        self.schedule_timer();
    }
}

impl GameEngine for LudoEngine {
    fn game_id(&self) -> GameId {
        GameId::LudoKayu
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
            "quickMode": self.config.quick_mode,
            "wajibMakan": self.config.wajib_makan,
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
        if ms.phase == "GAME_OVER" {
            return EngineStepResult::unchanged();
        }
        if let Some(tp) = ms.players.iter_mut().find(|p| p.id == player_id) {
            if !tp.forfeited && !tp.is_finished {
                tp.forfeited = true;
                tp.forfeited_at = Some(now_epoch_ms());
                let name = tp.name.clone();
                Self::push_log(ms, format!("{name} menyerah dari pertandingan."));
            }
        }
        let active_cnt = ms
            .players
            .iter()
            .filter(|p| !p.is_finished && !p.forfeited)
            .count();
        if active_cnt <= 1 {
            ms.phase = "GAME_OVER".to_string();
            ms.result_reason = Some(if active_cnt == 0 {
                "NO_ACTIVE_PLAYER".to_string()
            } else {
                "FORFEIT_WIN".to_string()
            });
            ms.ended_at = Some(now_epoch_ms());
            self.room_status = "finished".to_string();
            self.deadline = None;
            let mut snap = self.match_state.take().unwrap();
            self.finalize_rankings(&mut snap);
            snap.revision += 1;
            self.match_state = Some(snap);
        } else if ms
            .players
            .get(ms.current_player_index)
            .is_some_and(|p| p.id == player_id)
        {
            if let Some(next_idx) = Self::find_next_active(&ms.players, ms.current_player_index) {
                ms.current_player_index = next_idx;
                ms.phase = "WAITING_FOR_ROLL".to_string();
                ms.dice_value = None;
                ms.consecutive_sixes = 0;
                ms.valid_token_ids.clear();
            }
            ms.revision += 1;
            self.schedule_timer();
        } else {
            ms.revision += 1;
        }
        EngineStepResult::changed()
    }

    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>) {
        self.room_status = "lobby".to_string();
        self.match_state = None;
        self.deadline = None;
        players.retain(|p| !p.is_bot);
        for p in players.iter_mut() {
            p.surrendered = false;
            p.ready = false;
        }
    }

    fn update_config(&mut self, config: &Value, max_players: usize) -> Result<(), GameError> {
        self.max_players = max_players.clamp(2, 4);
        if let Some(q) = config.get("quickMode").and_then(|v| v.as_bool()) {
            self.config.quick_mode = q;
        }
        if self.config.quick_mode {
            self.config.tokens_per_player = 2;
        } else if let Some(tp) = config.get("tokensPerPlayer").and_then(|v| v.as_u64()) {
            self.config.tokens_per_player = if tp == 2 { 2 } else { 4 };
        }
        if let Some(b) = config.get("tripleSixPenalty").and_then(|v| v.as_bool()) {
            self.config.triple_six_penalty = b;
        }
        if let Some(b) = config.get("safeSameColorStack").and_then(|v| v.as_bool()) {
            self.config.safe_same_color_stack = b;
        }
        if let Some(b) = config.get("wajibMakan").and_then(|v| v.as_bool()) {
            self.config.wajib_makan = b;
        }
        if let Some(b) = config.get("endOnFirstWinner").and_then(|v| v.as_bool()) {
            self.config.end_on_first_winner = b;
        }
        if let Some(b) = config.get("fillWithBots").and_then(|v| v.as_bool()) {
            self.config.fill_with_bots = b;
        }
        if let Some(t) = config.get("turnTimerSeconds").and_then(|v| v.as_u64()) {
            self.config.turn_timer_seconds = t.min(60);
        }
        if let Some(d) = config.get("botDifficulty").and_then(|v| v.as_str()) {
            if matches!(d, "EASY" | "MEDIUM" | "HARD") {
                self.config.bot_difficulty = d.to_string();
            }
        }
        if let Some(dp) = config.get("diagonalPair").and_then(|v| v.as_str()) {
            if matches!(dp, "RED_YELLOW" | "GREEN_BLUE") {
                self.config.diagonal_pair = dp.to_string();
            }
        }
        Ok(())
    }

    fn set_ready(&mut self, _player_id: &str, _ready: Option<bool>) -> Result<bool, GameError> {
        Ok(true)
    }

    fn start_game(&mut self, players: &mut Vec<RoomPlayerMeta>, config: &Value) -> Result<EngineStepResult, GameError> {
        if self.room_status != "lobby" {
            return Err(GameError::new(
                "INVALID_PHASE",
                "Pertandingan sudah berjalan.",
                409,
            ));
        }
        self.update_config(config, self.max_players)?;
        let human_count = players.iter().filter(|p| !p.is_bot).count();
        if !self.config.fill_with_bots && human_count < 2 {
            return Err(GameError::new(
                "CONFIG_INVALID",
                "Minimal 2 pemain atau aktifkan Bot Pengisi.",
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
            ClientMessage::LudoRematch => {
                if self.room_status != "finished" {
                    return Err(GameError::new("INVALID_PHASE", "Pertandingan belum selesai.", 409));
                }
                for p in players.iter_mut() {
                    p.surrendered = false;
                }
                self.spawn_match(players);
                Ok(EngineStepResult::changed())
            }
            ClientMessage::LudoRollDice {
                expected_revision,
                action_id,
            } => {
                if let Some(aid) = action_id {
                    if self.seen_actions.contains(aid) {
                        return Ok(EngineStepResult::unchanged());
                    }
                }
                if let (Some(exp), Some(ms)) = (expected_revision, &self.match_state) {
                    if *exp != ms.revision {
                        return Err(GameError::new("STALE_REVISION", "State Ludo sudah berubah.", 409));
                    }
                }
                self.do_roll(player_id)?;
                if let Some(aid) = action_id {
                    if self.seen_actions.len() > 64 {
                        self.seen_actions.clear();
                    }
                    self.seen_actions.insert(aid.clone());
                }
                self.schedule_timer();
                Ok(EngineStepResult::changed())
            }
            ClientMessage::LudoMoveToken {
                token_id,
                expected_revision,
                action_id,
            } => {
                if let Some(aid) = action_id {
                    if self.seen_actions.contains(aid) {
                        return Ok(EngineStepResult::unchanged());
                    }
                }
                if let (Some(exp), Some(ms)) = (expected_revision, &self.match_state) {
                    if *exp != ms.revision {
                        return Err(GameError::new("STALE_REVISION", "State Ludo sudah berubah.", 409));
                    }
                }
                self.do_move(player_id, token_id)?;
                if let Some(aid) = action_id {
                    if self.seen_actions.len() > 64 {
                        self.seen_actions.clear();
                    }
                    self.seen_actions.insert(aid.clone());
                }
                self.schedule_timer();
                Ok(EngineStepResult::changed())
            }
            _ => Err(GameError::new("INVALID_ACTION", "Aksi tidak valid untuk Ludo.", 400)),
        }
    }

    fn on_timer(&mut self, _players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        if self.clocks_paused {
            return EngineStepResult::unchanged();
        }
        let Some(dl) = self.deadline else {
            return EngineStepResult::unchanged();
        };
        if Instant::now() < dl {
            return EngineStepResult::unchanged();
        }
        self.deadline = None;
        let action_info = self.match_state.as_ref().and_then(|ms| {
            if ms.phase == "GAME_OVER" {
                return None;
            }
            let cur = ms.players.get(ms.current_player_index)?;
            Some((ms.phase.clone(), cur.id.clone(), cur.is_bot, ms.valid_token_ids.first().cloned()))
        });
        let Some((phase, pid, is_bot, first_valid)) = action_info else {
            return EngineStepResult::unchanged();
        };

        let res = if phase == "WAITING_FOR_ROLL" {
            self.do_roll(&pid)
        } else if phase == "SELECTING_TOKEN" {
            let chosen = if is_bot {
                self.match_state.as_ref().and_then(|ms| self.choose_bot_token(ms))
            } else {
                first_valid
            };
            if let Some(tid) = chosen {
                self.do_move(&pid, &tid)
            } else {
                Ok(())
            }
        } else {
            Ok(())
        };

        if res.is_ok() {
            self.schedule_timer();
            EngineStepResult::changed()
        } else {
            EngineStepResult::unchanged()
        }
    }

    fn next_deadline(&self) -> Option<Instant> {
        if self.clocks_paused {
            return None;
        }
        self.deadline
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
                if let Some(dl) = self.deadline.as_mut() {
                    *dl += now.saturating_duration_since(started);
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
        self.update_config(config, players.len().clamp(2, 4))?;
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
        if ms.phase != "GAME_OVER" {
            return None;
        }
        let winner_id = ms.winner_id.clone().or_else(|| ms.rankings.first().cloned());
        let reason = match ms.result_reason.as_deref() {
            Some("FORFEIT_WIN") => "LAWAN_MENYERAH",
            Some("NO_ACTIVE_PLAYER") => "TANPA_PEMENANG",
            _ => "MENANG_BIASA",
        }
        .to_string();
        let mut placements = ms.rankings.clone();
        for p in &ms.players {
            if !placements.contains(&p.id) {
                placements.push(p.id.clone());
            }
        }
        Some(GameOutcome {
            is_draw: winner_id.is_none(),
            winner_id,
            placements,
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
                    "color": Value::Null,
                })
            })
            .collect();

        let game_val = if let Some(ms) = &self.match_state {
            json!({
                "gameId": GameId::LudoKayu.as_str(),
                "matchId": ms.match_id,
                "rulesVersion": "2.0.0",
                "engineVersion": "1.0.0",
                "revision": ms.revision,
                "createdAt": ms.created_at,
                "startedAt": ms.started_at,
                "endedAt": ms.ended_at,
                "phase": ms.phase,
                "resultReason": ms.result_reason,
                "winnerId": ms.winner_id,
                "players": ms.players,
                "currentPlayerIndex": ms.current_player_index,
                "diceValue": ms.dice_value,
                "consecutiveSixes": ms.consecutive_sixes,
                "validTokenIds": ms.valid_token_ids,
                "rankings": ms.rankings,
                "lastResolution": ms.last_resolution,
                "activityLog": ms.activity_log,
                "rules": {
                    "tokensPerPlayer": self.config.tokens_per_player,
                    "quickMode": self.config.quick_mode,
                    "tripleSixPenalty": self.config.triple_six_penalty,
                    "safeSameColorStack": self.config.safe_same_color_stack,
                    "wajibMakan": self.config.wajib_makan,
                    "turnTimerSeconds": self.config.turn_timer_seconds,
                    "endOnFirstWinner": self.config.end_on_first_winner,
                    "fillWithBots": self.config.fill_with_bots,
                    "botDifficulty": self.config.bot_difficulty,
                    "diagonalPair": self.config.diagonal_pair,
                }
            })
        } else {
            Value::Null
        };

        json!({
            "gameId": GameId::LudoKayu.as_str(),
            "gameName": GameId::LudoKayu.display_name(),
            "status": self.room_status,
            "maxPlayers": self.max_players,
            "viewerIndex": viewer_index,
            "yourIndex": viewer_index,
            "players": serialized_players,
            "config": {
                "tokensPerPlayer": self.config.tokens_per_player,
                "quickMode": self.config.quick_mode,
                "tripleSixPenalty": self.config.triple_six_penalty,
                "safeSameColorStack": self.config.safe_same_color_stack,
                "wajibMakan": self.config.wajib_makan,
                "turnTimerSeconds": self.config.turn_timer_seconds,
                "endOnFirstWinner": self.config.end_on_first_winner,
                "fillWithBots": self.config.fill_with_bots,
                "botDifficulty": self.config.bot_difficulty,
                "diagonalPair": self.config.diagonal_pair,
            },
            "game": game_val,
        })
    }
}

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rand::Rng;
use serde::Serialize;
use serde_json::{json, Value};

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

const PLAYER_COLORS: [&str; 6] = [
    "#C6422C", "#275D85", "#1F6844", "#D99B26", "#7A3B5E", "#1C7C7B",
];

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn tile_row(tile: usize, grid_size: usize) -> usize {
    let zero = tile - 1;
    let row_from_bottom = zero / grid_size;
    grid_size - 1 - row_from_bottom
}

#[derive(Debug, Clone, Serialize)]
struct JumpPair {
    from: usize,
    to: usize,
}

struct BoardDef {
    name: &'static str,
    theme: &'static str,
    grid_size: usize,
    ladders: Vec<JumpPair>,
    snakes: Vec<JumpPair>,
}

fn preset_board(preset: &str) -> BoardDef {
    match preset {
        "SANTAI_TAMAN" => BoardDef {
            name: "Taman Santai",
            theme: "forest-mint",
            grid_size: 10,
            ladders: vec![
                JumpPair { from: 3, to: 22 },
                JumpPair { from: 6, to: 25 },
                JumpPair { from: 11, to: 32 },
                JumpPair { from: 20, to: 41 },
                JumpPair { from: 28, to: 53 },
                JumpPair { from: 36, to: 57 },
                JumpPair { from: 48, to: 68 },
                JumpPair { from: 60, to: 82 },
                JumpPair { from: 71, to: 91 },
                JumpPair { from: 78, to: 96 },
            ],
            snakes: vec![
                JumpPair { from: 34, to: 15 },
                JumpPair { from: 51, to: 38 },
                JumpPair { from: 65, to: 49 },
                JumpPair { from: 86, to: 67 },
                JumpPair { from: 94, to: 75 },
            ],
        },
        "SARANG_KOBRA" => BoardDef {
            name: "Sarang Kobra",
            theme: "crimson-obsidian",
            grid_size: 10,
            ladders: vec![
                JumpPair { from: 5, to: 26 },
                JumpPair { from: 14, to: 35 },
                JumpPair { from: 29, to: 50 },
                JumpPair { from: 44, to: 64 },
                JumpPair { from: 61, to: 79 },
                JumpPair { from: 72, to: 90 },
            ],
            snakes: vec![
                JumpPair { from: 23, to: 4 },
                JumpPair { from: 37, to: 16 },
                JumpPair { from: 47, to: 19 },
                JumpPair { from: 55, to: 24 },
                JumpPair { from: 68, to: 33 },
                JumpPair { from: 77, to: 42 },
                JumpPair { from: 84, to: 52 },
                JumpPair { from: 92, to: 59 },
                JumpPair { from: 95, to: 48 },
                JumpPair { from: 97, to: 63 },
                JumpPair { from: 99, to: 12 },
            ],
        },
        "ESKALATOR_RUSH" => BoardDef {
            name: "Kebut Langit",
            theme: "midnight-gold",
            grid_size: 10,
            ladders: vec![
                JumpPair { from: 2, to: 38 },
                JumpPair { from: 7, to: 48 },
                JumpPair { from: 12, to: 68 },
                JumpPair { from: 21, to: 62 },
                JumpPair { from: 30, to: 71 },
                JumpPair { from: 43, to: 84 },
                JumpPair { from: 52, to: 91 },
                JumpPair { from: 65, to: 96 },
            ],
            snakes: vec![
                JumpPair { from: 46, to: 9 },
                JumpPair { from: 58, to: 17 },
                JumpPair { from: 69, to: 24 },
                JumpPair { from: 78, to: 31 },
                JumpPair { from: 85, to: 27 },
                JumpPair { from: 90, to: 35 },
                JumpPair { from: 94, to: 41 },
                JumpPair { from: 98, to: 19 },
            ],
        },
        "LEMBAH_TAKTIS" => BoardDef {
            name: "Lembah Berliku",
            theme: "terracotta-sand",
            grid_size: 10,
            ladders: vec![
                JumpPair { from: 4, to: 17 },
                JumpPair { from: 9, to: 29 },
                JumpPair { from: 19, to: 39 },
                JumpPair { from: 26, to: 45 },
                JumpPair { from: 35, to: 56 },
                JumpPair { from: 49, to: 69 },
                JumpPair { from: 59, to: 78 },
                JumpPair { from: 70, to: 89 },
                JumpPair { from: 80, to: 95 },
            ],
            snakes: vec![
                JumpPair { from: 22, to: 6 },
                JumpPair { from: 32, to: 14 },
                JumpPair { from: 42, to: 24 },
                JumpPair { from: 53, to: 34 },
                JumpPair { from: 63, to: 44 },
                JumpPair { from: 74, to: 54 },
                JumpPair { from: 84, to: 65 },
                JumpPair { from: 92, to: 73 },
                JumpPair { from: 97, to: 82 },
            ],
        },
        "MINI_64" => BoardDef {
            name: "Mini Kilat 64",
            theme: "walnut-cream",
            grid_size: 8,
            ladders: vec![
                JumpPair { from: 3, to: 22 },
                JumpPair { from: 6, to: 18 },
                JumpPair { from: 11, to: 30 },
                JumpPair { from: 20, to: 42 },
                JumpPair { from: 35, to: 54 },
                JumpPair { from: 45, to: 61 },
            ],
            snakes: vec![
                JumpPair { from: 15, to: 4 },
                JumpPair { from: 27, to: 9 },
                JumpPair { from: 38, to: 19 },
                JumpPair { from: 49, to: 29 },
                JumpPair { from: 56, to: 37 },
                JumpPair { from: 62, to: 24 },
            ],
        },
        _ => BoardDef {
            name: "Klasik Meja Main",
            theme: "walnut-cream",
            grid_size: 10,
            ladders: vec![
                JumpPair { from: 4, to: 25 },
                JumpPair { from: 8, to: 31 },
                JumpPair { from: 13, to: 46 },
                JumpPair { from: 33, to: 49 },
                JumpPair { from: 42, to: 63 },
                JumpPair { from: 50, to: 69 },
                JumpPair { from: 62, to: 81 },
                JumpPair { from: 74, to: 92 },
            ],
            snakes: vec![
                JumpPair { from: 27, to: 5 },
                JumpPair { from: 40, to: 3 },
                JumpPair { from: 43, to: 18 },
                JumpPair { from: 54, to: 34 },
                JumpPair { from: 66, to: 45 },
                JumpPair { from: 76, to: 58 },
                JumpPair { from: 89, to: 53 },
                JumpPair { from: 98, to: 64 },
            ],
        },
    }
}

fn generate_random_board() -> BoardDef {
    let mut rng = rand::rng();
    let grid_size = 10usize;
    let board_size = 100usize;
    for _ in 0..20 {
        let mut used = HashSet::new();
        let mut ladders = Vec::new();
        let mut snakes = Vec::new();
        let mut snake_heads = HashSet::new();

        for _ in 0..8 {
            for _ in 0..400 {
                let from = rng.random_range(2..=84);
                let max_to = (from + 54).min(board_size - 1);
                if from + 12 > max_to {
                    continue;
                }
                let to = rng.random_range((from + 12)..=max_to);
                if used.contains(&from) || used.contains(&to) {
                    continue;
                }
                if tile_row(from, grid_size) <= tile_row(to, grid_size) {
                    continue;
                }
                used.insert(from);
                used.insert(to);
                ladders.push(JumpPair { from, to });
                break;
            }
        }

        for _ in 0..8 {
            for _ in 0..400 {
                let from = rng.random_range(16..=(board_size - 1));
                let min_to = from.saturating_sub(54).max(2);
                let max_to = from.saturating_sub(12).max(2);
                if min_to > max_to {
                    continue;
                }
                let to = rng.random_range(min_to..=max_to);
                if used.contains(&from) || used.contains(&to) {
                    continue;
                }
                if tile_row(from, grid_size) >= tile_row(to, grid_size) {
                    continue;
                }
                let mut streak = 1;
                for d in 1..=5 {
                    if snake_heads.contains(&(from - d)) {
                        streak += 1;
                    } else {
                        break;
                    }
                }
                for d in 1..=5 {
                    if snake_heads.contains(&(from + d)) {
                        streak += 1;
                    } else {
                        break;
                    }
                }
                if streak >= 6 {
                    continue;
                }
                used.insert(from);
                used.insert(to);
                snake_heads.insert(from);
                snakes.push(JumpPair { from, to });
                break;
            }
        }

        if ladders.len() >= 7 && snakes.len() >= 7 {
            return BoardDef {
                name: "Peta Acak",
                theme: "terracotta-sand",
                grid_size,
                ladders,
                snakes,
            };
        }
    }
    preset_board("CLASSIC_MEJA")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnakesPlayerStats {
    rolls: u32,
    sixes_rolled: u32,
    ladders_climbed: u32,
    snakes_bitten: u32,
    opponents_kicked: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnakesPlayer {
    id: String,
    name: String,
    color: String,
    is_bot: bool,
    position: usize,
    is_finished: bool,
    forfeited: bool,
    forfeited_at: Option<u64>,
    rank: Option<usize>,
    ranking_status: String,
    skip_next_turn: bool,
    has_shield: bool,
    stats: SnakesPlayerStats,
}

#[derive(Debug, Clone)]
struct SnakesConfig {
    board_preset: String,
    finish_rule: String,
    triple_six_penalty: bool,
    must_roll_six_to_start: bool,
    extra_turn_on_six: bool,
    snake_cancels_extra_turn: bool,
    kick_opponent: bool,
    special_tiles_enabled: bool,
    end_on_first_winner: bool,
    turn_timer_seconds: u64,
    fill_with_bots: bool,
}

impl Default for SnakesConfig {
    fn default() -> Self {
        Self {
            board_preset: "CLASSIC_MEJA".to_string(),
            finish_rule: "BOUNCE_BACK".to_string(),
            triple_six_penalty: true,
            must_roll_six_to_start: false,
            extra_turn_on_six: true,
            snake_cancels_extra_turn: false,
            kick_opponent: false,
            special_tiles_enabled: false,
            end_on_first_winner: false,
            turn_timer_seconds: 15,
            fill_with_bots: false,
        }
    }
}

struct SnakesMatch {
    match_id: String,
    revision: u64,
    created_at: u64,
    started_at: u64,
    ended_at: Option<u64>,
    phase: String,
    result_reason: Option<String>,
    winner_id: Option<String>,
    board_preset: String,
    board_name: String,
    board_theme: String,
    grid_size: usize,
    board_size: usize,
    ladders_list: Vec<JumpPair>,
    snakes_list: Vec<JumpPair>,
    ladders: HashMap<usize, usize>,
    snakes: HashMap<usize, usize>,
    special_tiles: HashMap<usize, String>,
    players: Vec<SnakesPlayer>,
    current_player_index: usize,
    consecutive_sixes: u8,
    turn_counter: u32,
    last_resolution: Value,
    rankings: Vec<String>,
    activity_log: Vec<String>,
}

pub struct UlarTanggaEngine {
    room_status: String,
    max_players: usize,
    config: SnakesConfig,
    match_state: Option<SnakesMatch>,
    deadline: Option<Instant>,
    seen_actions: HashSet<String>,
    tournament_mode: bool,
    clocks_paused: bool,
    pause_started_at: Option<Instant>,
}

impl UlarTanggaEngine {
    pub fn new(max_players: usize, config: &Value) -> Result<Self, GameError> {
        let mut engine = Self {
            room_status: "lobby".to_string(),
            max_players: max_players.clamp(2, 6),
            config: SnakesConfig::default(),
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

    fn push_log(ms: &mut SnakesMatch, text: String) {
        ms.activity_log.insert(0, text);
        if ms.activity_log.len() > 18 {
            ms.activity_log.truncate(18);
        }
    }

    fn advance_turn(players: &mut [SnakesPlayer], from: usize) -> (Option<usize>, Option<String>, Vec<String>) {
        let len = players.len();
        let mut skipped = Vec::new();
        for step in 1..=len {
            let idx = (from + step) % len;
            if players[idx].is_finished || players[idx].forfeited {
                continue;
            }
            if players[idx].skip_next_turn {
                players[idx].skip_next_turn = false;
                skipped.push(players[idx].name.clone());
                continue;
            }
            return (Some(idx), Some(players[idx].id.clone()), skipped);
        }
        for step in 1..=len {
            let idx = (from + step) % len;
            if !players[idx].is_finished && !players[idx].forfeited {
                return (Some(idx), Some(players[idx].id.clone()), skipped);
            }
        }
        (None, None, skipped)
    }

    fn finalize_rankings(&self, ms: &mut SnakesMatch) {
        let mut order = ms.rankings.clone();
        if !self.config.end_on_first_winner {
            for p in &ms.players {
                if !p.is_finished && !p.forfeited && !order.contains(&p.id) {
                    order.push(p.id.clone());
                }
            }
        }
        let mut forfeited: Vec<&SnakesPlayer> = ms.players.iter().filter(|p| p.forfeited).collect();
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
            self.deadline = Some(Instant::now() + Duration::from_millis(750));
        } else if self.config.turn_timer_seconds > 0 {
            self.deadline = Some(Instant::now() + Duration::from_secs(self.config.turn_timer_seconds));
        }
    }

    fn do_roll(&mut self, player_id: &str) -> Result<(), GameError> {
        let (idx, start_pos, board_size) = {
            let ms = self
                .match_state
                .as_ref()
                .ok_or_else(|| GameError::new("INVALID_PHASE", "Pertandingan belum dimulai.", 409))?;
            if ms.phase == "GAME_OVER" {
                return Err(GameError::new("MATCH_FINISHED", "Permainan selesai.", 409));
            }
            let idx = ms.current_player_index;
            let cur = ms
                .players
                .get(idx)
                .ok_or_else(|| GameError::new("INVALID_PHASE", "Tidak ada pemain aktif.", 409))?;
            if cur.id != player_id {
                return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 403));
            }
            (idx, cur.position, ms.board_size)
        };

        let rolled = rand::rng().random_range(1u8..=6u8) as usize;
        let mut ms = self.match_state.take().unwrap();
        ms.turn_counter += 1;
        ms.players[idx].stats.rolls += 1;
        if rolled == 6 {
            ms.players[idx].stats.sixes_rolled += 1;
            ms.consecutive_sixes += 1;
        } else {
            ms.consecutive_sixes = 0;
        }
        let pname = ms.players[idx].name.clone();

        if self.config.triple_six_penalty && ms.consecutive_sixes == 3 {
            ms.consecutive_sixes = 0;
            let (next_idx, next_pid, skipped) = Self::advance_turn(&mut ms.players, idx);
            ms.last_resolution = json!({
                "turnId": ms.turn_counter,
                "playerId": player_id,
                "diceValue": rolled,
                "isTripleSixForfeit": true,
                "startPosition": start_pos,
                "stepPath": [],
                "landingPosition": start_pos,
                "jump": Value::Null,
                "shieldBlockedSnake": false,
                "triggeredSpecialTile": Value::Null,
                "finalPosition": start_pos,
                "kickedPlayerIds": [],
                "earnedExtraTurn": false,
                "isPlayerFinished": false,
                "skippedPlayersLog": skipped,
                "nextPlayerIndex": next_idx,
                "nextPlayerId": next_pid,
            });
            Self::push_log(&mut ms, format!("{pname} melempar 6 tiga kali beruntun! Giliran hangus."));
            for s in skipped {
                Self::push_log(&mut ms, format!("{s} sedang beku, giliran dilewati!"));
            }
            if let Some(ni) = next_idx {
                ms.current_player_index = ni;
                ms.phase = "WAITING_FOR_ROLL".to_string();
            } else {
                ms.phase = "GAME_OVER".to_string();
                ms.result_reason = Some("NO_ACTIVE_PLAYER".to_string());
                ms.ended_at = Some(now_epoch_ms());
                self.room_status = "finished".to_string();
                self.finalize_rankings(&mut ms);
            }
            ms.revision += 1;
            self.match_state = Some(ms);
            return Ok(());
        }

        // Step 2: stepPath
        let step_path: Vec<usize> = if start_pos == 0 && self.config.must_roll_six_to_start {
            if rolled == 6 { vec![1] } else { Vec::new() }
        } else if start_pos + rolled <= board_size {
            ((start_pos + 1)..=(start_pos + rolled)).collect()
        } else if self.config.finish_rule == "EXACT_STAY" {
            Vec::new()
        } else {
            let mut path = Vec::with_capacity(rolled);
            let mut pos = start_pos as isize;
            let mut dir = 1isize;
            for _ in 0..rolled {
                if pos == board_size as isize {
                    dir = -1;
                }
                pos += dir;
                path.push(pos as usize);
            }
            path
        };

        let moved = !step_path.is_empty();
        let landing_pos = step_path.last().copied().unwrap_or(start_pos);

        // Step 3: ladder/snake
        let mut final_pos = landing_pos;
        let mut jump_val = Value::Null;
        let mut shield_blocked = false;
        let mut bitten = false;

        if moved && landing_pos > 0 {
            if let Some(&to) = ms.ladders.get(&landing_pos) {
                final_pos = to;
                ms.players[idx].stats.ladders_climbed += 1;
                jump_val = json!({ "from": landing_pos, "to": to, "type": "LADDER" });
            } else if let Some(&to) = ms.snakes.get(&landing_pos) {
                if ms.players[idx].has_shield {
                    ms.players[idx].has_shield = false;
                    shield_blocked = true;
                } else {
                    final_pos = to;
                    ms.players[idx].stats.snakes_bitten += 1;
                    bitten = true;
                    jump_val = json!({ "from": landing_pos, "to": to, "type": "SNAKE" });
                }
            }
        }
        ms.players[idx].position = final_pos;

        // Step 4: special tile
        let mut special_val = Value::Null;
        let mut special_extra = false;
        let mut triggered_skip = false;
        if moved && self.config.special_tiles_enabled {
            if let Some(kind) = ms.special_tiles.get(&final_pos).cloned() {
                special_val = json!(kind);
                match kind.as_str() {
                    "EXTRA_ROLL" => special_extra = true,
                    "SKIP_TURN" => {
                        ms.players[idx].skip_next_turn = true;
                        triggered_skip = true;
                    }
                    "SHIELD" => ms.players[idx].has_shield = true,
                    _ => {}
                }
            }
        }

        // Step 5: kicks
        let mut kicked_ids = Vec::new();
        if moved && self.config.kick_opponent && final_pos > 0 && final_pos < board_size {
            for (oi, other) in ms.players.iter_mut().enumerate() {
                if oi == idx || other.is_finished || other.forfeited {
                    continue;
                }
                if other.position == final_pos {
                    other.position = 0;
                    kicked_ids.push(other.id.clone());
                }
            }
            ms.players[idx].stats.opponents_kicked += kicked_ids.len() as u32;
        }

        // Step 6: finish & extra turn
        let is_finished = moved && final_pos == board_size;
        if is_finished {
            ms.players[idx].is_finished = true;
            if !ms.rankings.contains(&ms.players[idx].id) {
                ms.rankings.push(ms.players[idx].id.clone());
            }
        }

        let six_bonus = self.config.extra_turn_on_six
            && rolled == 6
            && !(self.config.snake_cancels_extra_turn && bitten);
        let earned_extra = !is_finished && !triggered_skip && (special_extra || six_bonus);

        if !moved {
            Self::push_log(&mut ms, format!("{pname} melempar {rolled} dan tetap di petak {start_pos}."));
        } else if !jump_val.is_null() {
            let kind_str = if bitten { "digigit ular" } else { "naik tangga" };
            Self::push_log(&mut ms, format!("{pname} dapat {rolled}, {kind_str} {landing_pos} -> {final_pos}!"));
        } else if shield_blocked {
            Self::push_log(&mut ms, format!("{pname} dapat {rolled}, Perisai menahan ular di petak {landing_pos}!"));
        } else {
            Self::push_log(&mut ms, format!("{pname} melempar {rolled} ke petak {final_pos}."));
        }
        if is_finished {
            let rank_num = ms.rankings.len();
            Self::push_log(&mut ms, format!("{pname} mencapai petak {board_size} (Juara #{rank_num})!"));
        }

        let active_left = ms
            .players
            .iter()
            .filter(|p| !p.is_finished && !p.forfeited)
            .count();
        let game_ended = (ms.players.len() == 2 && is_finished)
            || (self.config.end_on_first_winner && is_finished)
            || active_left <= 1;

        let mut next_idx_out = Some(idx);
        let mut next_pid_out = Some(player_id.to_string());
        let mut skipped_log = Vec::new();

        if game_ended {
            ms.phase = "GAME_OVER".to_string();
            ms.result_reason = Some("FINISHED".to_string());
            ms.ended_at = Some(now_epoch_ms());
            ms.consecutive_sixes = 0;
            self.room_status = "finished".to_string();
            self.finalize_rankings(&mut ms);
            next_idx_out = None;
            next_pid_out = None;
        } else if earned_extra {
            ms.phase = "WAITING_FOR_ROLL".to_string();
        } else {
            ms.consecutive_sixes = 0;
            let (ni, np, sl) = Self::advance_turn(&mut ms.players, idx);
            skipped_log = sl;
            for s in &skipped_log {
                Self::push_log(&mut ms, format!("{s} sedang beku, giliran dilewati!"));
            }
            next_idx_out = ni;
            next_pid_out = np;
            if let Some(real_next) = ni {
                ms.current_player_index = real_next;
                ms.phase = "WAITING_FOR_ROLL".to_string();
            } else {
                ms.phase = "GAME_OVER".to_string();
                ms.result_reason = Some("NO_ACTIVE_PLAYER".to_string());
                ms.ended_at = Some(now_epoch_ms());
                self.room_status = "finished".to_string();
                self.finalize_rankings(&mut ms);
            }
        }

        ms.last_resolution = json!({
            "turnId": ms.turn_counter,
            "playerId": player_id,
            "diceValue": rolled,
            "isTripleSixForfeit": false,
            "startPosition": start_pos,
            "stepPath": step_path,
            "landingPosition": landing_pos,
            "jump": jump_val,
            "shieldBlockedSnake": shield_blocked,
            "triggeredSpecialTile": special_val,
            "finalPosition": final_pos,
            "kickedPlayerIds": kicked_ids,
            "earnedExtraTurn": earned_extra && !game_ended,
            "isPlayerFinished": is_finished,
            "skippedPlayersLog": skipped_log,
            "nextPlayerIndex": next_idx_out,
            "nextPlayerId": next_pid_out,
        });
        ms.revision += 1;
        self.match_state = Some(ms);
        Ok(())
    }

    fn spawn_match(&mut self, players: &[RoomPlayerMeta]) {
        let board = if self.config.board_preset == "RANDOM" {
            generate_random_board()
        } else {
            preset_board(&self.config.board_preset)
        };
        let board_size = board.grid_size * board.grid_size;
        let mut ladders_map = HashMap::new();
        for l in &board.ladders {
            ladders_map.insert(l.from, l.to);
        }
        let mut snakes_map = HashMap::new();
        for s in &board.snakes {
            snakes_map.insert(s.from, s.to);
        }

        let mut special_tiles = HashMap::new();
        if self.config.special_tiles_enabled {
            let mut blocked = HashSet::from([1usize, board_size]);
            for l in &board.ladders {
                blocked.insert(l.from);
                blocked.insert(l.to);
            }
            for s in &board.snakes {
                blocked.insert(s.from);
                blocked.insert(s.to);
            }
            let mut free: Vec<usize> = (2..board_size).filter(|t| !blocked.contains(t)).collect();
            let desired = ["EXTRA_ROLL", "SKIP_TURN", "SHIELD", "EXTRA_ROLL", "SHIELD", "SKIP_TURN"];
            let mut rng = rand::rng();
            for kind in desired {
                if free.is_empty() {
                    break;
                }
                let idx = rng.random_range(0..free.len());
                let tile = free.swap_remove(idx);
                special_tiles.insert(tile, kind.to_string());
            }
        }

        let mut list: Vec<(String, String, bool)> = players
            .iter()
            .filter(|p| !p.is_bot)
            .map(|p| (p.id.clone(), p.name.clone(), false))
            .collect();
        if self.config.fill_with_bots {
            let mut bot_num = 1;
            while list.len() < self.max_players {
                list.push((format!("bot_snakes_{bot_num}"), format!("Bot {bot_num}"), true));
                bot_num += 1;
            }
        }

        let snakes_players: Vec<SnakesPlayer> = list
            .into_iter()
            .enumerate()
            .map(|(idx, (id, name, is_bot))| SnakesPlayer {
                id,
                name,
                color: PLAYER_COLORS[idx % PLAYER_COLORS.len()].to_string(),
                is_bot,
                position: 0,
                is_finished: false,
                forfeited: false,
                forfeited_at: None,
                rank: None,
                ranking_status: "ACTIVE".to_string(),
                skip_next_turn: false,
                has_shield: false,
                stats: SnakesPlayerStats {
                    rolls: 0,
                    sixes_rolled: 0,
                    ladders_climbed: 0,
                    snakes_bitten: 0,
                    opponents_kicked: 0,
                },
            })
            .collect();

        let first_name = snakes_players.first().map(|p| p.name.clone()).unwrap_or_default();
        let now_ms = now_epoch_ms();
        self.match_state = Some(SnakesMatch {
            match_id: format!("snakes_{now_ms}"),
            revision: 0,
            created_at: now_ms,
            started_at: now_ms,
            ended_at: None,
            phase: "WAITING_FOR_ROLL".to_string(),
            result_reason: None,
            winner_id: None,
            board_preset: self.config.board_preset.clone(),
            board_name: board.name.to_string(),
            board_theme: board.theme.to_string(),
            grid_size: board.grid_size,
            board_size,
            ladders_list: board.ladders,
            snakes_list: board.snakes,
            ladders: ladders_map,
            snakes: snakes_map,
            special_tiles,
            players: snakes_players,
            current_player_index: 0,
            consecutive_sixes: 0,
            turn_counter: 0,
            last_resolution: Value::Null,
            rankings: Vec::new(),
            activity_log: vec![format!("Papan \"{}\" siap. Giliran {} melempar dadu!", board.name, first_name)],
        });
        self.room_status = "playing".to_string();
        self.seen_actions.clear();
        self.schedule_timer();
    }
}

impl GameEngine for UlarTanggaEngine {
    fn game_id(&self) -> GameId {
        GameId::UlarTangga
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
        json!({ "boardPreset": self.config.board_preset })
    }

    fn on_player_joined(&mut self, _player: &RoomPlayerMeta) {}
    fn on_player_renamed(&mut self, _player_id: &str, _new_name: &str) {}
    fn on_player_left_lobby(&mut self, _player_id: &str) {}

    fn on_player_surrender(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if let Some(p) = players.iter_mut().find(|p| p.id == player_id) {
            p.surrendered = true;
        }
        let Some(mut ms) = self.match_state.take() else {
            return EngineStepResult::unchanged();
        };
        if ms.phase == "GAME_OVER" {
            self.match_state = Some(ms);
            return EngineStepResult::unchanged();
        }
        if let Some(tp) = ms.players.iter_mut().find(|p| p.id == player_id) {
            if !tp.forfeited && !tp.is_finished {
                tp.forfeited = true;
                tp.forfeited_at = Some(now_epoch_ms());
                let name = tp.name.clone();
                Self::push_log(&mut ms, format!("{name} menyerah."));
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
            self.finalize_rankings(&mut ms);
        } else if ms
            .players
            .get(ms.current_player_index)
            .is_some_and(|p| p.id == player_id)
        {
            let (ni, _, _) = Self::advance_turn(&mut ms.players, ms.current_player_index);
            if let Some(real_next) = ni {
                ms.current_player_index = real_next;
                ms.consecutive_sixes = 0;
                ms.phase = "WAITING_FOR_ROLL".to_string();
            }
        }
        ms.revision += 1;
        self.match_state = Some(ms);
        self.schedule_timer();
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
        self.max_players = max_players.clamp(2, 6);
        if let Some(bp) = config.get("boardPreset").and_then(|v| v.as_str()) {
            if matches!(
                bp,
                "CLASSIC_MEJA"
                    | "SANTAI_TAMAN"
                    | "SARANG_KOBRA"
                    | "ESKALATOR_RUSH"
                    | "LEMBAH_TAKTIS"
                    | "RANDOM"
                    | "MINI_64"
            ) {
                self.config.board_preset = bp.to_string();
            }
        }
        if let Some(fr) = config.get("finishRule").and_then(|v| v.as_str()) {
            if matches!(fr, "BOUNCE_BACK" | "EXACT_STAY") {
                self.config.finish_rule = fr.to_string();
            }
        }
        if let Some(b) = config.get("tripleSixPenalty").and_then(|v| v.as_bool()) {
            self.config.triple_six_penalty = b;
        }
        if let Some(b) = config.get("mustRollSixToStart").and_then(|v| v.as_bool()) {
            self.config.must_roll_six_to_start = b;
        }
        if let Some(b) = config.get("extraTurnOnSix").and_then(|v| v.as_bool()) {
            self.config.extra_turn_on_six = b;
        }
        if let Some(b) = config.get("snakeCancelsExtraTurn").and_then(|v| v.as_bool()) {
            self.config.snake_cancels_extra_turn = b;
        }
        if let Some(b) = config.get("kickOpponent").and_then(|v| v.as_bool()) {
            self.config.kick_opponent = b;
        }
        if let Some(b) = config.get("specialTilesEnabled").and_then(|v| v.as_bool()) {
            self.config.special_tiles_enabled = b;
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
        let humans = players.iter().filter(|p| !p.is_bot).count();
        if !self.config.fill_with_bots && humans < 2 {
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
            ClientMessage::SnakesRematch => {
                if self.room_status != "finished" {
                    return Err(GameError::new("INVALID_PHASE", "Pertandingan belum selesai.", 409));
                }
                for p in players.iter_mut() {
                    p.surrendered = false;
                }
                self.spawn_match(players);
                Ok(EngineStepResult::changed())
            }
            ClientMessage::SnakesRollDice {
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
                        return Err(GameError::new("STALE_REVISION", "State Ular Tangga sudah berubah.", 409));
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
            _ => Err(GameError::new("INVALID_ACTION", "Aksi tidak valid untuk Ular Tangga.", 400)),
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
        let pid = self.match_state.as_ref().and_then(|ms| {
            if ms.phase == "GAME_OVER" {
                return None;
            }
            ms.players.get(ms.current_player_index).map(|p| p.id.clone())
        });
        let Some(actor_id) = pid else {
            return EngineStepResult::unchanged();
        };
        if self.do_roll(&actor_id).is_ok() {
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
                    "color": PLAYER_COLORS[idx % PLAYER_COLORS.len()],
                })
            })
            .collect();

        let game_val = if let Some(ms) = &self.match_state {
            let ladders_obj: serde_json::Map<String, Value> = ms
                .ladders
                .iter()
                .map(|(k, v)| (k.to_string(), json!(v)))
                .collect();
            let snakes_obj: serde_json::Map<String, Value> = ms
                .snakes
                .iter()
                .map(|(k, v)| (k.to_string(), json!(v)))
                .collect();
            let special_obj: serde_json::Map<String, Value> = ms
                .special_tiles
                .iter()
                .map(|(k, v)| (k.to_string(), json!(v)))
                .collect();
            let game_rules = json!({
                "boardPreset": self.config.board_preset,
                "gridSize": ms.grid_size,
                "boardSize": ms.board_size,
                "finishRule": self.config.finish_rule,
                "tripleSixPenalty": self.config.triple_six_penalty,
                "mustRollSixToStart": self.config.must_roll_six_to_start,
                "extraTurnOnSix": self.config.extra_turn_on_six,
                "snakeCancelsExtraTurn": self.config.snake_cancels_extra_turn,
                "kickOpponent": self.config.kick_opponent,
                "specialTilesEnabled": self.config.special_tiles_enabled,
                "endOnFirstWinner": self.config.end_on_first_winner,
                "turnTimerSeconds": self.config.turn_timer_seconds,
                "fillWithBots": self.config.fill_with_bots,
            });

            json!({
                "gameId": GameId::UlarTangga.as_str(),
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
                "boardPreset": ms.board_preset,
                "boardName": ms.board_name,
                "boardTheme": ms.board_theme,
                "gridSize": ms.grid_size,
                "boardSize": ms.board_size,
                "laddersList": ms.ladders_list,
                "snakesList": ms.snakes_list,
                "ladders": ladders_obj,
                "snakes": snakes_obj,
                "specialTiles": special_obj,
                "players": ms.players,
                "currentPlayerIndex": ms.current_player_index,
                "consecutiveSixes": ms.consecutive_sixes,
                "turnCounter": ms.turn_counter,
                "lastResolution": ms.last_resolution,
                "rankings": ms.rankings,
                "activityLog": ms.activity_log,
                "rules": game_rules
            })
        } else {
            Value::Null
        };

        json!({
            "gameId": GameId::UlarTangga.as_str(),
            "gameName": GameId::UlarTangga.display_name(),
            "status": self.room_status,
            "maxPlayers": self.max_players,
            "viewerIndex": viewer_index,
            "yourIndex": viewer_index,
            "players": serialized_players,
            "config": {
                "boardPreset": self.config.board_preset,
                "finishRule": self.config.finish_rule,
                "tripleSixPenalty": self.config.triple_six_penalty,
                "mustRollSixToStart": self.config.must_roll_six_to_start,
                "extraTurnOnSix": self.config.extra_turn_on_six,
                "snakeCancelsExtraTurn": self.config.snake_cancels_extra_turn,
                "kickOpponent": self.config.kick_opponent,
                "specialTilesEnabled": self.config.special_tiles_enabled,
                "endOnFirstWinner": self.config.end_on_first_winner,
                "turnTimerSeconds": self.config.turn_timer_seconds,
                "fillWithBots": self.config.fill_with_bots,
            },
            "game": game_val,
        })
    }
}

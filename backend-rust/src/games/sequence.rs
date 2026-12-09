use std::collections::HashMap;
use std::time::{Duration, Instant};

use rand::Rng;
use serde::Serialize;
use serde_json::{json, Value};

use crate::games::{EngineStepResult, GameEngine, GameError, GameOutcome, RoomPlayerMeta};
use crate::protocol::{ClientMessage, GameId};

#[derive(Debug, Clone)]
struct SeqPlayerState {
    score: u32,
    cleared: u32,
    lives: u8,
}

impl Default for SeqPlayerState {
    fn default() -> Self {
        Self {
            score: 0,
            cleared: 0,
            lives: 2,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedSeqPlayer {
    id: String,
    name: String,
    score: u32,
    cleared: u32,
    lives: u8,
    connected: bool,
    ready: bool,
    surrendered: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum SeqTimerAction {
    ShowStepOn(usize),
    ShowStepOff(usize),
    EnterInput,
    NextSequenceAfterWin,
    AdvanceAfterMistake,
}

pub struct UrutKilatEngine {
    pub phase: String, // "waiting" | "showing" | "input" | "feedback" | "finished"
    pub tile_count: usize,
    pub speed_mode: String,
    pub max_players: usize,
    pub sequence: Vec<usize>,
    pub input_index: usize,
    pub current_turn: usize,
    pub round_level: u32,
    pub lit_tile: i32,
    pub lit_error_tile: i32,
    pub status_note: String,
    pub winner: Value,
    pub winners: Vec<usize>,
    pub ended_by_surrender: bool,
    player_states: HashMap<String, SeqPlayerState>,
    player_order: Vec<String>,
    timer_deadline: Option<Instant>,
    timer_action: Option<SeqTimerAction>,
}

impl UrutKilatEngine {
    pub fn new(max_players: usize, config: &Value) -> Result<Self, GameError> {
        let mut engine = Self {
            phase: "waiting".to_string(),
            tile_count: 6,
            speed_mode: "normal".to_string(),
            max_players: max_players.clamp(2, 4),
            sequence: Vec::new(),
            input_index: 0,
            current_turn: 0,
            round_level: 1,
            lit_tile: -1,
            lit_error_tile: -1,
            status_note: String::new(),
            winner: Value::Null,
            winners: Vec::new(),
            ended_by_surrender: false,
            player_states: HashMap::new(),
            player_order: Vec::new(),
            timer_deadline: None,
            timer_action: None,
        };
        engine.update_config(config, max_players)?;
        Ok(engine)
    }

    fn clear_timer(&mut self) {
        self.timer_deadline = None;
        self.timer_action = None;
    }

    fn step_timings(&self) -> (u64, u64) {
        let speed_factor = match self.speed_mode.as_str() {
            "santai" => 1.25,
            "kilat" => 0.72,
            _ => 1.0,
        };
        let len_f = self.sequence.len() as f64;
        let progressive = (1.0 - (len_f - 2.0) * 0.04).max(0.58);
        let lit_ms = (470.0 * speed_factor * progressive).round().max(80.0) as u64;
        let gap_ms = (170.0 * speed_factor * progressive).round().max(40.0) as u64;
        (lit_ms, gap_ms)
    }

    fn append_step(&mut self) {
        let next = rand::rng().random_range(0..self.tile_count);
        self.sequence.push(next);
    }

    fn find_next_active_player(players: &[RoomPlayerMeta], from_idx: usize) -> usize {
        if players.is_empty() {
            return 0;
        }
        let len = players.len();
        for step in 1..=len {
            let cand = (from_idx + step) % len;
            if !players[cand].surrendered {
                return cand;
            }
        }
        from_idx % len
    }

    fn compute_winners(&self, players: &[RoomPlayerMeta]) -> (Value, Vec<usize>) {
        if players.is_empty() {
            return (json!("draw"), Vec::new());
        }
        let mut pool: Vec<(usize, u32)> = players
            .iter()
            .enumerate()
            .filter(|(_, p)| !p.surrendered)
            .map(|(i, p)| (i, self.player_states.get(&p.id).map(|s| s.score).unwrap_or(0)))
            .collect();

        if pool.is_empty() {
            pool = players
                .iter()
                .enumerate()
                .map(|(i, p)| (i, self.player_states.get(&p.id).map(|s| s.score).unwrap_or(0)))
                .collect();
        }
        if pool.len() == 1 {
            return (json!(pool[0].0), vec![pool[0].0]);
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

    fn begin_showing(&mut self) {
        self.phase = "showing".to_string();
        self.input_index = 0;
        self.lit_tile = -1;
        self.lit_error_tile = -1;
        self.status_note = format!("Perhatikan pola ({} langkah)...", self.sequence.len());
        self.timer_action = Some(SeqTimerAction::ShowStepOn(0));
        self.timer_deadline = Some(Instant::now() + Duration::from_millis(450));
    }

    pub fn press_tile(
        &mut self,
        player_id: &str,
        tile_index: usize,
        players: &mut [RoomPlayerMeta],
    ) -> Result<EngineStepResult, GameError> {
        if self.phase != "input" {
            return Err(GameError::new(
                "NOT_INPUT_PHASE",
                "Tunggu pola selesai ditampilkan sebelum menekan ubin.",
                409,
            ));
        }
        let player_idx = players
            .iter()
            .position(|p| p.id == player_id)
            .ok_or_else(|| GameError::new("FORBIDDEN", "Pemain tidak terdaftar.", 403))?;

        if players[player_idx].surrendered {
            return Err(GameError::new("ELIMINATED", "Anda sudah tereliminasi.", 403));
        }
        if player_idx != self.current_turn {
            return Err(GameError::new("NOT_YOUR_TURN", "Bukan giliran Anda.", 403));
        }
        if tile_index >= self.tile_count {
            return Err(GameError::new("INVALID_TILE", "Indeks ubin tidak valid.", 400));
        }

        let expected = self.sequence[self.input_index];
        let player_name = players[player_idx].name.clone();

        if tile_index == expected {
            self.lit_tile = tile_index as i32;
            self.input_index += 1;

            if self.input_index >= self.sequence.len() {
                let earned = (self.sequence.len() as u32) * 10;
                let st = self.player_states.entry(player_id.to_string()).or_default();
                st.score += earned;
                st.cleared += 1;
                self.round_level += 1;
                self.phase = "feedback".to_string();
                self.status_note = format!("Tepat! +{earned} poin. Bersiap pola berikutnya...");
                self.timer_action = Some(SeqTimerAction::NextSequenceAfterWin);
                self.timer_deadline = Some(Instant::now() + Duration::from_millis(720));
            } else {
                self.status_note = format!(
                    "Langkah benar ({}/{})",
                    self.input_index,
                    self.sequence.len()
                );
            }
            return Ok(EngineStepResult::changed());
        }

        // Wrong tile pressed -> lose 1 life
        self.lit_error_tile = tile_index as i32;
        self.phase = "feedback".to_string();
        let st = self.player_states.entry(player_id.to_string()).or_default();
        st.lives = st.lives.saturating_sub(1);
        if st.lives == 0 {
            players[player_idx].surrendered = true;
            self.status_note = format!("{player_name} kehabisan nyawa dan tereliminasi!");
        } else {
            self.status_note = format!("{player_name} salah urutan! Sisa {} nyawa.", st.lives);
        }
        self.timer_action = Some(SeqTimerAction::AdvanceAfterMistake);
        self.timer_deadline = Some(Instant::now() + Duration::from_millis(850));

        Ok(EngineStepResult::changed())
    }
}

impl GameEngine for UrutKilatEngine {
    fn game_id(&self) -> GameId {
        GameId::UrutKilat
    }

    fn status_str(&self) -> String {
        self.phase.clone()
    }

    fn summary_status(&self) -> &'static str {
        match self.phase.as_str() {
            "waiting" => "lobby",
            "finished" => "finished",
            _ => "playing",
        }
    }

    fn is_lobby(&self) -> bool {
        self.phase == "waiting"
    }

    fn summary_extra(&self) -> Value {
        json!({
            "tileCount": self.tile_count,
            "speedMode": self.speed_mode,
        })
    }

    fn on_player_joined(&mut self, player: &RoomPlayerMeta) {
        self.player_states.entry(player.id.clone()).or_default();
    }

    fn on_player_renamed(&mut self, _player_id: &str, _new_name: &str) {}

    fn on_player_left_lobby(&mut self, player_id: &str) {
        self.player_states.remove(player_id);
    }

    fn on_player_surrender(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if self.phase == "waiting" || self.phase == "finished" {
            return EngineStepResult::unchanged();
        }
        let Some(idx) = players.iter().position(|p| p.id == player_id) else {
            return EngineStepResult::unchanged();
        };
        players[idx].surrendered = true;
        if let Some(st) = self.player_states.get_mut(player_id) {
            st.lives = 0;
        }
        let active_indices: Vec<usize> = players
            .iter()
            .enumerate()
            .filter(|(_, p)| !p.surrendered)
            .map(|(i, _)| i)
            .collect();

        if active_indices.len() <= 1 {
            self.clear_timer();
            self.lit_tile = -1;
            self.lit_error_tile = -1;
            self.phase = "finished".to_string();
            self.ended_by_surrender = true;
            self.winner = active_indices
                .first()
                .map(|&i| json!(i))
                .unwrap_or_else(|| json!("draw"));
            self.winners = active_indices;
            return EngineStepResult::changed();
        }

        if idx == self.current_turn {
            self.current_turn = Self::find_next_active_player(players, idx);
            self.begin_showing();
        }
        EngineStepResult::changed()
    }

    fn on_player_leave(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        self.player_states.remove(player_id);
        let Some(index) = self.player_order.iter().position(|id| id == player_id) else {
            return EngineStepResult::changed();
        };
        self.player_order.remove(index);
        if self.phase == "finished" {
            self.winners.retain(|&i| i != index);
            for i in &mut self.winners {
                if *i > index {
                    *i -= 1;
                }
            }
            self.winner = self.winners.first().map_or_else(|| json!("draw"), |i| json!(i));
        } else if self.phase != "waiting" {
            let active: Vec<usize> = players.iter().enumerate()
                .filter(|(_, p)| !p.surrendered)
                .map(|(i, _)| i)
                .collect();
            if active.len() <= 1 {
                self.clear_timer();
                self.phase = "finished".to_string();
                self.ended_by_surrender = true;
                self.lit_tile = -1;
                self.lit_error_tile = -1;
                self.winner = active.first().map_or_else(|| json!("draw"), |i| json!(i));
                self.winners = active;
            } else if index == self.current_turn {
                self.current_turn = active.iter().copied().find(|&i| i >= index).unwrap_or(active[0]);
                self.begin_showing();
            } else if index < self.current_turn {
                self.current_turn -= 1;
            }
        }
        self.current_turn = self.current_turn.min(players.len().saturating_sub(1));
        EngineStepResult::changed()
    }

    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>) {
        self.clear_timer();
        self.player_order.clear();
        self.phase = "waiting".to_string();
        self.sequence.clear();
        self.input_index = 0;
        self.current_turn = 0;
        self.round_level = 1;
        self.lit_tile = -1;
        self.lit_error_tile = -1;
        self.status_note.clear();
        self.winner = Value::Null;
        self.winners.clear();
        self.ended_by_surrender = false;
        for p in players.iter_mut() {
            p.surrendered = false;
            p.ready = false;
            self.player_states.insert(p.id.clone(), SeqPlayerState::default());
        }
    }

    fn update_config(&mut self, config: &Value, max_players: usize) -> Result<(), GameError> {
        if !(2..=4).contains(&max_players) {
            return Err(GameError::new(
                "INVALID_MAX_PLAYERS",
                "Jumlah pemain Urut Kilat harus antara 2 hingga 4 orang.",
                400,
            ));
        }
        let tile_count = match config.get("tileCount") {
            Some(value) => match value.as_u64() {
                Some(count @ (4 | 6 | 9)) => count as usize,
                _ => return Err(GameError::new(
                    "INVALID_TILE_COUNT",
                    "Jumlah ubin harus 4, 6, atau 9.",
                    400,
                )),
            },
            None => self.tile_count,
        };
        let speed_mode = match config.get("speedMode") {
            Some(value) => match value.as_str() {
                Some(mode @ ("santai" | "normal" | "kilat")) => mode,
                _ => return Err(GameError::new("INVALID_SPEED_MODE", "Tempo pola tidak valid.", 400)),
            },
            None => &self.speed_mode,
        };
        self.speed_mode = speed_mode.to_string();
        self.tile_count = tile_count;
        self.max_players = max_players;
        Ok(())
    }

    fn set_ready(&mut self, _player_id: &str, _ready: Option<bool>) -> Result<bool, GameError> {
        Ok(true)
    }

    fn start_game(&mut self, players: &mut Vec<RoomPlayerMeta>, config: &Value) -> Result<EngineStepResult, GameError> {
        if !matches!(self.phase.as_str(), "waiting" | "finished") {
            return Err(GameError::new("INVALID_PHASE", "Pertandingan sudah berlangsung.", 409));
        }
        if players.len() < 2 || players.iter().any(|p| !p.connected) {
            return Err(GameError::new(
                "MIN_PLAYERS",
                "Minimal 2 pemain harus terhubung untuk mulai.",
                409,
            ));
        }
        self.update_config(config, self.max_players)?;
        self.clear_timer();
        self.player_order = players.iter().map(|p| p.id.clone()).collect();

        for p in players.iter_mut() {
            p.surrendered = false;
            p.ready = false;
            self.player_states.insert(p.id.clone(), SeqPlayerState::default());
        }

        self.current_turn = 0;
        self.sequence.clear();
        self.round_level = 1;
        self.winner = Value::Null;
        self.winners.clear();
        self.ended_by_surrender = false;

        self.append_step();
        self.append_step();
        self.begin_showing();
        Ok(EngineStepResult::changed())
    }

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        players: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError> {
        match msg {
            ClientMessage::SeqPressTile { tile_index } => {
                self.press_tile(player_id, *tile_index, players)
            }
            _ => Err(GameError::new("INVALID_ACTION", "Aksi tidak valid untuk Urut Kilat.", 400)),
        }
    }

    fn on_timer(&mut self, players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult {
        let Some(dl) = self.timer_deadline else {
            return EngineStepResult::unchanged();
        };
        if Instant::now() < dl {
            return EngineStepResult::unchanged();
        }
        let Some(action) = self.timer_action.take() else {
            self.timer_deadline = None;
            return EngineStepResult::unchanged();
        };
        self.timer_deadline = None;

        match action {
            SeqTimerAction::ShowStepOn(idx) => {
                if let Some(&tile) = self.sequence.get(idx) {
                    self.lit_tile = tile as i32;
                    let (lit_ms, _) = self.step_timings();
                    self.timer_action = Some(SeqTimerAction::ShowStepOff(idx));
                    self.timer_deadline = Some(Instant::now() + Duration::from_millis(lit_ms));
                }
            }
            SeqTimerAction::ShowStepOff(idx) => {
                self.lit_tile = -1;
                let (_, gap_ms) = self.step_timings();
                if idx + 1 < self.sequence.len() {
                    self.timer_action = Some(SeqTimerAction::ShowStepOn(idx + 1));
                    self.timer_deadline = Some(Instant::now() + Duration::from_millis(gap_ms));
                } else {
                    self.timer_action = Some(SeqTimerAction::EnterInput);
                    self.timer_deadline = Some(Instant::now() + Duration::from_millis(80));
                }
            }
            SeqTimerAction::EnterInput => {
                self.phase = "input".to_string();
                self.lit_tile = -1;
                let actor_name = players
                    .get(self.current_turn)
                    .map(|p| p.name.as_str())
                    .unwrap_or("Pemain");
                self.status_note = format!(
                    "Giliran {}: ulangi {} langkah",
                    actor_name,
                    self.sequence.len()
                );
            }
            SeqTimerAction::NextSequenceAfterWin => {
                self.lit_tile = -1;
                self.append_step();
                self.current_turn = Self::find_next_active_player(players, self.current_turn);
                self.begin_showing();
            }
            SeqTimerAction::AdvanceAfterMistake => {
                self.lit_error_tile = -1;
                let active_count = players.iter().filter(|p| !p.surrendered).count();
                if active_count <= 1 {
                    self.phase = "finished".to_string();
                    let (winner, winners) = self.compute_winners(players);
                    self.winner = winner;
                    self.winners = winners;
                } else {
                    self.current_turn = Self::find_next_active_player(players, self.current_turn);
                    self.begin_showing();
                }
            }
        }
        EngineStepResult::changed()
    }

    fn next_deadline(&self) -> Option<Instant> {
        self.timer_deadline
    }

    fn game_outcome(&self, players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        if self.phase != "finished" {
            return None;
        }
        let winner_id = self.winner.as_u64()
            .and_then(|index| players.get(index as usize))
            .map(|p| p.id.clone());
        let mut ranked: Vec<_> = players.iter().enumerate().collect();
        ranked.sort_by_key(|(index, player)| {
            let score = self.player_states.get(&player.id).map_or(0, |state| state.score);
            (!self.winners.contains(index), std::cmp::Reverse(score))
        });
        let reason = if winner_id.is_none() {
            "TANPA_PEMENANG"
        } else if self.ended_by_surrender {
            "LAWAN_MENYERAH"
        } else {
            "MENANG_BIASA"
        };
        Some(GameOutcome {
            is_draw: winner_id.is_none(),
            winner_id,
            placements: ranked.into_iter().map(|(_, player)| player.id.clone()).collect(),
            reason: reason.to_string(),
        })
    }

    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players: &[RoomPlayerMeta]) -> Value {
        let viewer_index = viewer_id
            .and_then(|vid| players.iter().position(|p| p.id == vid))
            .map(|i| i as isize)
            .unwrap_or(-1);

        let serialized_players: Vec<SerializedSeqPlayer> = players
            .iter()
            .map(|p| {
                let st = self.player_states.get(&p.id).cloned().unwrap_or_default();
                SerializedSeqPlayer {
                    id: p.id.clone(),
                    name: p.name.clone(),
                    score: st.score,
                    cleared: st.cleared,
                    lives: st.lives,
                    connected: p.connected,
                    ready: p.ready,
                    surrendered: p.surrendered,
                }
            })
            .collect();

        // Anti-cheat: never expose the full secret `sequence` vector; only `sequenceLength`
        json!({
            "gameId": GameId::UrutKilat.as_str(),
            "gameName": GameId::UrutKilat.display_name(),
            "mode": "multi",
            "status": self.phase,
            "phase": self.phase,
            "tileCount": self.tile_count,
            "speedMode": self.speed_mode,
            "maxPlayers": self.max_players,
            "sequenceLength": self.sequence.len(),
            "inputIndex": self.input_index,
            "currentTurn": self.current_turn,
            "roundLevel": self.round_level,
            "litTile": self.lit_tile,
            "litErrorTile": self.lit_error_tile,
            "statusNote": self.status_note,
            "winner": self.winner,
            "winners": self.winners,
            "endedBySurrender": self.ended_by_surrender,
            "yourIndex": viewer_index,
            "players": serialized_players,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn three_players() -> Vec<RoomPlayerMeta> {
        vec![
            RoomPlayerMeta {
                id: "p1".into(),
                name: "Rifki".into(),
                is_bot: false,
                connected: true,
                ready: true,
                surrendered: false,
            },
            RoomPlayerMeta {
                id: "p2".into(),
                name: "Budi".into(),
                is_bot: false,
                connected: true,
                ready: true,
                surrendered: false,
            },
            RoomPlayerMeta {
                id: "p3".into(),
                name: "Citra".into(),
                is_bot: false,
                connected: true,
                ready: true,
                surrendered: false,
            },
        ]
    }

    #[test]
    fn sequence_redacts_secret_and_awards_points_on_clear() {
        let mut players = three_players();
        let mut engine = UrutKilatEngine::new(
            3,
            &json!({ "tileCount": 4, "speedMode": "kilat" }),
        )
        .unwrap();

        engine.start_game(&mut players, &json!({})).unwrap();
        assert_eq!(engine.phase, "showing");
        assert_eq!(engine.sequence.len(), 2);

        let snap = engine.serialize_for_viewer(Some("p1"), &players);
        assert!(snap.get("sequence").is_none());
        assert_eq!(snap["sequenceLength"], json!(2));

        // Drive playback timers to enter input phase
        for _ in 0..10 {
            if engine.phase == "input" {
                break;
            }
            engine.timer_deadline = Some(Instant::now() - Duration::from_millis(1));
            engine.on_timer(&mut players);
        }
        assert_eq!(engine.phase, "input");

        let seq0 = engine.sequence[0];
        let seq1 = engine.sequence[1];
        engine.press_tile("p1", seq0, &mut players).unwrap();
        engine.press_tile("p1", seq1, &mut players).unwrap();
        assert_eq!(engine.player_states["p1"].score, 20);
        assert_eq!(engine.round_level, 2);
        assert_eq!(engine.phase, "feedback");

        // Advance timer -> appends 3rd step and moves turn to p2
        engine.timer_deadline = Some(Instant::now() - Duration::from_millis(1));
        engine.on_timer(&mut players);
        assert_eq!(engine.sequence.len(), 3);
        assert_eq!(engine.current_turn, 1);
        assert_eq!(engine.phase, "showing");
    }

    #[test]
    fn handles_life_loss_elimination_and_surrender() {
        let mut players = three_players();
        let mut engine = UrutKilatEngine::new(3, &json!({ "tileCount": 4 })).unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();
        engine.phase = "input".to_string();
        engine.clear_timer();

        let wrong_tile = (engine.sequence[0] + 1) % 4;
        engine.press_tile("p1", wrong_tile, &mut players).unwrap();
        assert_eq!(engine.player_states["p1"].lives, 1);
        assert!(!players[0].surrendered);

        // Surrender p2 -> game continues with p1 and p3
        engine.on_player_surrender("p2", &mut players);
        assert!(players[1].surrendered);
        assert_ne!(engine.phase, "finished");
        assert!(engine.next_deadline().is_some());

        // Surrender p3 -> p1 wins
        engine.on_player_surrender("p3", &mut players);
        assert_eq!(engine.phase, "finished");
        assert!(engine.ended_by_surrender);
        assert_eq!(engine.winner, json!(0));
        let outcome = engine.game_outcome(&players).unwrap();
        assert_eq!(outcome.winner_id.as_deref(), Some("p1"));
        assert_eq!(outcome.placements, ["p1", "p2", "p3"]);
        assert_eq!(outcome.reason, "LAWAN_MENYERAH");
    }

    #[test]
    fn remaps_current_turn_when_a_player_leaves() {
        let mut players = three_players();
        let mut engine = UrutKilatEngine::new(3, &json!({})).unwrap();
        engine.start_game(&mut players, &json!({})).unwrap();
        engine.current_turn = 1;
        players.remove(0);
        engine.on_player_leave("p1", &mut players);
        assert_eq!(players[engine.current_turn].id, "p2");

        players.remove(0);
        engine.on_player_leave("p2", &mut players);
        assert_eq!(
            engine.game_outcome(&players).unwrap().winner_id.as_deref(),
            Some("p3")
        );
    }
}

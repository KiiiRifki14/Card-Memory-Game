pub mod chess;
pub mod ludo;
pub mod memory;
pub mod property;
pub mod sambung_kata;
pub mod sequence;
pub mod snakes;
pub mod uno;

use std::time::Instant;

use serde_json::Value;

use crate::protocol::{ClientMessage, GameId};

#[derive(Debug, Clone)]
pub struct RoomPlayerMeta {
    pub id: String,
    pub name: String,
    pub is_bot: bool,
    pub connected: bool,
    pub ready: bool,
    pub surrendered: bool,
}

#[derive(Debug, Clone)]
pub struct GameError {
    pub code: &'static str,
    pub message: String,
    pub status: u16,
}

impl GameError {
    pub fn new(code: &'static str, message: impl Into<String>, status: u16) -> Self {
        Self {
            code,
            message: message.into(),
            status,
        }
    }
}

pub struct EngineStepResult {
    pub state_changed: bool,
}

#[derive(Debug, Clone)]
pub struct GameOutcome {
    pub winner_id: Option<String>,
    pub placements: Vec<String>,
    pub is_draw: bool,
    pub reason: String,
}

impl EngineStepResult {
    pub fn changed() -> Self {
        Self {
            state_changed: true,
        }
    }

    pub fn unchanged() -> Self {
        Self {
            state_changed: false,
        }
    }
}

pub trait GameEngine: Send {
    fn game_id(&self) -> GameId;
    fn status_str(&self) -> String;
    fn summary_status(&self) -> &'static str;
    fn is_lobby(&self) -> bool;
    fn summary_extra(&self) -> Value;

    fn on_player_joined(&mut self, player: &RoomPlayerMeta);
    fn on_player_renamed(&mut self, player_id: &str, new_name: &str);
    fn on_player_left_lobby(&mut self, player_id: &str);
    fn on_player_surrender(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult;
    fn on_player_leave(&mut self, player_id: &str, players: &mut [RoomPlayerMeta]) -> EngineStepResult {
        if self.is_lobby() {
            self.on_player_left_lobby(player_id);
            EngineStepResult::changed()
        } else {
            self.on_player_surrender(player_id, players)
        }
    }
    fn on_host_reset_to_lobby(&mut self, players: &mut Vec<RoomPlayerMeta>);

    fn update_config(&mut self, config: &Value, max_players: usize) -> Result<(), GameError>;
    fn set_ready(&mut self, player_id: &str, ready: Option<bool>) -> Result<bool, GameError>;
    fn start_game(&mut self, players: &mut Vec<RoomPlayerMeta>, config: &Value) -> Result<EngineStepResult, GameError>;

    fn handle_action(
        &mut self,
        player_id: &str,
        msg: &ClientMessage,
        players: &mut Vec<RoomPlayerMeta>,
    ) -> Result<EngineStepResult, GameError>;

    fn on_timer(&mut self, players: &mut Vec<RoomPlayerMeta>) -> EngineStepResult;
    fn next_deadline(&self) -> Option<Instant>;

    /// Serializes room state specifically for `viewer_id` with all secret fields redacted.
    fn serialize_for_viewer(&self, viewer_id: Option<&str>, players: &[RoomPlayerMeta]) -> Value;

    fn set_tournament_mode(&mut self, _enabled: bool) {}
    fn set_clocks_paused(&mut self, _paused: bool) {}
    fn start_tournament_game(
        &mut self,
        players: &mut Vec<RoomPlayerMeta>,
        config: &Value,
    ) -> Result<EngineStepResult, GameError> {
        self.start_game(players, config)
    }
    fn game_outcome(&self, _players: &[RoomPlayerMeta]) -> Option<GameOutcome> {
        None
    }
    fn as_property_engine(&self) -> Option<&crate::games::property::adapter::PropertyRoomEngine> {
        None
    }
    fn as_property_engine_mut(
        &mut self,
    ) -> Option<&mut crate::games::property::adapter::PropertyRoomEngine> {
        None
    }
}

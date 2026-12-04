use dashmap::DashMap;
use rand::Rng;
use tokio::sync::mpsc;

use crate::config::AppConfig;
use crate::protocol::{GameId, RoomSummary};
use crate::room::actor::RoomCommand;

const ROOM_CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub struct RoomRegistry {
    rooms: DashMap<String, mpsc::Sender<RoomCommand>>,
    summaries: DashMap<String, RoomSummary>,
    pub config: AppConfig,
}

impl RoomRegistry {
    pub fn new(config: AppConfig) -> Self {
        Self {
            rooms: DashMap::new(),
            summaries: DashMap::new(),
            config,
        }
    }

    pub fn normalize_code(raw: &str) -> String {
        raw.trim()
            .to_uppercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect()
    }

    pub fn generate_code(&self) -> Option<String> {
        let mut rng = rand::rng();
        for _ in 0..25 {
            let mut code = String::with_capacity(6);
            for _ in 0..6 {
                let idx = rng.random_range(0..ROOM_CODE_ALPHABET.len());
                code.push(ROOM_CODE_ALPHABET[idx] as char);
            }
            if !self.rooms.contains_key(&code) {
                return Some(code);
            }
        }
        None
    }

    pub fn insert_room(&self, code: String, tx: mpsc::Sender<RoomCommand>, summary: RoomSummary) {
        self.summaries.insert(code.clone(), summary);
        self.rooms.insert(code, tx);
    }

    pub fn update_summary(&self, summary: RoomSummary) {
        self.summaries.insert(summary.code.clone(), summary);
    }

    pub fn get_sender(&self, code: &str) -> Option<mpsc::Sender<RoomCommand>> {
        let normalized = Self::normalize_code(code);
        self.rooms.get(&normalized).map(|entry| entry.value().clone())
    }

    pub fn remove_room(&self, code: &str) {
        let normalized = Self::normalize_code(code);
        self.rooms.remove(&normalized);
        self.summaries.remove(&normalized);
    }

    pub fn room_count(&self) -> usize {
        self.rooms.len()
    }

    pub fn room_count_for_game(&self, game_id: GameId) -> usize {
        self.summaries
            .iter()
            .filter(|entry| entry.value().game_id == game_id)
            .count()
    }

    pub fn list_rooms(&self, game_filter: Option<GameId>) -> Vec<RoomSummary> {
        let mut list: Vec<RoomSummary> = self
            .summaries
            .iter()
            .filter(|entry| {
                let s = entry.value();
                s.player_count > 0 && game_filter.is_none_or(|g| s.game_id == g)
            })
            .map(|entry| entry.value().clone())
            .collect();

        list.sort_by(|a, b| {
            let rank = |s: &str| match s {
                "lobby" => 0,
                "playing" => 1,
                _ => 2,
            };
            rank(&a.status)
                .cmp(&rank(&b.status))
                .then_with(|| b.updated_at.cmp(&a.updated_at))
        });

        list
    }
}

pub fn timing_safe_eq(expected: &str, actual: &str) -> bool {
    if expected.is_empty() || expected.len() != actual.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in expected.bytes().zip(actual.bytes()) {
        diff |= a ^ b;
    }
    diff == 0
}

pub fn sanitize_name(raw: Option<&str>, fallback: &str) -> String {
    let Some(text) = raw else {
        return fallback.to_string();
    };
    let mut cleaned = String::with_capacity(24);
    let mut prev_space = true;
    for ch in text.chars() {
        let is_bad = matches!(
            ch,
            '\u{0000}'..='\u{001F}'
                | '\u{007F}'..='\u{009F}'
                | '\u{200B}'..='\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2066}'..='\u{2069}'
                | '\u{FEFF}'
        );
        if is_bad {
            continue;
        }
        if ch.is_whitespace() {
            if !prev_space {
                cleaned.push(' ');
            }
            prev_space = true;
        } else {
            cleaned.push(ch);
            prev_space = false;
        }
        if cleaned.chars().count() >= 24 {
            break;
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

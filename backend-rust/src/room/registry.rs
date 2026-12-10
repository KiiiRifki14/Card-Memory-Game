use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use rand::Rng;
use tokio::sync::mpsc;

use crate::config::AppConfig;
use crate::email::EmailService;
use crate::feedback::FeedbackStore;
use crate::games::property::guard::{PropertyOutboundGate, PropertyRateLimiter};
use crate::games::property::store::{InMemoryPropertyStore, PostgresPropertyStore, PropertyStore};
use crate::protocol::{GameId, RoomSummary, Visibility};
use crate::room::actor::RoomCommand;
use crate::tournament::TournamentStore;

const ROOM_CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub struct WsConnectionGuard {
    registry: Arc<RoomRegistry>,
    ip: String,
}

impl Drop for WsConnectionGuard {
    fn drop(&mut self) {
        self.registry.release_ws(&self.ip);
    }
}

pub struct RoomRegistry {
    rooms: DashMap<String, mpsc::Sender<RoomCommand>>,
    summaries: DashMap<String, RoomSummary>,
    rooms_by_ip: DashMap<String, usize>,
    room_owners: DashMap<String, String>,
    active_ws_connections: AtomicUsize,
    ws_connections_by_ip: DashMap<String, usize>,
    rate_buckets: DashMap<String, (u32, Instant)>,
    pub feedback: Arc<FeedbackStore>,
    pub tournaments: Arc<TournamentStore>,
    pub email: Arc<EmailService>,
    pub property_store: Arc<dyn PropertyStore>,
    pub property_rate_limiter: Arc<PropertyRateLimiter>,
    pub property_conn_gates: DashMap<u64, PropertyOutboundGate>,
    pub config: AppConfig,
}

impl RoomRegistry {
    pub fn new(config: AppConfig) -> Self {
        let property_store: Arc<dyn PropertyStore> = config
            .database_url
            .as_deref()
            .and_then(|url| PostgresPropertyStore::new(url).ok())
            .map(|s| Arc::new(s) as Arc<dyn PropertyStore>)
            .unwrap_or_else(|| Arc::new(InMemoryPropertyStore::new()));
        Self::new_with_property_store(config, property_store)
    }

    pub fn new_with_property_store(
        config: AppConfig,
        property_store: Arc<dyn PropertyStore>,
    ) -> Self {
        let feedback = Arc::new(FeedbackStore::new(
            config.feedback_store_path.clone(),
            config.feedback_admin_key.clone(),
        ));
        let tournaments = Arc::new(TournamentStore::new(
            config.tournament_store_path.clone(),
            config.tournament_admin_key.clone(),
            config.payout_encryption_key.clone(),
        ));
        let email = Arc::new(EmailService::new(
            config.email_provider.clone(),
            config.resend_api_key.clone(),
            config.brevo_api_key.clone(),
            config.email_from.clone(),
            config.public_base_url.clone(),
        ));
        Self {
            rooms: DashMap::new(),
            summaries: DashMap::new(),
            rooms_by_ip: DashMap::new(),
            room_owners: DashMap::new(),
            active_ws_connections: AtomicUsize::new(0),
            ws_connections_by_ip: DashMap::new(),
            rate_buckets: DashMap::new(),
            feedback,
            tournaments,
            email,
            property_store,
            property_rate_limiter: Arc::new(PropertyRateLimiter::new()),
            property_conn_gates: DashMap::new(),
            config,
        }
    }

    pub fn get_room_game_id(&self, code: &str) -> Option<GameId> {
        let normalized = Self::normalize_code(code);
        self.summaries.get(&normalized).map(|s| s.game_id)
    }

    pub fn register_conn_gate(&self, conn_id: u64, gate: PropertyOutboundGate) {
        self.property_conn_gates.insert(conn_id, gate);
    }

    pub fn get_conn_gate(&self, conn_id: u64) -> Option<PropertyOutboundGate> {
        self.property_conn_gates.get(&conn_id).map(|g| g.value().clone())
    }

    pub fn remove_conn_gate(&self, conn_id: u64) {
        self.property_conn_gates.remove(&conn_id);
        self.property_rate_limiter.cleanup_connection(conn_id);
    }

    pub fn try_acquire_ws(
        self: &Arc<Self>,
        ip: &str,
    ) -> Result<WsConnectionGuard, (&'static str, &'static str, u16)> {
        let prev = self.active_ws_connections.fetch_add(1, Ordering::AcqRel);
        if prev >= self.config.max_ws_connections {
            self.active_ws_connections.fetch_sub(1, Ordering::AcqRel);
            return Err(("SERVER_BUSY", "Koneksi server sedang penuh. Coba lagi sebentar.", 503));
        }

        let ip_key = ip.to_string();
        let mut count_entry = self.ws_connections_by_ip.entry(ip_key.clone()).or_insert(0);
        if *count_entry >= self.config.max_ws_per_ip {
            drop(count_entry);
            self.active_ws_connections.fetch_sub(1, Ordering::AcqRel);
            return Err(("TOO_MANY_CONNECTIONS", "Terlalu banyak koneksi dari alamat IP Anda.", 429));
        }
        *count_entry += 1;
        drop(count_entry);

        Ok(WsConnectionGuard {
            registry: self.clone(),
            ip: ip_key,
        })
    }

    fn release_ws(&self, ip: &str) {
        self.active_ws_connections.fetch_sub(1, Ordering::AcqRel);
        if let Some(mut entry) = self.ws_connections_by_ip.get_mut(ip) {
            if *entry <= 1 {
                drop(entry);
                self.ws_connections_by_ip.remove(ip);
            } else {
                *entry -= 1;
            }
        }
    }

    pub fn can_create_room_for_ip(&self, ip: &str) -> bool {
        let count = self.rooms_by_ip.get(ip).map(|v| *v).unwrap_or(0);
        count < self.config.max_rooms_per_ip
    }

    pub fn allow_rate_limit(&self, key: &str, max_hits: u32, window_secs: u64) -> bool {
        let now = Instant::now();
        if self.rate_buckets.len() > 5000 {
            self.rate_buckets.retain(|_, (_, reset_at)| now < *reset_at);
            // Hard cap against distributed IP-flood memory exhaustion
            if self.rate_buckets.len() >= 20_000 {
                let to_drop = self.rate_buckets.len().saturating_sub(15_000);
                let victim_keys: Vec<String> = self
                    .rate_buckets
                    .iter()
                    .take(to_drop)
                    .map(|e| e.key().clone())
                    .collect();
                for k in victim_keys {
                    self.rate_buckets.remove(&k);
                }
            }
        }
        let window = Duration::from_secs(window_secs.max(1));
        let mut entry = self
            .rate_buckets
            .entry(key.to_string())
            .or_insert_with(|| (0, now + window));
        if now >= entry.1 {
            entry.0 = 1;
            entry.1 = now + window;
            return true;
        }
        entry.0 = entry.0.saturating_add(1);
        entry.0 <= max_hits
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

    pub fn insert_room(
        &self,
        code: String,
        tx: mpsc::Sender<RoomCommand>,
        summary: RoomSummary,
        creator_ip: &str,
    ) {
        self.summaries.insert(code.clone(), summary);
        self.rooms.insert(code.clone(), tx);
        let owner = creator_ip.to_string();
        self.room_owners.insert(code, owner.clone());
        let mut cnt = self.rooms_by_ip.entry(owner).or_insert(0);
        *cnt += 1;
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
        if let Some((_, owner_ip)) = self.room_owners.remove(&normalized) {
            if let Some(mut entry) = self.rooms_by_ip.get_mut(&owner_ip) {
                if *entry <= 1 {
                    drop(entry);
                    self.rooms_by_ip.remove(&owner_ip);
                } else {
                    *entry -= 1;
                }
            }
        }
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
                s.visibility == Visibility::Public
                    && !s.extra.get("isTournament").and_then(|v| v.as_bool()).unwrap_or(false)
                    && s.player_count > 0
                    && (self.config.enable_meja_properti || s.game_id != GameId::MejaProperti)
                    && game_filter.is_none_or(|g| s.game_id == g)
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
